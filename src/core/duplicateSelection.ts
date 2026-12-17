import {
  distance, GRID_SIZE, nodeBounds, nodePinPosition, pointOnSegment, roundToGrid,
  simplifyOrthogonalPath,
} from "./geometry";
import { translateNodeLabelLayouts } from "./labels";
import { suggestedReference } from "./library";
import {
  allWires, findWire, junctionSelectionId, pageById, replacePage,
  type Annotation, type DrawingPage, type DrawicDocument, type Net, type Point,
  type PinEndpoint, type SelectionRef, type SymbolDefinition, type Wire, type WireEndpoint,
} from "./model";
import { canonicalizePageNetGraph } from "./netGraph";
import { clonePage } from "./project";
import { withComponentReference } from "./richText";
import { runsToPlainText } from "./textRuns";
import { pathInkBounds, resolveWirePoints } from "./wireMotion";
import { paintOrderIds, resolvePaintOrder } from "./zOrder";

export { circuitOrigin, createPasteConflictCheck, pasteCircuitConflict } from "./circuitPlacement";

interface Contact {
  point: Point;
  pin: PinEndpoint;
}

type CopyMode = "duplicate" | "clipboard";

function touchesWire(point: Point, wire: Wire, tolerance: number): boolean {
  return wire.points.some((end, index) =>
    index > 0 && pointOnSegment(point, wire.points[index - 1]!, end, tolerance));
}

/** Select the physical net, without expanding through matching names or
 * pulling in devices attached to the ends of its wires. */
export function selectNet(page: DrawingPage, wireId: string): SelectionRef[] {
  const net = findWire(page, wireId)?.net;
  if (!net) return [];
  const wires = new Set(net.wires.map(({ id }) => id));
  const labels = page.annotations.filter((label) => label.kind === "net" && !label.pinAnchor && (
    label.netId === net.id || (label.wireId ? wires.has(label.wireId)
      : !label.netId && net.wires.some((wire) => touchesWire(label, wire, 7)))
  ));
  return [
    ...net.wires.map(({ id }): SelectionRef => ({ kind: "wire", id })),
    ...net.junctions.map((joint): SelectionRef => ({ kind: "junction", id: junctionSelectionId(joint) })),
    ...labels.map(({ id }): SelectionRef => ({ kind: "annotation", id })),
  ];
}

/** A pin dropped on a conductor can be an interior contact. Trim off the
 * part beyond the outermost selected pins instead of copying external tails. */
function trimToContact(wire: Wire, side: "start" | "end", contacts: Contact[]): Wire | null {
  const points = side === "start" ? wire.points : [...wire.points].reverse();
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const first = contacts.filter(({ point }) => pointOnSegment(point, a, b, 0))
      .sort((left, right) => distance(left.point, a) - distance(right.point, a))[0];
    if (!first) continue;
    const clipped = simplifyOrthogonalPath([first.point, ...points.slice(i)]);
    if (clipped.length < 2) return null;
    return { ...wire, [side]: first.pin, points: side === "start" ? clipped : clipped.reverse() };
  }
  return null;
}

/** Keep paths between copied terminals. Cutting a boundary branch may expose
 * another dangling branch several junctions further up the same tree. */
function internalWires(net: Net, nodeIds: ReadonlySet<string>, contacts: Contact[]): Wire[] {
  const incident = new Map(net.junctions.map(({ id }) => [id, new Set<Wire>()]));
  const included = (end: WireEndpoint) =>
    end.kind === "pin" ? nodeIds.has(end.deviceId)
      : end.kind === "junction" && incident.has(end.junctionId);
  const wires = new Set<Wire>();
  let pins = 0;
  for (const original of net.wires) {
    let wire: Wire | null = original;
    if (!included(wire.start)) wire = trimToContact(wire, "start", contacts);
    if (wire && !included(wire.end)) wire = trimToContact(wire, "end", contacts);
    if (!wire) continue;
    wires.add(wire);
    for (const end of [wire.start, wire.end]) {
      if (end.kind === "junction") incident.get(end.junctionId)!.add(wire);
      else pins++;
    }
  }
  if (pins < 2) return [];
  const leaves = [...incident.values()].filter((edges) => edges.size === 1);
  for (const leaf of leaves) {
    for (const wire of leaf) {
      wires.delete(wire);
      for (const end of [wire.start, wire.end]) {
        if (end.kind !== "junction") continue;
        const edges = incident.get(end.junctionId)!;
        edges.delete(wire);
        if (edges.size === 1) leaves.push(edges);
      }
    }
  }
  return [...wires];
}

function selectionFragment(
  page: DrawingPage,
  selection: readonly SelectionRef[],
  library: readonly SymbolDefinition[],
  mode: CopyMode,
): DrawingPage {
  const selected = new Set(selection
    .filter((item) => item.kind === "node" || item.kind === "annotation" || item.kind === "shape")
    .map((item) => item.id));
  const nodes = page.nodes.filter((node) =>
    selected.has(node.id) && library.some((symbol) => symbol.id === node.symbolId),
  );
  const nodeIds = new Set(nodes.map((node) => node.id));
  const explicit = new Set(mode === "clipboard"
    ? selection.filter(({ kind }) => kind === "wire").map(({ id }) => id)
    : []);
  const detach = (end: WireEndpoint): WireEndpoint =>
    end.kind === "pin" && !nodeIds.has(end.deviceId) ? { kind: "open" } : end;
  const contacts = nodes.flatMap((node) => {
    const symbol = library.find((candidate) => candidate.id === node.symbolId)!;
    return symbol.pins.map((pin, index): Contact => ({
      point: nodePinPosition(node, symbol, index),
      pin: { kind: "pin", deviceId: node.id, pinId: pin.key },
    }));
  });
  const wiresById = new Map<string, Wire>();
  const nets: Net[] = [];
  for (const net of page.nets) {
    if (!contacts.length && !net.wires.some(({ id }) => explicit.has(id))) continue;
    const resolved = net.wires.flatMap((wire) => {
      const points = resolveWirePoints(page, library, wire);
      return points ? [{ ...wire, points }] : [];
    });
    // A wire the user picked deliberately wins over any automatically
    // trimmed version between selected pins. Keep its full visible path.
    const internal = contacts.length && !resolved.every(({ id }) => explicit.has(id))
      ? internalWires({ ...net, wires: resolved }, nodeIds, contacts) : [];
    const inferred = new Map(internal.map((wire) => [wire.id, wire]));
    const wires: Wire[] = [];
    for (const wire of resolved) {
      const kept = explicit.has(wire.id)
        ? { ...wire, start: detach(wire.start), end: detach(wire.end) }
        : inferred.get(wire.id);
      if (kept) wires.push(kept);
    }
    if (!wires.length) continue;
    nets.push({ ...net, wires });
    for (const wire of wires) wiresById.set(wire.id, wire);
  }
  const netIds = new Set(nets.map(({ id }) => id));
  const annotations: Annotation[] = [];
  for (const label of page.annotations) {
    if (label.kind === "text") {
      if (selected.has(label.id)) annotations.push(label);
      continue;
    }
    let attached: boolean;
    if (label.pinAnchor) attached = nodeIds.has(label.pinAnchor.deviceId);
    else if (label.wireId) attached = wiresById.has(label.wireId);
    else if (label.netId) attached = netIds.has(label.netId);
    else attached = mode === "clipboard" && (contacts.some(({ point }) => distance(label, point) <= 8)
      || nets.some((net) => net.wires.some((wire) => touchesWire(label, wire, 7))));
    if (attached) annotations.push(label);
    else if (mode === "clipboard" && selected.has(label.id)) {
      const { pinAnchor, wireId, netId, ...detached } = label;
      annotations.push(detached);
    }
  }
  // Normalize only the fragment. A cut T becomes a single wire without
  // touching the original branch or any unrelated object on the page.
  const fragment = canonicalizePageNetGraph({
    ...page, nodes, nets, annotations,
    shapes: page.shapes.filter((shape) => selected.has(shape.id)),
  });
  const wires = allWires(fragment);
  fragment.annotations = fragment.annotations.map((label) => {
    if (!label.wireId || wires.some(({ wire }) => wire.id === label.wireId)) return label;
    // A label can be dragged far from its wire. Follow the old conductor
    // through a degree-two merge even if the text is outside snap distance.
    const [start, end] = wiresById.get(label.wireId)?.points ?? [];
    if (!start || !end) return label;
    const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const replacement = wires.find(({ wire, net }) =>
      (!label.netId || net.id === label.netId) &&
      wire.points.some((point, i) => i > 0 && pointOnSegment(midpoint, wire.points[i - 1]!, point)),
    );
    return replacement ? { ...label, wireId: replacement.wire.id } : label;
  });
  fragment.zOrder = paintOrderIds(fragment);
  return fragment;
}

export function hasCopyableSelection(items: readonly SelectionRef[]): boolean {
  return items.some(item => item.kind !== "junction" && item.kind !== "node-label");
}

/** Snapshot visible coordinates before a page switch or any further edits. */
export function copyCircuit(
  page: DrawingPage,
  selection: readonly SelectionRef[],
  library: readonly SymbolDefinition[],
): DrawingPage | null {
  const fragment = selectionFragment(page, selection, library, "clipboard");
  return fragment.zOrder?.length ? structuredClone(fragment) : null;
}

/** Pin-to-wire contact and legacy positional labels are electrical joins.
 * Prefer the nearer clear space to the right or below the original. */
function copyOffset(page: DrawingPage, fragment: DrawingPage, library: readonly SymbolDefinition[]): Point {
  const first = fragment.nodes[0];
  if (!first) return { x: GRID_SIZE * 2, y: GRID_SIZE * 2 };
  function boxes(source: DrawingPage) {
    const result = source.nodes.flatMap((node) => {
      const symbol = library.find((candidate) => candidate.id === node.symbolId);
      if (!symbol) return [];
      const bounds = nodeBounds(node, symbol);
      const contacts = symbol.pins.map((_, index) => nodePinPosition(node, symbol, index));
      return contacts.length ? [bounds, pathInkBounds(contacts)!] : [bounds];
    });
    for (const { wire } of allWires(source)) {
      const points = resolveWirePoints(source, library, wire) ?? wire.points;
      for (let i = 1; i < points.length; i++) result.push(pathInkBounds([points[i - 1]!, points[i]!])!);
    }
    for (const label of source.annotations) {
      if (label.kind === "net") result.push(pathInkBounds([label])!);
    }
    return result;
  }
  const source = boxes(fragment);
  const occupied = boxes(page);
  const align = { x: roundToGrid(first.x) - first.x, y: roundToGrid(first.y) - first.y };
  function advance(horizontal: boolean) {
    const min = horizontal ? "minX" : "minY";
    const max = horizontal ? "maxX" : "maxY";
    const crossMin = horizontal ? "minY" : "minX";
    const crossMax = horizontal ? "maxY" : "maxX";
    const shift = horizontal ? align.x : align.y;
    const crossShift = horizontal ? align.y : align.x;
    const start = Math.min(...source.map((box) => box[min]));
    const end = Math.max(...source.map((box) => box[max]));
    const low = Math.min(...source.map((box) => box[crossMin])) + crossShift - GRID_SIZE;
    const high = Math.max(...source.map((box) => box[crossMax])) + crossShift + GRID_SIZE;
    const beyond = (edge: number) => roundToGrid(edge + 3 * GRID_SIZE - start - shift) + shift;
    let delta = beyond(end);
    for (const box of occupied.sort((a, b) => a[min] - b[min])) {
      if (box[crossMax] < low || box[crossMin] > high) continue;
      if (box[min] > end + delta + GRID_SIZE) break;
      if (box[max] >= start + delta - GRID_SIZE) delta = beyond(box[max]);
    }
    return delta;
  }
  const x = advance(true);
  const y = advance(false);
  return x <= y ? { x, y: align.y } : { x: align.x, y };
}

/** Reserve all incoming names before renaming conflicts, so renaming OUT
 * cannot steal OUT_2 from a different incoming signal. */
function copyNames(page: DrawingPage, fragment: DrawingPage, mode: CopyMode) {
  const key = (text: string) => text.trim().replace(/\s+/g, "_").toUpperCase();
  const keys = (source: DrawingPage) => [
    ...source.nets.map((net) => key(net.name ?? "")),
    ...source.annotations.filter((a) => a.kind === "net").map((a) => key(a.text)),
  ];
  const occupied = new Set(keys(page));
  const reserved = new Set([...occupied, ...keys(fragment)]);
  const names = new Map<string, string>();
  return (text: string) => {
    const original = text.trim();
    if (!original) return text;
    // In SPICE "0" specifically designates ground, including across pastes.
    if (mode === "clipboard" && (original === "0" || !occupied.has(key(original)))) return text;
    const existing = names.get(original);
    if (existing) return existing;
    let index = 2;
    while (reserved.has(key(`${original}_${index}`))) index++;
    const name = `${original}_${index}`;
    reserved.add(key(name));
    names.set(original, name);
    return name;
  };
}

function prepareCopy(
  page: DrawingPage,
  fragment: DrawingPage,
  library: readonly SymbolDefinition[],
  mode: CopyMode,
): DrawingPage {
  const name = copyNames(page, fragment, mode);
  const key = (text: string) => text.trim().toUpperCase();
  const occupied = new Set(page.nodes.map((node) => key(node.reference)));
  const reserved = new Set([...occupied, ...fragment.nodes.map((node) => key(node.reference))]);
  const nextNumber = new Map<string, number>();
  const copy = clonePage(fragment);
  copy.nodes = copy.nodes.map((node) => {
    const original = key(node.reference);
    if (mode === "clipboard" && (!original || !occupied.has(original))) {
      occupied.add(original);
      return node;
    }
    const symbol = library.find((candidate) => candidate.id === node.symbolId);
    if (!symbol) return node;
    // suggestedReference starts each library prefix at 1. Continue the
    // sequence in one pass instead of re-scanning the page for every device.
    const prefix = suggestedReference(symbol, []).slice(0, -1);
    let number = nextNumber.get(prefix) ?? 1;
    while (reserved.has(key(`${prefix}${number}`))) number++;
    nextNumber.set(prefix, number + 1);
    const reference = `${prefix}${number}`;
    reserved.add(key(reference));
    return withComponentReference(node, reference);
  });
  for (const net of copy.nets) {
    if (net.name) net.name = name(net.name);
  }
  for (const label of copy.annotations) {
    if (label.kind !== "net") continue;
    const renamed = name(label.text);
    if (label.richText && renamed !== label.text) {
      const runs = label.richText;
      if (runs.length && runsToPlainText(runs) === label.text && renamed.startsWith(label.text)) {
        const last = runs.at(-1)!;
        label.richText = [...runs.slice(0, -1), { ...last, text: last.text + renamed.slice(label.text.length) }];
      } else delete label.richText;
    }
    label.text = renamed;
  }
  return copy;
}

/** Prepare once for a preview and its matching placement. A subsequent paste
 * prepares a new set of identifiers against the updated destination page. */
export function prepareCircuitPaste(
  page: DrawingPage,
  fragment: DrawingPage,
  library: readonly SymbolDefinition[],
): DrawingPage {
  return prepareCopy(page, fragment, library, "clipboard");
}

function insertCircuit(
  document: DrawicDocument,
  page: DrawingPage,
  copy: DrawingPage,
  delta: Point,
  zOrder: string[],
  now: string,
) {
  const shift = ({ x, y }: Point) => ({ x: x + delta.x, y: y + delta.y });
  const nodes = copy.nodes.map((node) =>
    translateNodeLabelLayouts({ ...node, ...shift(node) }, delta));
  const nets = copy.nets.map((net) => ({
    ...net,
    wires: net.wires.map((wire) => ({ ...wire, points: wire.points.map(shift) })),
    junctions: net.junctions.map((joint) => ({ ...joint, point: shift(joint.point) })),
  }));
  const updated: DrawingPage = {
    ...page,
    nodes: [...page.nodes, ...nodes],
    nets: [...page.nets, ...nets],
    annotations: [...page.annotations, ...copy.annotations.map((label) => ({ ...label, ...shift(label) }))],
    shapes: [...page.shapes, ...copy.shapes.map((shape) => ({ ...shape, ...shift(shape) }))],
    zOrder,
  };
  // Ground is the sole structural name shared with the destination. Merge
  // those conductors now, so reopening the project won't change its topology.
  if (nets.some((net) => net.name?.trim() === "0") && page.nets.some((net) => net.name?.trim() === "0")) {
    const merged = canonicalizePageNetGraph(updated);
    const previous = new Set(paintOrderIds(page));
    const order = resolvePaintOrder(merged);
    const result = { ...merged, zOrder: order.map(({ id }) => id) };
    return {
      document: replacePage(document, result, now),
      selection: order.filter(({ id }) => !previous.has(id)),
    };
  }
  return { document: replacePage(document, updated, now), selection: resolvePaintOrder(copy) };
}

export function pasteCircuit(
  document: DrawicDocument,
  pageId: string,
  prepared: DrawingPage,
  delta: Point,
  now = new Date().toISOString(),
): { document: DrawicDocument; selection: SelectionRef[] } {
  const page = pageById(document, pageId);
  const ids = paintOrderIds(prepared);
  if (!ids.length) return { document, selection: [] };
  return insertCircuit(document, page, prepared, delta, [...paintOrderIds(page), ...ids], now);
}

/** Duplicate the induced circuit in one document revision. Selected boundary
 * wires never introduce a reference back to an unselected device. */
export function duplicateSelection(
  document: DrawicDocument,
  pageId: string,
  selection: readonly SelectionRef[],
  library: readonly SymbolDefinition[],
  now = new Date().toISOString(),
): { document: DrawicDocument; selection: SelectionRef[] } {
  const page = pageById(document, pageId);
  const fragment = selectionFragment(page, selection, library, "duplicate");
  if (!fragment.zOrder?.length) return { document, selection: [] };
  const copy = prepareCopy(page, fragment, library, "duplicate");
  const delta = copyOffset(page, fragment, library);
  const above = new Map(fragment.zOrder.map((id, index) => [id, copy.zOrder![index]!]));
  const zOrder = paintOrderIds(page).flatMap((id) => above.has(id) ? [id, above.get(id)!] : [id]);
  return insertCircuit(document, page, copy, delta, zOrder, now);
}
