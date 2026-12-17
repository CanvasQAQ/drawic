import { describe, expect, it } from "vitest";
import { buildConnectivity } from "../src/core/connectivity";
import {
  circuitOrigin, copyCircuit, createPasteConflictCheck, pasteCircuit, pasteCircuitConflict, prepareCircuitPaste, selectNet,
} from "../src/core/duplicateSelection";
import { duplicateSelection, moveNodes } from "../src/core/editor";
import { commitHistory, createHistory, redoHistory, undoHistory } from "../src/core/history";
import {
  allWires, createEmptyPage, parseProjectText, serializeProject, type SelectionRef,
} from "../src/core/model";
import { findNetGraphViolations } from "../src/core/netGraph";
import { exportSpice, importSpice } from "../src/core/spice";
import { resolveWirePoints } from "../src/core/wireMotion";
import { addTestJunction, addTestNet, addTestWire, fixtureDocument, nodePin, testLibrary } from "./fixtures";

const selectNodes = (...ids: string[]): SelectionRef[] => ids.map((id) => ({ kind: "node", id }));

function branch() {
  const doc = fixtureDocument();
  const page = doc.pages[0]!;
  page.nodes.push(
    { ...nodePin(100, 100), id: "a", reference: "R1" },
    { ...nodePin(100, 240), id: "b", reference: "R2" },
    { ...nodePin(200, 100), id: "c", reference: "R3" },
  );
  addTestNet(page, "signal", "OUT").color = "#119955";
  const joint = addTestJunction(page, "signal", "tap", 100, 170);
  const tap = { kind: "junction", junctionId: joint.id } as const;
  addTestWire(page, "signal", "upper", [{ x: 100, y: 120 }, joint.point],
    { kind: "pin", deviceId: "a", pinId: "2" }, tap);
  addTestWire(page, "signal", "lower", [joint.point, { x: 100, y: 220 }],
    tap, { kind: "pin", deviceId: "b", pinId: "1" });
  addTestWire(page, "signal", "branch", [joint.point, { x: 200, y: 170 }, { x: 200, y: 120 }],
    tap, { kind: "pin", deviceId: "c", pinId: "2" });
  page.annotations.push({
    id: "out", kind: "net", netId: "signal", wireId: "lower", text: "OUT", x: 140, y: 195, size: 14,
  });
  return doc;
}

describe("circuit clipboard", () => {
  it("copies a physical net across pages with open ends, bends, junctions and its distant label", () => {
    const doc = branch();
    const source = doc.pages[0]!;
    const target = createEmptyPage("Details");
    doc.pages.push(target);
    const before = serializeProject(doc);
    const selection = selectNet(source, "branch");
    expect(selection.map((item) => item.id).sort()).toEqual(["branch", "junction:tap", "lower", "out", "upper"]);
    expect(selectNet(source, "absent")).toEqual([]);
    const fragment = copyCircuit(source, selection, testLibrary)!;
    expect(fragment.nodes).toEqual([]);
    expect(circuitOrigin(fragment)).toEqual({ x: 150, y: 170 });
    const prepared = prepareCircuitPaste(target, fragment, testLibrary);
    const placement = pasteCircuit(doc, target.id, prepared, { x: 70, y: -30 });
    const page = placement.document.pages[1]!;
    const net = page.nets[0]!;
    expect(net).toMatchObject({ name: "OUT", color: "#119955", junctions: [{ point: { x: 170, y: 140 } }] });
    expect(net.wires).toHaveLength(3);
    expect(net.wires.flatMap((wire) => wire.points)).toContainEqual({ x: 270, y: 140 });
    for (const wire of net.wires) {
      expect([wire.start, wire.end]).toEqual(expect.arrayContaining([
        { kind: "open" }, { kind: "junction", junctionId: net.junctions[0]!.id },
      ]));
    }
    const label = page.annotations[0]!;
    expect(label).toMatchObject({ netId: net.id, text: "OUT", x: 210, y: 165 });
    expect(net.wires.map((wire) => wire.id)).toContain(label.wireId);
    expect(placement.selection.map(({ id }) => id)).toEqual(page.zOrder);
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(parseProjectText(serializeProject(placement.document))).toEqual(placement.document);
    expect(placement.document.pages[0]).toBe(source);
    expect(serializeProject(doc)).toBe(before);
    const history = commitHistory(createHistory(doc), placement.document);
    expect(undoHistory(history).present).toBe(doc);
    expect(redoHistory(undoHistory(history)).present).toBe(placement.document);
  });

  it("infers internal wiring and preserves a deliberately selected boundary branch", () => {
    const source = branch().pages[0]!;
    const devices = selectNodes("a", "b");
    const implicit = copyCircuit(source, devices, testLibrary)!;
    expect(implicit.nets[0]!.wires).toHaveLength(1);
    expect(implicit.nets[0]!.junctions).toEqual([]);
    expect(implicit.annotations[0]!.wireId).toBe(implicit.nets[0]!.wires[0]!.id);
    const explicit = copyCircuit(source, [...devices, { kind: "wire", id: "branch" }], testLibrary)!;
    const prepared = prepareCircuitPaste(source, explicit, testLibrary);
    const net = prepared.nets[0]!;
    expect(net.wires).toHaveLength(3);
    expect(net.junctions).toHaveLength(1);
    const ends = net.wires.flatMap((wire) => [wire.start, wire.end]);
    expect(ends.filter((end) => end.kind === "open")).toHaveLength(1);
    expect(ends.flatMap((end) => end.kind === "pin" ? [end.deviceId] : []).sort())
      .toEqual(prepared.nodes.map((node) => node.id).sort());
    expect(findNetGraphViolations(prepared)).toEqual([]);
  });

  it("retains one explicitly picked segment and detaches unselected hosts", () => {
    const source = branch().pages[0]!;
    const segment = copyCircuit(source, [{ kind: "wire", id: "lower" }], testLibrary)!;
    expect(segment.nets[0]).toMatchObject({
      junctions: [], wires: [{ start: { kind: "open" }, end: { kind: "open" } }],
    });
    expect(segment.annotations[0]!.wireId).toBe(segment.nets[0]!.wires[0]!.id);
    expect(segment.nodes).toEqual([]);
    const labelOnly = copyCircuit(source, [{ kind: "annotation", id: "out" }], testLibrary)!;
    expect(labelOnly.annotations[0]).not.toHaveProperty("netId");
    expect(labelOnly.annotations[0]).not.toHaveProperty("wireId");
    expect(copyCircuit(source, [], testLibrary)).toBeNull();
    expect(copyCircuit(source, [{ kind: "wire", id: "missing" }], testLibrary)).toBeNull();
  });

  it("reserves free references and signal names before allocating conflicting ones on repeated paste", () => {
    const doc = branch();
    const source = doc.pages[0]!;
    const target = createEmptyPage("Partial");
    doc.pages.push(target);
    target.nodes.push(nodePin(20, 20));
    addTestNet(target, "existing", "OUT");
    addTestWire(target, "existing", "occupied", [{ x: 0, y: 0 }, { x: 80, y: 0 }]);
    source.annotations[0]!.richText = [{ text: "OUT", bold: true, italic: false, script: "normal" }];
    source.annotations.push({ id: "reserve", kind: "net", text: "OUT_2", x: 100, y: 80, size: 16,
      pinAnchor: { deviceId: "a", pinId: "1" } });
    const fragment = copyCircuit(source, selectNodes("a", "b"), testLibrary)!;
    const first = prepareCircuitPaste(target, fragment, testLibrary);
    expect(first.nodes.map(({ reference }) => reference)).toEqual(["R3", "R2"]);
    expect(first.annotations.map(({ text }) => text)).toEqual(["OUT_3", "OUT_2"]);
    expect(first.annotations[0]!.richText).toMatchObject([{ text: "OUT_3", bold: true }]);
    expect(first.nets[0]!.name).toBe("OUT_3");
    const secondPage = pasteCircuit(doc, target.id, first, { x: 0, y: 0 }).document.pages[1]!;
    const next = prepareCircuitPaste(secondPage, fragment, testLibrary);
    expect(next.nodes.map(({ reference }) => reference)).toEqual(["R4", "R5"]);
    expect(next.nets[0]!.name).toBe("OUT_4");
    expect(next.nodes[0]!.id).not.toEqual(first.nodes[0]!.id);
    expect(fragment.annotations[0]!.richText![0]!.text).toBe("OUT");
  });

  it("keeps pin-anchored SPICE labels together and ground at node 0", () => {
    const { page } = importSpice("R1 IN OUT 2k\nC1 OUT 0 10u\n.end", { library: testLibrary });
    const doc = { ...fixtureDocument(), pages: [page] };
    const fragment = copyCircuit(page, selectNodes(...page.nodes.map((node) => node.id)), testLibrary)!;
    const prepared = prepareCircuitPaste(page, fragment, testLibrary);
    const placed = pasteCircuit(doc, page.id, prepared, { x: 400, y: 0 }).document.pages[0]!;
    expect(exportSpice(placed, testLibrary).text).toContain(
      "R1 IN OUT 2k\nC1 OUT 0 10u\nR2 IN_2 OUT_2 2k\nC2 OUT_2 0 10u",
    );
    expect(placed.annotations[4]?.pinAnchor?.deviceId).toBe(placed.nodes[2]!.id);
    const free = copyCircuit(page, [{ kind: "annotation", id: page.annotations[0]!.id }], testLibrary)!;
    expect(free.annotations[0]!).not.toHaveProperty("pinAnchor");
  });

  it("joins structural ground without leaving stale label or layer references", () => {
    const doc = fixtureDocument();
    const source = doc.pages[0]!;
    addTestNet(source, "ground", "0");
    addTestWire(source, "ground", "return", [{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    source.annotations.push({ kind: "net", id: "ground-label", text: "0", netId: "ground",
      wireId: "return", x: 25, y: 20, size: 16 });
    const fragment = copyCircuit(source, selectNet(source, "return"), testLibrary)!;
    const prepared = prepareCircuitPaste(source, fragment, testLibrary);
    const result = pasteCircuit(doc, source.id, prepared, { x: 20, y: 90 });
    const placed = result.document.pages[0]!;
    expect(placed.nets).toHaveLength(1);
    expect(placed.nets[0]!.wires).toHaveLength(2);
    expect(placed.annotations[1]).toMatchObject({
      netId: "ground", wireId: prepared.nets[0]!.wires[0]!.id, text: "0",
    });
    expect(result.selection.map(({ id }) => id)).toEqual(prepared.zOrder);
    expect(parseProjectText(serializeProject(result.document))).toEqual(result.document);
  });

  it("copies a wire as displayed after pin alignment, including tails beyond selected pins", () => {
    const page = createEmptyPage();
    page.nodes.push({ ...nodePin(100, 100), id: "a" }, { ...nodePin(160, 160), id: "b", reference: "R2" });
    const wire = addTestWire(page, "trunk", "line", [{ x: 70, y: 120 }, { x: 240, y: 120 }],
      { kind: "pin", deviceId: "a", pinId: "2" });
    const ids: SelectionRef[] = [{ kind: "wire", id: "line" }];
    const standalone = copyCircuit(page, ids, testLibrary)!;
    expect(standalone.nets[0]!.wires[0]!.points).toEqual(resolveWirePoints(page, testLibrary, wire));
    expect(standalone.nets[0]!.wires[0]!.points[0]).toEqual({ x: 100, y: 120 });
    const withPins = copyCircuit(page, [...selectNodes("a", "b"), ...ids], testLibrary)!;
    expect(withPins.nets[0]!.wires).toHaveLength(1);
    expect(withPins.nets[0]!.wires[0]!.points).toEqual(standalone.nets[0]!.wires[0]!.points);
  });

  it("snapshots nested text and translates the group once while preserving relative paint order", () => {
    const doc = fixtureDocument();
    const page = doc.pages[0]!;
    const target = createEmptyPage("Destination");
    doc.pages.push(target);
    target.nodes.push(nodePin(-100, -100));
    page.nodes.push({ ...nodePin(20, 30), id: "a", reference: "R8", labelLayout: {
      reference: { hidden: false, offset: { x: 12, y: 10 }, position: { x: 32, y: 40 } },
    } });
    page.shapes.push({ id: "box", kind: "note", x: 10, y: 20, width: 60, height: 40, rotation: 90,
      fill: "#ffffff", stroke: "#333333", text: "Group", textOffset: { x: 7, y: 3 } });
    page.annotations.push({ id: "text", kind: "text", x: 21, y: 33, text: "Note", size: 16,
      richText: [{ text: "Note", bold: false, italic: true, script: "normal" }] });
    page.zOrder = ["box", "text", "a"];
    const fragment = copyCircuit(page, [
      { kind: "node", id: "a" }, { kind: "shape", id: "box" }, { kind: "annotation", id: "text" },
    ], testLibrary)!;
    page.annotations[0]!.richText![0]!.text = "edited";
    page.nodes[0]!.labelLayout!.reference!.position!.x = 300;
    const prepared = prepareCircuitPaste(target, fragment, testLibrary);
    const result = pasteCircuit(doc, target.id, prepared, { x: 101, y: -22 });
    const placed = result.document.pages[1]!;
    expect(placed.zOrder).toEqual([target.nodes[0]!.id, ...prepared.zOrder!]);
    expect(result.selection.map(({ kind }) => kind)).toEqual(["shape", "annotation", "node"]);
    expect(placed.annotations[0]).toMatchObject({ x: 122, y: 11, richText: [{ text: "Note", italic: true }] });
    expect(placed.shapes[0]).toMatchObject({ x: 111, y: -2, rotation: 90, textOffset: { x: 7, y: 3 } });
    expect(placed.nodes[1]).toMatchObject({ reference: "R8", x: 121, y: 8,
      labelLayout: { reference: { position: { x: 133, y: 18 } } } });
    expect(prepared.annotations[0]!.x).toBe(21);
    expect(fragment.nodes[0]!.labelLayout!.reference!.position).toEqual({ x: 32, y: 40 });
  });

  it("detects unintended electrical contact in either direction but permits bare wire crossings", () => {
    const device = createEmptyPage();
    device.nodes.push(nodePin(100, 100));
    const line = createEmptyPage();
    addTestWire(line, "n", "w", [{ x: 10, y: 30 }, { x: 200, y: 30 }]);
    expect(pasteCircuitConflict(device, line, { x: 0, y: 50 }, testLibrary)).toBe(true);
    const check = createPasteConflictCheck(line, device, testLibrary);
    expect(check({ x: 0, y: -50 })).toBe(true);
    expect(check({ x: 0, y: -40 })).toBe(false);
    const crossing = createEmptyPage();
    addTestWire(crossing, "m", "v", [{ x: 100, y: 0 }, { x: 100, y: 100 }]);
    expect(pasteCircuitConflict(line, crossing, { x: 0, y: 0 }, testLibrary)).toBe(false);
    const labels = createEmptyPage();
    labels.annotations.push({ kind: "net", text: "SIG", id: "l", x: 100, y: 10, size: 16 });
    expect(pasteCircuitConflict(line, labels, { x: 0, y: 15 }, testLibrary)).toBe(true);
    expect(pasteCircuitConflict(labels, device, { x: 0, y: -70 }, testLibrary)).toBe(true);
    labels.annotations[0]!.wireId = "anchored";
    expect(pasteCircuitConflict(line, labels, { x: 0, y: 15 }, testLibrary)).toBe(false);
  });
});

describe("duplicate selection", () => {
  it("copies an entire connected T with its name, color, label and independent pin identities", () => {
    const doc = branch();
    const source = doc.pages[0]!;
    const before = serializeProject(doc);
    const result = duplicateSelection(doc, source.id, selectNodes("c", "a", "b"), testLibrary);
    const page = result.document.pages[0]!;
    const copied = page.nets[1]!;
    const nodes = page.nodes.slice(3);
    expect(nodes.map((n) => n.reference)).toEqual(["R4", "R5", "R6"]);
    expect(copied).toMatchObject({ name: "OUT_2", color: "#119955" });
    expect(copied.wires).toHaveLength(3);
    expect(copied.junctions).toHaveLength(1);
    const dx = nodes[0]!.x - source.nodes[0]!.x;
    expect(dx % 10).toBe(0);
    expect(copied.junctions[0]?.point).toEqual({ x: 100 + dx, y: 170 });
    for (const wire of copied.wires) {
      for (const end of [wire.start, wire.end]) {
        if (end.kind === "pin") expect(nodes.map((n) => n.id)).toContain(end.deviceId);
        else expect(end).toEqual({ kind: "junction", junctionId: copied.junctions[0]!.id });
      }
    }
    const label = page.annotations[1]!;
    expect(label).toMatchObject({ text: "OUT_2", netId: copied.id, x: 140 + dx, y: 195 });
    expect(copied.wires.map((wire) => wire.id)).toContain(label.wireId);
    const graph = buildConnectivity(page, testLibrary);
    expect(graph.networkIdByAnnotation.get(label.id)).not.toEqual(graph.networkIdByAnnotation.get("out"));
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(result.selection.map((item) => item.id).sort()).toEqual([
      ...nodes.map((node) => node.id), ...copied.wires.map((wire) => wire.id), label.id,
    ].sort());
    expect(serializeProject(doc)).toBe(before);
    expect(parseProjectText(serializeProject(result.document))).toEqual(result.document);
    const history = commitHistory(createHistory(doc), result.document);
    expect(undoHistory(history).present).toBe(doc);
    expect(redoHistory(undoHistory(history)).present).toBe(result.document);
  });

  it("cuts a boundary branch, collapses the degree-two join and retains a distant label", () => {
    const doc = branch();
    const source = doc.pages[0]!;
    const selection: SelectionRef[] = [
      ...selectNodes("a", "b"), { kind: "wire", id: "branch" }, { kind: "annotation", id: "out" },
    ];
    const { document } = duplicateSelection(doc, source.id, selection, testLibrary);
    const page = document.pages[0]!;
    const copied = page.nets[1]!;
    expect(copied.wires).toHaveLength(1);
    expect(copied.junctions).toEqual([]);
    expect(page.annotations[1]).toMatchObject({ netId: copied.id, wireId: copied.wires[0]!.id });
    expect(findNetGraphViolations(page)).toEqual([]);
    const ids = page.nodes.slice(3).map((node) => node.id);
    const moved = moveNodes(document, page.id, ids, { x: 50, y: 20 }, testLibrary).pages[0]!;
    expect(moved.nets[0]).toEqual(source.nets[0]);
    expect(moved.nets[1]!.wires[0]!.points).toEqual(
      copied.wires[0]!.points.map(({ x, y }) => ({ x: x + 50, y: y + 20 })),
    );
    expect(moved.annotations[1]).toMatchObject({
      x: page.annotations[1]!.x + 50, y: page.annotations[1]!.y + 20,
    });
  });

  it("does not connect copied pins to outside wires or reuse a reserved name", () => {
    const doc = branch();
    const source = doc.pages[0]!;
    addTestNet(source, "keep", "OUT_2");
    addTestWire(source, "keep", "obstacle", [{ x: 220, y: 40 }, { x: 220, y: 300 }]);
    const { document } = duplicateSelection(doc, source.id, selectNodes("a", "b"), testLibrary);
    const page = document.pages[0]!;
    expect(page.nets[2]!.name).toBe("OUT_3");
    const graph = buildConnectivity(page, testLibrary);
    const attached = graph.networkIdByWire.get(page.nets[2]!.wires[0]!.id);
    expect(attached).not.toEqual(graph.networkIdByWire.get("obstacle"));
    expect(attached).not.toEqual(graph.networkIdByWire.get("lower"));
    expect(allWires(page)).toHaveLength(5);
  });

  it("keeps the tutorial's two devices connected without explicitly selecting their wire", () => {
    const doc = fixtureDocument();
    const source = doc.pages[0]!;
    source.nodes.push({ ...nodePin(100, 100), id: "a" }, { ...nodePin(100, 180), id: "b", reference: "R2" });
    addTestWire(source, "n", "w", [{ x: 100, y: 120 }, { x: 100, y: 160 }],
      { kind: "pin", deviceId: "a", pinId: "2" }, { kind: "pin", deviceId: "b", pinId: "1" });
    const { document } = duplicateSelection(doc, source.id, selectNodes("a", "b"), testLibrary);
    const page = document.pages[0]!;
    expect(page.nodes).toHaveLength(4);
    expect(allWires(page)).toHaveLength(2);
    expect(page.nets[1]!.name).toBeUndefined();
    const single = duplicateSelection(doc, source.id, selectNodes("a"), testLibrary);
    expect(allWires(single.document.pages[0]!)).toHaveLength(1);
    expect(duplicateSelection(doc, source.id, [{ kind: "wire", id: "w" }], testLibrary).document).toBe(doc);
  });

  it("keeps copied SPICE labels independent of the original and connected to each other", () => {
    const { page } = importSpice("R1 IN OUT 2k\nC1 OUT 0 10u\n.end", { library: testLibrary });
    const doc = { ...fixtureDocument(), pages: [page] };
    const { document } = duplicateSelection(doc, page.id, selectNodes(...page.nodes.map((n) => n.id)), testLibrary);
    const copy = document.pages[0]!;
    expect(exportSpice(copy, testLibrary).text).toContain(
      "R1 IN OUT 2k\nC1 OUT 0 10u\nR2 IN_2 OUT_2 2k\nC2 OUT_2 0_2 10u",
    );
    expect(copy.annotations[4]?.pinAnchor?.deviceId).toBe(copy.nodes[2]!.id);
    expect(copy.nodes[2]!.y).toBeGreaterThan(page.nodes[0]!.y);
  });

  it("keeps only the conductor between selected pins resting on a longer wire", () => {
    const doc = fixtureDocument();
    const page = doc.pages[0]!;
    page.nodes.push(
      { ...nodePin(100, 100), id: "a" },
      { ...nodePin(240, 100), id: "b", reference: "R2" },
      { ...nodePin(320, 100), id: "c", reference: "R3" },
    );
    addTestWire(page, "trunk", "line", [{ x: 320, y: 120 }, { x: 10, y: 120 }],
      { kind: "pin", deviceId: "c", pinId: "2" });
    const result = duplicateSelection(doc, page.id, selectNodes("a", "b"), testLibrary);
    const edited = result.document.pages[0]!;
    const wire = edited.nets[1]!.wires[0]!;
    expect(wire.points.map(({ x }) => x).sort()).toEqual([100, 240]);
    expect([wire.start, wire.end]).toEqual(expect.arrayContaining(
      edited.nodes.slice(3).map(({ id }) => ({ kind: "pin", deviceId: id, pinId: "2" })),
    ));
    const graph = buildConnectivity(edited, testLibrary);
    expect(graph.networkIdByWire.get(wire.id)).not.toEqual(graph.networkIdByWire.get("line"));
  });
});
