import { describe, expect, it } from "vitest";
import { z } from "zod";
import { removeWire } from "../src/core/wireDeletion";
import { applyWiring, wiringOperations, type WiringOperation } from "../src/core/agentWiring";
import { buildConnectivity, pinGraphKey } from "../src/core/connectivity";
import { isOrthogonalPath } from "../src/core/geometry";
import {
  allWires,
  findWire,
  parseProjectText,
  pinEndpoint,
  serializeProject,
  type DrawicDocument,
} from "../src/core/model";
import { findNetGraphViolations } from "../src/core/netGraph";
import { resolveWirePoints } from "../src/core/wireMotion";
import { paintOrderIds } from "../src/core/zOrder";
import { addTestJunction, addTestNet, addTestWire, fixtureDocument, nodePin, testLibrary } from "./fixtures";

const operation = z.discriminatedUnion("type", [...wiringOperations]);
const p = (x: number, y: number) => ({ x, y });
const pin = (deviceId: string, pinId: string) => ({ deviceId, pinId });

function circuit() {
  const doc = fixtureDocument();
  const page = doc.pages[0]!;
  page.nodes.push(
    { ...nodePin(0, 0), id: "a" },
    { ...nodePin(0, 200), id: "b", reference: "R2" },
    { ...nodePin(200, 100, "resistor", 90), id: "c", reference: "R3" },
    { ...nodePin(-200, 100, "resistor", 90), id: "d", reference: "R4" },
  );
  addTestNet(page, "net", "OUT").color = "#225566";
  addTestWire(page, "net", "main", [p(0, 20), p(0, 180)], pinEndpoint(pin("a", "2")), pinEndpoint(pin("b", "1")));
  page.annotations.push({ kind: "net", id: "tag", wireId: "main", netId: "net", text: "OUT", size: 16, x: 20, y: 160 });
  return doc;
}

function run(doc: DrawicDocument, op: WiringOperation) {
  const original = serializeProject(doc);
  const result = applyWiring(doc, doc.pages[0]!.id, operation.parse(op), testLibrary);
  const page = result.pages[0]!;
  expect(serializeProject(doc)).toEqual(original);
  expect(parseProjectText(serializeProject(result))).toEqual(result);
  expect(findNetGraphViolations(page)).toEqual([]);
  for (const { wire } of allWires(page)) {
    expect(isOrthogonalPath(wire.points)).toBe(true);
    expect(resolveWirePoints(page, testLibrary, wire)).toEqual(wire.points);
  }
  return result;
}

const branch = { type: "branch_wire", id: "leg", wireId: "main", at: p(0, 100), start: pin("c", "2") } as const;

function bridgeCircuit() {
  const doc = fixtureDocument();
  const page = doc.pages[0]!;
  addTestNet(page, "signal", "OUT").color = "#225566";
  function trunk(x: number, prefix: string) {
    const top = prefix + "-top",
      bottom = prefix + "-bottom";
    page.nodes.push({ ...nodePin(x, 0), id: top }, { ...nodePin(x, 200), id: bottom });
    const junction = addTestJunction(page, "signal", prefix, x, 100);
    const join = { kind: "junction", junctionId: junction.id } as const;
    addTestWire(page, "signal", prefix + "-upper", [p(x, 20), junction.point], pinEndpoint(pin(top, "2")), join);
    addTestWire(page, "signal", prefix + "-lower", [junction.point, p(x, 180)], join, pinEndpoint(pin(bottom, "1")));
    return join;
  }
  const left = trunk(0, "left"),
    right = trunk(200, "right");
  addTestWire(page, "signal", "bridge", [p(0, 100), p(200, 100)], left, right);
  page.annotations.push({
    id: "label",
    kind: "net",
    text: "OUT",
    size: 16,
    netId: "signal",
    wireId: "right-lower",
    x: 20,
    y: 240,
  });
  page.zOrder = paintOrderIds(page);
  return doc;
}

describe("Agent wire removal", () => {
  it("separates the two sides of a deleted bridge and keeps a distant label on its surviving conductor", () => {
    const doc = bridgeCircuit();
    const before = serializeProject(doc);
    const result = removeWire(doc, "page_main", "bridge", testLibrary);
    const page = result.pages[0]!;
    const graph = buildConnectivity(page, testLibrary);
    const left = graph.networkIdByPin.get(pinGraphKey("left-top", 1));
    const right = graph.networkIdByPin.get(pinGraphKey("right-top", 1));
    expect(left).not.toBe(right);
    expect(graph.networkIdByPin.get(pinGraphKey("left-bottom", 0))).toBe(left);
    expect(graph.networkIdByPin.get(pinGraphKey("right-bottom", 0))).toBe(right);
    expect(graph.networkIdByAnnotation.get("label")).toBe(right);
    expect(page.nets).toHaveLength(2);
    expect(page.nets.map((net) => net.color)).toEqual(["#225566", "#225566"]);
    expect(page.nets.flatMap((net) => net.junctions)).toEqual([]);
    expect(allWires(page)).toHaveLength(2);
    const label = page.annotations[0]!;
    expect(findWire(page, label.wireId!)!.net).toMatchObject({ id: "signal", name: "OUT" });
    expect(page.zOrder).toEqual(paintOrderIds(page));
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(parseProjectText(serializeProject(result))).toEqual(result);
    expect(serializeProject(doc)).toBe(before);
  });

  it("keeps an alternate path via shared pins or explicit matching labels", () => {
    const loop = bridgeCircuit();
    addTestWire(
      loop.pages[0]!,
      "signal",
      "other",
      [p(0, 20), p(200, 20)],
      pinEndpoint(pin("left-top", "2")),
      pinEndpoint(pin("right-top", "2")),
    );
    const named = bridgeCircuit();
    named.pages[0]!.annotations.push({ ...named.pages[0]!.annotations[0]!, id: "alias", wireId: "left-lower" });
    for (const doc of [loop, named]) {
      const page = removeWire(doc, "page_main", "bridge", testLibrary).pages[0]!;
      expect(page.nets).toHaveLength(1);
      expect(page.nets[0]!.name).toBe("OUT");
      expect(findNetGraphViolations(page)).toEqual([]);
      for (const label of page.annotations) expect(findWire(page, label.wireId!)).not.toBeNull();
    }
  });

  it("preserves previously separate islands of the original named net when a bridge is removed", () => {
    const doc = bridgeCircuit();
    const source = doc.pages[0]!;
    addTestWire(source, "signal", "remote", [p(300, 0), p(340, 0)]);
    source.zOrder = paintOrderIds(source);
    const page = removeWire(doc, "page_main", "bridge", testLibrary).pages[0]!;
    expect(page.nets).toHaveLength(2);
    expect(findWire(page, "remote")!.net).toMatchObject({ id: "signal", name: "OUT", color: "#225566" });
    expect(findNetGraphViolations(page)).toEqual([]);
  });

  it("removes the last conductor and its label and rejects stale wire ids", () => {
    const doc = circuit();
    const page = removeWire(doc, "page_main", "main", testLibrary).pages[0]!;
    expect(page.nets).toEqual([]);
    expect(page.annotations).toEqual([]);
    expect(() => removeWire(doc, "page_main", "missing", testLibrary)).toThrow("unknown_wire");
  });
});

describe("Agent wiring", () => {
  it("draws explicit orthogonal wires with optional anchors and retains open ends", () => {
    const doc = run(circuit(), {
      type: "draw_wire",
      id: "new",
      start: pin("c", "1"),
      points: [p(220, 100), p(260, 100), p(260, 220)],
    });
    const page = doc.pages[0]!;
    const wire = findWire(page, "new")!.wire;
    expect(wire.start).toEqual(pinEndpoint(pin("c", "1")));
    expect(wire.end).toEqual({ kind: "open" });
    expect(page.zOrder).toContain("new");
    const next = run(doc, { type: "edit_wire", id: "new", end: p(300, 100) });
    expect(findWire(next.pages[0]!, "new")!.wire.points).toEqual([p(220, 100), p(300, 100)]);
  });

  it("retains the exact axis of an imported off-grid terminal while checking new bends", () => {
    const doc = fixtureDocument();
    doc.pages[0]!.nodes.push({ ...nodePin(10.25, 120), id: "imported" });
    const draw = { type: "draw_wire", id: "lead", start: pin("imported", "1") } as const;
    const points = [p(10.25, 100), p(10.25, 50), p(100, 50)];
    const placed = run(doc, { ...draw, points });
    expect(findWire(placed.pages[0]!, "lead")!.wire.points).toEqual(points);
    expect(() => run(doc, { ...draw, points: [p(10.25, 100), p(10.25, 51), p(100, 51)] })).toThrow("off_grid_wire");
  });

  it("edits bends and reroutes without losing the wire, name, color, endpoints or label", () => {
    const points = [p(0, 20), p(0, 40), p(50, 40), p(50, 120), p(0, 120), p(0, 180)];
    const doc = run(circuit(), { type: "edit_wire", id: "main", points });
    const placed = doc.pages[0]!;
    // Normalization can traverse a path in either direction.
    expect([points, [...points].reverse()]).toContainEqual(findWire(placed, "main")!.wire.points);
    expect(placed.annotations[0]!.y).not.toEqual(160);
    const rerouted = run(doc, { type: "edit_wire", id: "main", reroute: true }).pages[0]!;
    expect(rerouted.nets[0]).toMatchObject({ id: "net", name: "OUT", color: "#225566" });
    const wire = findWire(rerouted, "main")!.wire;
    expect([wire.start, wire.end]).toEqual(
      expect.arrayContaining([pinEndpoint(pin("a", "2")), pinEndpoint(pin("b", "1"))]),
    );
    expect(wire.points).toHaveLength(2);
    expect(rerouted.annotations[0]).toMatchObject({ netId: "net", wireId: "main", text: "OUT" });
  });

  it("disconnects a replaced pin, leaving the retained endpoint and net label attached", () => {
    const result = run(circuit(), { type: "edit_wire", id: "main", end: pin("c", "2") });
    const page = result.pages[0]!;
    const graph = buildConnectivity(page, testLibrary);
    const active = graph.networkIdByWire.get("main");
    expect(graph.networkIdByPin.get(pinGraphKey("a", 1))).toEqual(active);
    expect(graph.networkIdByPin.get(pinGraphKey("c", 1))).toEqual(active);
    expect(graph.networkIdByPin.get(pinGraphKey("b", 0))).not.toEqual(active);
    expect(graph.networkIdByAnnotation.get("tag")).toEqual(active);
  });

  it("separates a conductor from its old shared pin even if more wires remain in that net", () => {
    const doc = circuit();
    addTestWire(doc.pages[0]!, "net", "side", [p(0, 180), p(100, 180)], pinEndpoint(pin("b", "1")));
    const result = run(doc, {
      type: "edit_wire",
      id: "side",
      start: pin("c", "2"),
      points: [p(180, 100), p(100, 100), p(100, 180)],
    });
    const graph = buildConnectivity(result.pages[0]!, testLibrary);
    expect(graph.networkIdByWire.get("side")).not.toEqual(graph.networkIdByWire.get("main"));
    expect(graph.networkIdByWire.get("side")).toEqual(graph.networkIdByPin.get(pinGraphKey("c", 1)));
    expect(graph.networkIdByWire.get("main")).toEqual(graph.networkIdByPin.get(pinGraphKey("b", 0)));
  });

  it("moves the wire label with a rewired side and refuses a split that same-name labels would undo", () => {
    const doc = circuit();
    const source = doc.pages[0]!;
    addTestWire(source, "net", "sibling", [p(0, 180), p(-100, 180)], pinEndpoint(pin("b", "1")));
    const edit = { type: "edit_wire", id: "main", end: pin("c", "2") } as const;
    const page = run(doc, edit).pages[0]!;
    const fresh = findWire(page, "main")!.net;
    expect(fresh.name).toBe("OUT");
    expect(page.annotations[0]!.netId).toEqual(fresh.id);
    expect(findWire(page, "sibling")!.net.name).toBeUndefined();
    source.annotations.push({ ...source.annotations[0]!, id: "other-label", wireId: "sibling" });
    expect(() => applyWiring(doc, source.id, edit, testLibrary)).toThrow("rewire_still_connected");
  });

  it("refuses to join unrelated named nets or pick up a positional net label by accident", () => {
    const doc = circuit();
    const page = doc.pages[0]!;
    addTestNet(page, "supply", "VCC");
    addTestWire(page, "supply", "feed", [p(180, 100), p(180, 300)], pinEndpoint(pin("c", "2")));
    expect(() => applyWiring(doc, page.id, branch, testLibrary)).toThrow("net_name_conflict");
    page.annotations.push({ id: "input", kind: "net", text: "IN", x: 100, y: 70, size: 16 });
    expect(() =>
      applyWiring(doc, page.id, { type: "draw_wire", id: "contact", points: [p(20, 70), p(120, 70)] }, testLibrary),
    ).toThrow("wire_hits_net_label");
    expect(() =>
      applyWiring(doc, page.id, { type: "draw_wire", id: "end", points: [p(0, 40), p(120, 40)] }, testLibrary),
    ).toThrow("open_end_on_wire");
  });

  it("branches into the requested wire and extends the same junction without joining another net", () => {
    const doc = circuit();
    const first = run(doc, branch);
    const page = first.pages[0]!;
    expect(page.nets[0]!.wires).toHaveLength(3);
    expect(page.nets[0]!.junctions).toMatchObject([{ point: p(0, 100) }]);
    const lower = page.nets[0]!.wires.find((wire) => wire.points.some((point) => point.y === 180));
    expect(page.annotations[0]!.wireId).toBe(lower!.id);
    const next = run(first, { ...branch, id: "left", start: pin("d", "1"), points: [p(-180, 100), p(0, 100)] });
    expect(next.pages[0]!.nets[0]!.wires).toHaveLength(4);
    expect(next.pages[0]!.nets[0]!.junctions).toEqual(page.nets[0]!.junctions);
  });

  it("uses wire identity rather than the first conductor at a crossing", () => {
    const doc = circuit();
    const source = doc.pages[0]!;
    addTestWire(source, "other", "passing", [p(-50, 100), p(0, 100)]);
    source.nets.reverse();
    const first = run(doc, branch);
    const graph = buildConnectivity(first.pages[0]!, testLibrary);
    expect(graph.networkIdByWire.get("main")).toEqual(graph.networkIdByWire.get("leg"));
    expect(graph.networkIdByWire.get("passing")).not.toEqual(graph.networkIdByWire.get("leg"));
  });

  it("approaches an offset branch point from the side instead of running down the existing trunk", () => {
    const doc = run(circuit(), { ...branch, at: p(0, 140) });
    const net = doc.pages[0]!.nets[0]!;
    expect(net.wires).toHaveLength(3);
    expect(net.junctions).toMatchObject([{ point: p(0, 140) }]);
    expect(findWire(doc.pages[0]!, "leg")!.wire.points).toContainEqual(p(0, 140));
  });

  it("moves a junction and its incident paths together, then detaches a branch without a stale junction", () => {
    const doc = run(circuit(), branch);
    const junction = doc.pages[0]!.nets[0]!.junctions[0]!;
    const moved = run(doc, { type: "move_junction", id: junction.id, x: 40, y: 110 });
    const net = moved.pages[0]!.nets[0]!;
    expect(net.junctions).toEqual([{ id: junction.id, point: p(40, 110) }]);
    for (const wire of net.wires) expect(wire.points).toContainEqual(p(40, 110));
    const leg = findWire(moved.pages[0]!, "leg")!.wire;
    const detach = leg.start.kind === "junction" ? { start: p(90, 100) } : { end: p(90, 100) };
    const separated = run(moved, { type: "edit_wire", id: "leg", ...detach }).pages[0]!;
    expect(separated.nets).toHaveLength(2);
    expect(separated.nets.flatMap((item) => item.junctions)).toEqual([]);
    expect(separated.nets.flatMap((item) => item.wires)).toHaveLength(2);
    expect(findWire(separated, separated.annotations[0]!.wireId!)!.net.id).toBe("net");
  });

  it("uses canvas segment semantics and keeps fixed terminal coordinates", () => {
    const first = run(circuit(), { type: "move_segment", id: "main", segmentIndex: 0, offset: 30 });
    const expected = [p(0, 20), p(30, 20), p(30, 180), p(0, 180)];
    expect([expected, [...expected].reverse()]).toContainEqual(findWire(first.pages[0]!, "main")!.wire.points);
    const second = run(first, { type: "move_segment", id: "main", segmentIndex: 1, offset: -10 });
    expect(findWire(second.pages[0]!, "main")!.wire.points).toContainEqual(p(20, 20));
    expect(run(second, { type: "move_segment", id: "main", segmentIndex: 0, offset: 0 })).toBe(second);
  });

  it("rejects invalid endpoints, electrical joins and malformed geometry before changing the page", () => {
    const doc = circuit();
    const before = serializeProject(doc);
    const apply = (op: WiringOperation) => applyWiring(doc, "page_main", op, testLibrary);
    expect(() => apply({ ...branch, at: p(0, 20) })).toThrow("invalid_branch_target");
    expect(() => apply({ ...branch, at: p(10, 100) })).toThrow("invalid_branch_target");
    expect(() => apply({ type: "edit_wire", id: "main", start: pin("a", "3") })).toThrow("unknown_pin");
    expect(() => apply({ type: "edit_wire", id: "main", end: pin("a", "2") })).toThrow("coincident_endpoints");
    expect(() => apply({ type: "edit_wire", id: "main", points: [p(0, 20), p(0, 100)] })).toThrow("endpoint_mismatch");
    expect(() => apply({ type: "edit_wire", id: "main", end: p(0, 210), points: [p(0, 20), p(0, 210)] })).toThrow(
      "unselected_pin",
    );
    expect(() => apply({ type: "move_segment", id: "main", segmentIndex: 4, offset: 10 })).toThrow("unknown_segment");
    expect(() => apply({ type: "move_junction", id: "missing", x: 0, y: 0 })).toThrow("unknown_junction");
    const draw = (points: ReturnType<typeof p>[]) => apply({ type: "draw_wire", id: "new", points });
    expect(() => draw([p(10, 0), p(20, 10)])).toThrow("invalid_wire_path");
    expect(() => draw([p(20, 0), p(40, 0), p(30, 0)])).toThrow("invalid_wire_path");
    expect(() => draw([p(10, 0), p(50, 0), p(50, 20), p(30, 20), p(30, -20)])).toThrow("self_intersecting_wire");
    expect(() => draw([p(5, 0), p(5, 30)])).toThrow("off_grid_wire");
    expect(serializeProject(doc)).toBe(before);
  });

  it("bounds requested paths, positions, segment offsets and strict object fields", () => {
    const draw = { type: "draw_wire", id: "new" };
    expect(operation.safeParse({ ...draw, points: [p(0, 0)] }).success).toBe(false);
    expect(operation.safeParse({ ...draw, points: Array(129).fill(p(0, 0)) }).success).toBe(false);
    expect(operation.safeParse({ ...draw, points: [p(0, 0), p(100010, 0)] }).success).toBe(false);
    expect(operation.safeParse({ ...branch, at: p(0, 3.1) }).success).toBe(false);
    expect(operation.safeParse({ ...branch, unrelated: true }).success).toBe(false);
    expect(operation.safeParse({ type: "move_segment", id: "x", segmentIndex: -1, offset: 10 }).success).toBe(false);
    expect(operation.safeParse({ type: "move_segment", id: "x", segmentIndex: 1, offset: 6 }).success).toBe(false);
  });
});
