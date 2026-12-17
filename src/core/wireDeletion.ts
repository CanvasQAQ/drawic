import { buildConnectivity } from "./connectivity";
import { removeSelection } from "./editor";
import { distance, nearestPointOnSegments, pointOnSegment } from "./geometry";
import {
  createEmptyNet,
  findWire,
  pageById,
  replacePage,
  type DrawingPage,
  type DrawicDocument,
  type Net,
  type Point,
  type SymbolDefinition,
  type Wire,
} from "./model";

type Library = readonly SymbolDefinition[];

export function touchesPath(point: Point, points: Point[], tolerance = 0): boolean {
  return points.some((end, i) => i > 0 && pointOnSegment(point, points[i - 1]!, end, tolerance));
}

/** Probe the normal connectivity rules without letting the affected net's
 * own ID or name force all its wires together. Pins, junctions, alternate
 * routes and explicit labels still conduct. These owners are never saved. */
function independentConnections(page: DrawingPage, net: Net, library: Library) {
  const probes: Net[] = [
    ...net.wires.map((wire) => ({ id: wire.id, wires: [wire], junctions: [] })),
    ...net.junctions.map((joint) => ({ id: joint.id, wires: [], junctions: [joint] })),
  ];
  return buildConnectivity(
    {
      ...page,
      nets: [...page.nets.filter((item) => item !== net), ...probes],
      annotations: page.annotations.map((label) => {
        if (label.netId !== net.id) return label;
        const { netId, ...detached } = label;
        return detached;
      }),
    },
    library,
  );
}

export function removeWire(document: DrawicDocument, pageId: string, wireId: string, library: Library): DrawicDocument {
  const before = pageById(document, pageId);
  const original = findWire(before, wireId)?.net;
  if (!original) throw new Error("unknown_wire");
  const removed = removeSelection(document, pageId, [{ kind: "wire", id: wireId }]);
  const page = pageById(removed, pageId);
  const net = page.nets.find((item) => item.id === original.id);
  if (!net?.wires.length) return removed;

  // Collapsing a degree-two junction can retire either adjacent wire ID.
  // Preserve the original binding even if the text sits over another wire.
  const oldLabels = new Map(
    before.annotations
      .filter((label) => label.wireId && original.wires.some((wire) => wire.id === label.wireId))
      .map((label) => [label.id, label]),
  );
  const annotations = repairWireLabels(before, {
    ...page,
    annotations: page.annotations.map((label) => oldLabels.get(label.id) ?? label),
  });
  const repaired = { ...page, annotations };
  const keep = () => replacePage(removed, repaired, removed.modifiedAt);
  if (net.wires.length === 1) return keep();
  const graph = independentConnections(repaired, net, library);
  const group = (wire: Wire) => graph.networkIdByWire.get(wire.id)!;
  if (new Set(net.wires.map(group)).size === 1) return keep();

  // An existing named net may also own disconnected islands. Split only
  // the component that contained the removed conductor.
  const prior = independentConnections(before, original, library).networkIdByWire;
  const affected = new Set(net.wires.filter((wire) => prior.get(wire.id) === prior.get(wireId)).map(group));
  if (affected.size < 2) return keep();
  const named = annotations.find(
    (label) =>
      label.kind === "net" &&
      label.text.trim() === net.name?.trim() &&
      affected.has(graph.networkIdByAnnotation.get(label.id)!),
  );
  const keeper = named ? graph.networkIdByAnnotation.get(named.id)! : [...affected][0]!;
  const primary: Net = { ...net, wires: [], junctions: [] };
  const owners = new Map([[keeper, primary]]);
  for (const id of affected) {
    if (id !== keeper) owners.set(id, createEmptyNet(undefined, undefined, net.color));
  }
  for (const wire of net.wires) (owners.get(group(wire)) ?? primary).wires.push(wire);
  for (const joint of net.junctions) {
    (owners.get(graph.networkIdByJunction.get(joint.id)!) ?? primary).junctions.push(joint);
  }
  return replacePage(
    removed,
    {
      ...page,
      nets: page.nets.flatMap((item) => (item === net ? [...owners.values()] : [item])),
      annotations: annotations.map((label) => {
        if (label.netId !== net.id) return label;
        const owner = owners.get(graph.networkIdByAnnotation.get(label.id)!);
        return owner && owner !== primary ? { ...label, netId: owner.id } : label;
      }),
    },
    removed.modifiedAt,
  );
}

/** A split or a degree-two merge can retire a wire ID. Keep labels attached
 * to the closest surviving section even if the text is far from the path. */
export function repairWireLabels(before: DrawingPage, page: DrawingPage, branch?: { id: string; wireId: string }) {
  return page.annotations.map((label) => {
    if (!label.wireId) return label;
    const located = findWire(page, label.wireId);
    if (located && label.wireId !== branch?.wireId) return label;
    const old = findWire(before, label.wireId);
    if (!old) return label;
    const net = located?.net ?? page.nets.find((item) => item.id === (label.netId ?? old.net.id));
    if (!net) return label;
    const [a, b] = old.wire.points;
    if (!located && a && b) {
      const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const merged = net.wires.find((item) => touchesPath(midpoint, item.points));
      if (merged) return { ...label, wireId: merged.id };
    }
    const closest = net.wires
      .filter(
        (item) =>
          item.id !== branch?.id && (!located || item.points.every((point) => touchesPath(point, old.wire.points))),
      )
      .map((item) => {
        const segments = item.points.slice(1).map((end, i) => ({ start: item.points[i]!, end }));
        return { id: item.id, distance: distance(label, nearestPointOnSegments(label, segments)) };
      })
      .sort((a, b) => a.distance - b.distance)[0];
    return closest ? { ...label, wireId: closest.id } : label;
  });
}
