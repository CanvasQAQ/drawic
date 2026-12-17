import { z } from "zod";
import { id, coordinate, grid, pin } from "./agentFields";
import { buildConnectivity, junctionGraphKey } from "./connectivity";
import { repairWireLabels, touchesPath } from "./wireDeletion";
import {
  GRID_SIZE,
  distance,
  isOrthogonalPath,
  nodePinPosition,
  pointOnSegment,
  pointsEqual,
  roundToGrid,
  segmentIntersection,
  simplifyOrthogonalPath,
} from "./geometry";
import {
  allWires,
  createEmptyNet,
  endpointAnchor,
  findJunction,
  findWire,
  pageById,
  pinEndpoint,
  replacePage,
  type ConnectionAnchor,
  type DrawingPage,
  type DrawicDocument,
  type LocatedWire,
  type Point,
  type SymbolDefinition,
  type Wire,
  type WireEndpoint,
} from "./model";
import { canonicalizePageNetGraph, findNetGraphViolations } from "./netGraph";
import { pinPointForAnchor, routeWireGeometry } from "./routing";
import { dragSegment, moveAttachedAnnotations, resolveWirePoints } from "./wireMotion";
import { paintOrderIds, withPaintEntry } from "./zOrder";

const position = z.object({ x: grid, y: grid }).strict();
const endpoint = z.union([pin, position]);
// Imported terminals can be off-grid. Check their exact axes against the
// resolved anchors once the current page is available.
const path = z
  .array(z.object({ x: coordinate, y: coordinate }).strict())
  .min(2)
  .max(128);

export const wiringOperations = [
  z
    .object({
      type: z.literal("edit_wire"),
      id,
      start: endpoint.optional(),
      end: endpoint.optional(),
      points: path.optional(),
      reroute: z.literal(true).optional(),
    })
    .strict(),
  z.object({ type: z.literal("draw_wire"), id, points: path, start: pin.optional(), end: pin.optional() }).strict(),
  z
    .object({ type: z.literal("branch_wire"), id, start: pin, wireId: id, at: position, points: path.optional() })
    .strict(),
  z.object({ type: z.literal("move_segment"), id, segmentIndex: z.number().int().min(0), offset: grid }).strict(),
  z.object({ type: z.literal("move_junction"), id, x: grid, y: grid }).strict(),
] as const;
export type WiringOperation = z.infer<(typeof wiringOperations)[number]>;
type Library = readonly SymbolDefinition[];

function locate(page: DrawingPage, id: string, library: Library): LocatedWire {
  const located = findWire(page, id);
  if (!located) throw new Error("unknown_wire");
  const points = resolveWirePoints(page, library, located.wire);
  if (!points) throw new Error("unresolved_wire");
  return { net: located.net, wire: { ...located.wire, points } };
}

function terminal(
  page: DrawingPage,
  library: Library,
  requested: ConnectionAnchor | Point | undefined,
  previous: WireEndpoint | undefined,
  previousPoint: Point | undefined,
  drawnPoint: Point | undefined,
) {
  if (requested && "deviceId" in requested) {
    const point = pinPointForAnchor(page, library, requested);
    if (!point) throw new Error("unknown_pin");
    return { anchor: pinEndpoint(requested), point };
  }
  const anchor: WireEndpoint = requested || !previous ? { kind: "open" } : previous;
  const point = requested ?? (anchor.kind === "open" ? (drawnPoint ?? previousPoint) : previousPoint);
  if (!point) throw new Error("missing_wire_endpoint");
  return { anchor, point };
}

function validatePath(points: Point[]): Point[] {
  if (
    points.length < 2 ||
    points.length > 128 ||
    !isOrthogonalPath(points) ||
    points.some(({ x, y }) => !Number.isFinite(x + y) || Math.abs(x) > 100000 || Math.abs(y) > 100000)
  ) {
    throw new Error("invalid_wire_path");
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    if (
      pointsEqual(a, b) ||
      (i > 1 && (pointOnSegment(b, points[i - 2]!, a, 0) || pointOnSegment(points[i - 2]!, a, b, 0)))
    )
      throw new Error("invalid_wire_path");
    for (let j = 1; j < i - 1; j++) {
      const c = points[j - 1]!,
        d = points[j]!;
      if (segmentIntersection(a, b, c, d) || pointOnSegment(a, c, d, 0) || pointOnSegment(b, c, d, 0)) {
        throw new Error("self_intersecting_wire");
      }
    }
  }
  return simplifyOrthogonalPath(points);
}

/** Enter a branch from an unused side. Routing directly to its coordinates
 * can run along the trunk and put the actual junction at a different point. */
function approach(page: DrawingPage, id: string, at: Point, from: Point): Point {
  const adjacent = page.nets.flatMap((net) =>
    net.wires.filter((wire) => wire.id !== id && touchesPath(at, wire.points)),
  );
  const options = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ]
    .filter(({ x, y }) => !adjacent.some((wire) => touchesPath({ x: at.x + x, y: at.y + y }, wire.points)))
    .map(({ x, y }) => ({ x: at.x + x * GRID_SIZE, y: at.y + y * GRID_SIZE }))
    .sort((a, b) => distance(a, from) - distance(b, from));
  if (!options.length) throw new Error("junction_conflict");
  return options[0]!;
}

function makeWire(
  page: DrawingPage,
  library: Library,
  op: Exclude<WiringOperation, { type: "move_junction" | "move_segment" }>,
  old?: Wire,
): Wire {
  if (op.type === "edit_wire") {
    if (!op.points && !op.reroute && !op.start && !op.end) throw new Error("empty_wire_edit");
    if (op.points && op.reroute) throw new Error("conflicting_wire_route");
  }
  const start = terminal(page, library, op.start, old?.start, old?.points[0], op.points?.[0]);
  const end = terminal(
    page,
    library,
    op.type === "branch_wire" ? op.at : op.end,
    old?.end,
    old?.points.at(-1),
    op.points?.at(-1),
  );
  if (pointsEqual(start.point, end.point)) throw new Error("coincident_endpoints");
  if (op.points) {
    if (!pointsEqual(start.point, op.points[0]!, 0) || !pointsEqual(end.point, op.points.at(-1)!, 0)) {
      throw new Error("wire_endpoint_mismatch");
    }
    for (const axis of ["x", "y"] as const) {
      const allowed = new Set(old?.points.map((point) => point[axis]));
      if (start.anchor.kind !== "open") allowed.add(start.point[axis]);
      if (end.anchor.kind !== "open") allowed.add(end.point[axis]);
      if (op.points.some((point) => point[axis] % GRID_SIZE !== 0 && !allowed.has(point[axis]))) {
        throw new Error("off_grid_wire");
      }
    }
  }
  let points = op.points;
  if (!points) {
    const a = start.anchor.kind === "junction" ? approach(page, op.id, start.point, end.point) : start.point;
    const b =
      op.type === "branch_wire" || end.anchor.kind === "junction"
        ? approach(page, op.id, end.point, start.point)
        : end.point;
    const routed = routeWireGeometry(page, library, a, b, endpointAnchor(start.anchor), endpointAnchor(end.anchor));
    points = simplifyOrthogonalPath([start.point, ...routed, end.point]);
  }
  return { id: op.id, start: start.anchor, end: end.anchor, points: validatePath(points) };
}

function key(end: WireEndpoint): string | undefined {
  if (end.kind === "open") return undefined;
  return end.kind === "junction" ? junctionGraphKey(end.junctionId) : JSON.stringify([end.deviceId, end.pinId]);
}

/** No extra terminals may silently join the path. Existing interior pin
 * contacts can stay where they were, except a pin explicitly disconnected. */
function checkContacts(page: DrawingPage, library: Library, wire: Wire, branch: boolean, old?: Wire) {
  const ends = new Set([key(wire.start), key(wire.end)]);
  for (const node of page.nodes) {
    const symbol = library.find((item) => item.id === node.symbolId);
    if (!symbol) continue;
    symbol.pins.forEach((pin, index) => {
      const terminal = key({ kind: "pin", deviceId: node.id, pinId: pin.key });
      if (ends.has(terminal)) return;
      const point = nodePinPosition(node, symbol, index);
      if (!touchesPath(point, wire.points, 0.7)) return;
      if (!old || key(old.start) === terminal || key(old.end) === terminal || !touchesPath(point, old.points, 0.7)) {
        throw new Error("wire_hits_unselected_pin");
      }
    });
  }
  if (
    page.annotations.some(
      (label) =>
        label.kind === "net" &&
        !label.pinAnchor &&
        !label.wireId &&
        touchesPath(label, wire.points, 7) &&
        (!old || !touchesPath(label, old.points, 7)),
    )
  ) {
    throw new Error("wire_hits_net_label");
  }
  // A point on another wire would look like a junction but remain open.
  // Creating a branch explicitly identifies which conductor to attach to.
  const open: Point[] = [];
  if (wire.start.kind === "open") open.push(wire.points[0]!);
  if (wire.end.kind === "open" && !branch) open.push(wire.points.at(-1)!);
  if (
    open.length &&
    allWires(page).some(
      ({ wire: other }) =>
        other.id !== wire.id &&
        open.some((point) => touchesPath(point, resolveWirePoints(page, library, other) ?? other.points)),
    )
  ) {
    throw new Error("open_end_on_wire");
  }
}

function ends(wire: Wire): string[] {
  return [key(wire.start), key(wire.end)].filter((id): id is string => id !== undefined);
}

/** Net ownership itself implies connectivity. After detaching a shared pin
 * or junction, the wire and the conductors still attached to it need a new
 * owner. Otherwise the removed terminal would stay electrically connected. */
function replaceWire(page: DrawingPage, { net, wire: old }: LocatedWire, wire: Wire): DrawingPage {
  const reached = new Set(ends(wire));
  const siblings = net.wires.filter((item) => item.id !== old.id);
  const dropped = ends(old).filter((id) => !reached.has(id) && siblings.some((item) => ends(item).includes(id)));
  if (!dropped.length) {
    const wires = net.wires.map((item) => (item.id === old.id ? wire : item));
    return { ...page, nets: page.nets.map((item) => (item.id === net.id ? { ...net, wires } : item)) };
  }
  const incident = new Map<string, Wire[]>();
  for (const sibling of siblings) {
    for (const id of ends(sibling)) {
      const adjacent = incident.get(id) ?? [];
      adjacent.push(sibling);
      incident.set(id, adjacent);
    }
  }
  const moved = new Set([wire.id]);
  for (const id of reached) {
    for (const adjacent of incident.get(id) ?? []) {
      if (moved.has(adjacent.id)) continue;
      moved.add(adjacent.id);
      for (const other of ends(adjacent)) reached.add(other);
    }
  }
  if (dropped.some((id) => reached.has(id))) throw new Error("rewire_still_connected");
  const movedJoint = ({ id }: { id: string }) => reached.has(junctionGraphKey(id));
  const fresh = createEmptyNet(undefined, undefined, net.color);
  fresh.wires = [wire, ...siblings.filter((item) => moved.has(item.id))];
  fresh.junctions = net.junctions.filter(movedJoint);
  const remaining = {
    ...net,
    wires: siblings.filter((item) => !moved.has(item.id)),
    junctions: net.junctions.filter((joint) => !movedJoint(joint)),
  };
  // Keep a unique visible name with its label. Matching labels on both
  // sides would silently rejoin the two networks after separation.
  const labels = page.annotations.filter((label) => label.kind === "net" && label.text.trim());
  const carried = new Set(labels.filter((label) => label.wireId && moved.has(label.wireId)));
  const names = new Set([...carried].map((label) => label.text.trim()));
  if (labels.some((label) => !carried.has(label) && label.netId === net.id && names.has(label.text.trim()))) {
    throw new Error("rewire_still_connected");
  }
  if (net.name && names.has(net.name.trim())) {
    fresh.name = net.name;
    delete remaining.name;
  }
  return {
    ...page,
    nets: [...page.nets.map((item) => (item.id === net.id ? remaining : item)), fresh],
    annotations: page.annotations.map((label) =>
      label.wireId && moved.has(label.wireId) ? { ...label, netId: fresh.id } : label,
    ),
  };
}

function shiftJunction(page: DrawingPage, library: Library, id: string, at: Point): Wire[] {
  const found = findJunction(page, id);
  if (!found) throw new Error("unknown_junction");
  if (pointsEqual(found.junction.point, at)) return [];
  const result: Wire[] = [];
  for (const wire of found.net.wires) {
    const start = wire.start.kind === "junction" && wire.start.junctionId === id;
    if (!start && !(wire.end.kind === "junction" && wire.end.junctionId === id)) continue;
    const points = resolveWirePoints(page, library, wire);
    if (!points) throw new Error("unresolved_wire");
    if (!start) points.reverse();
    const first = points[0]!,
      next = points[1]!;
    const vertical = first.x === next.x;
    const bend = vertical ? { x: at.x, y: next.y } : { x: next.x, y: at.y };
    // Keep the side from which each branch enters the junction. A two-point
    // wire has no movable bend, so keep the far terminal fixed with a jog.
    if (points.length > 2) points[1] = bend;
    else if (!pointsEqual(next, bend)) {
      const mid = roundToGrid(vertical ? (next.y + at.y) / 2 : (next.x + at.x) / 2);
      if (vertical) points.splice(1, 0, { x: at.x, y: mid }, { x: next.x, y: mid });
      else points.splice(1, 0, { x: mid, y: at.y }, { x: mid, y: next.y });
    }
    points[0] = at;
    if (!start) points.reverse();
    result.push({ ...wire, points: validatePath(simplifyOrthogonalPath(points)) });
  }
  return result;
}

function samePath(a: Point[], b: Point[]): boolean {
  return a.length === b.length && a.every((point, i) => pointsEqual(point, b[i]!));
}

function validateConnections(page: DrawingPage, library: Library, wire: Wire, old?: Wire) {
  const dropped = old
    ? [old.start, old.end].filter(
        (end) => end.kind === "pin" && key(end) !== key(wire.start) && key(end) !== key(wire.end),
      )
    : [];
  if (!dropped.length && !page.nets.some((net) => net.name) && !page.annotations.some((a) => a.kind === "net")) return;
  const graph = buildConnectivity(page, library);
  const network = graph.networkIdByWire.get(wire.id)!;
  if ((graph.netNamesByGroup.get(network)?.length ?? 0) > 1) throw new Error("net_name_conflict");
  for (const pin of graph.pinTerminals) {
    if (
      graph.networkIdByPin.get(pin.key) === network &&
      dropped.some(
        (end) => end.kind === "pin" && end.deviceId === pin.node.id && end.pinId === pin.symbol.pins[pin.pinIndex]!.key,
      )
    ) {
      throw new Error("rewire_still_connected");
    }
  }
}

export function applyWiring(
  document: DrawicDocument,
  pageId: string,
  op: WiringOperation,
  library: Library,
): DrawicDocument {
  const page = pageById(document, pageId);
  let next: DrawingPage;
  let changes: Wire[];
  const creating = op.type === "draw_wire" || op.type === "branch_wire";
  if (creating && findWire(page, op.id)) throw new Error("duplicate_id");
  if (op.type === "move_junction") {
    const at = { x: op.x, y: op.y };
    changes = shiftJunction(page, library, op.id, at);
    if (!changes.length) return document;
    const moved = new Map(changes.map((wire) => [wire.id, wire]));
    next = {
      ...page,
      nets: page.nets.map((net) => ({
        ...net,
        wires: net.wires.map((item) => moved.get(item.id) ?? item),
        junctions: net.junctions.map((joint) => (joint.id === op.id ? { ...joint, point: at } : joint)),
      })),
    };
  } else if (creating) {
    const wire = makeWire(page, library, op);
    changes = [wire];
    if (op.type === "branch_wire") {
      const target = locate(page, op.wireId, library);
      const { points, start, end } = target.wire;
      if (
        !touchesPath(op.at, points) ||
        (pointsEqual(op.at, points[0]!) && start.kind !== "junction") ||
        (pointsEqual(op.at, points.at(-1)!) && end.kind !== "junction")
      )
        throw new Error("invalid_branch_target");
      // Resolve by owner ID. A different wire may cross the target here.
      const wires = target.net.wires.map((item) => (item.id === op.wireId ? target.wire : item));
      next = {
        ...page,
        nets: page.nets.map((net) => (net.id === target.net.id ? { ...net, wires: [...wires, wire] } : net)),
      };
    } else {
      next = { ...page, nets: [...page.nets, { ...createEmptyNet(), wires: [wire] }] };
    }
  } else {
    const located = locate(page, op.id, library);
    const old = located.wire;
    let wire: Wire;
    if (op.type === "move_segment") {
      if (!old.points[op.segmentIndex + 1]) throw new Error("unknown_segment");
      if (!op.offset) return document;
      const points = dragSegment(old, op.segmentIndex, { x: op.offset, y: op.offset });
      wire = { ...old, points: validatePath(points) };
    } else wire = makeWire(page, library, op, old);
    if (samePath(old.points, wire.points) && key(old.start) === key(wire.start) && key(old.end) === key(wire.end)) {
      return document;
    }
    changes = [wire];
    next = replaceWire(page, located, wire);
  }
  for (const wire of changes) {
    const old = creating ? undefined : locate(page, wire.id, library).wire;
    checkContacts(page, library, wire, op.type === "branch_wire", old);
    if (!old || key(old.start) !== key(wire.start) || key(old.end) !== key(wire.end)) {
      validateConnections(next, library, wire, old);
    }
  }
  if (!creating) next.annotations = moveAttachedAnnotations(page, next, library, new Set());
  next = canonicalizePageNetGraph(next);
  for (const wire of changes) {
    const actual = findWire(next, wire.id)?.wire;
    if (!actual || !(samePath(actual.points, wire.points) || samePath(actual.points, [...wire.points].reverse()))) {
      throw new Error("wire_path_conflict");
    }
    if (op.type === "branch_wire" && actual.start.kind !== "junction" && actual.end.kind !== "junction") {
      throw new Error("invalid_branch_target");
    }
  }
  if (op.type === "move_junction" && !findJunction(next, op.id)) throw new Error("junction_conflict");
  next.annotations = repairWireLabels(page, next, op.type === "branch_wire" ? op : undefined);
  if (creating) next = withPaintEntry(next, { kind: "wire", id: op.id });
  if (next.zOrder) next.zOrder = paintOrderIds(next);
  if (findNetGraphViolations(next).some((issue) => changes.some((wire) => wire.id === issue.itemId))) {
    throw new Error("invalid_net_graph");
  }
  return replacePage(document, next);
}
