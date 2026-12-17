// @vitest-environment node
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { applyLayout, layoutOperations, type LayoutOperation } from "../src/core/agentLayout";
import { EditorSession } from "../src/core/editorSession";
import { allWires, createEmptyPage, parseProjectText, serializeProject, type DrawicDocument } from "../src/core/model";
import { findNetGraphViolations } from "../src/core/netGraph";
import { addTestJunction, addTestNet, addTestWire, fixtureDocument, nodePin, testLibrary } from "./fixtures";

const operation = z.discriminatedUnion("type", [...layoutOperations]);

function apply(document: DrawicDocument, op: LayoutOperation, pageId = "page_main") {
  return applyLayout(document, pageId, operation.parse(op), testLibrary);
}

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
  addTestWire(
    page,
    "signal",
    "upper",
    [{ x: 100, y: 120 }, joint.point],
    { kind: "pin", deviceId: "a", pinId: "2" },
    tap,
  );
  addTestWire(page, "signal", "lower", [joint.point, { x: 100, y: 220 }], tap, {
    kind: "pin",
    deviceId: "b",
    pinId: "1",
  });
  addTestWire(page, "signal", "branch", [joint.point, { x: 200, y: 170 }, { x: 200, y: 120 }], tap, {
    kind: "pin",
    deviceId: "c",
    pinId: "2",
  });
  page.annotations.push({
    id: "out",
    kind: "net",
    netId: "signal",
    wireId: "lower",
    text: "OUT",
    x: 100,
    y: 180,
    size: 14,
  });
  doc.pages.push(createEmptyPage("Detail", "detail"));
  return doc;
}

describe("agent layout", () => {
  it("moves a complete selection as one unit, keeping its internal bends, junction and label", () => {
    const doc = branch();
    const original = serializeProject(doc);
    const next = apply(doc, { type: "move_group", id: "a", nodeIds: ["a", "b", "c"], dx: 30, dy: -20 });
    const page = next.pages[0]!;
    expect(page.nodes.map((node) => [node.x, node.y])).toEqual([
      [130, 80],
      [130, 220],
      [230, 80],
    ]);
    expect(page.nets[0]!.junctions[0]!.point).toEqual({ x: 130, y: 150 });
    expect(page.nets[0]!.wires[2]!.points).toEqual([
      { x: 130, y: 150 },
      { x: 230, y: 150 },
      { x: 230, y: 100 },
    ]);
    expect(page.annotations[0]).toMatchObject({ x: 130, y: 160, wireId: "lower" });
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(next.pages[1]).toBe(doc.pages[1]);
    expect(serializeProject(doc)).toBe(original);
  });

  it.each([
    ["left", 90, 240],
    ["right", 110, 240],
    ["center_x", 100, 240],
    ["top", 250, 110],
    ["bottom", 250, 90],
    ["center_y", 250, 100],
  ] as const)("aligns %s against the first device's rotated frame", (mode, x, y) => {
    const doc = fixtureDocument();
    const first = { ...nodePin(100, 100, "resistor", 90), id: "a" };
    doc.pages[0]!.nodes.push(first, { ...nodePin(250, 240), id: "b" });
    const result = apply(doc, { type: "align", id: "a", nodeIds: ["b"], mode });
    expect(result.pages[0]!.nodes[0]).toEqual(first);
    expect(result.pages[0]!.nodes[1]).toMatchObject({ x, y });
  });

  it("distributes centers in position order on the grid and fixes the outer two centers", () => {
    const doc = fixtureDocument();
    doc.pages[0]!.nodes.push(
      { ...nodePin(0, 0), id: "a" },
      { ...nodePin(30, 120), id: "b" },
      { ...nodePin(100, 200), id: "c" },
      { ...nodePin(300, 280), id: "d" },
    );
    const base = { type: "align", id: "c", nodeIds: ["b", "a", "d"] } as const;
    const moved = apply(doc, { ...base, nodeIds: [...base.nodeIds], mode: "distribute_x" });
    const next = apply(moved, { ...base, nodeIds: [...base.nodeIds], mode: "distribute_y" });
    expect(next.pages[0]!.nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 0],
      [100, 90],
      [200, 190],
      [300, 280],
    ]);
  });

  it("rejects invalid selections, unknown symbols, excess coordinates and unsupported fields", () => {
    const doc = branch();
    const move = { type: "move_group", id: "a", dx: 100, dy: -20 } as const;
    expect(() => apply(doc, { ...move, nodeIds: ["missing"] })).toThrow("unknown_node");
    expect(() => applyLayout(doc, "page_main", move, [])).toThrow("unknown_symbol");
    expect(() => apply(doc, { ...move, dx: 100000 })).toThrow("coordinate_out_of_range");
    expect(() => apply(doc, { type: "align", id: "a", nodeIds: ["b"], mode: "distribute_x" })).toThrow(
      "insufficient_nodes",
    );
    expect(operation.safeParse({ ...move, dx: 15 }).success).toBe(false);
    expect(operation.safeParse({ ...move, pageId: "detail" }).success).toBe(false);
    expect(operation.safeParse({ type: "rename_page", id: "page_main", name: "  " }).success).toBe(false);
    expect(operation.safeParse({ type: "delete_page", id: "detail" }).success).toBe(false);
  });
});

describe("agent circuit copy and pages", () => {
  const copy = { type: "copy_circuit", sourcePageId: "page_main", x: 500, y: 500 } as const;

  it("copies only the explicit nodes and internal wire to a new page without treating the receipt as a node", () => {
    const doc = branch();
    const next = apply(doc, { ...copy, id: "c", nodeIds: ["a", "b"] }, "detail");
    const page = next.pages[1]!;
    expect(page.nodes.map((n) => [n.reference, n.x, n.y])).toEqual([
      ["R1", 500, 430],
      ["R2", 500, 570],
    ]);
    expect(page.nets[0]!.wires).toHaveLength(1);
    expect(page.nets[0]!.junctions).toHaveLength(0);
    expect(page.annotations[0]!.wireId).toBe(page.nets[0]!.wires[0]!.id);
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(parseProjectText(serializeProject(next))).toEqual(next);
    expect(next.pages[0]).toBe(doc.pages[0]);
  });

  it("copies a wire alone or expands a physical net, remapping contacts, label and color", () => {
    const doc = branch();
    const wire = apply(doc, { ...copy, id: "one", wireIds: ["lower"] }, "detail").pages[1]!;
    expect(allWires(wire)).toHaveLength(1);
    expect(wire.nets[0]!.wires[0]).toMatchObject({ start: { kind: "open" }, end: { kind: "open" } });
    const whole = apply(doc, { ...copy, id: "whole", netIds: ["signal"] }, "detail").pages[1]!;
    expect(whole.nodes).toHaveLength(0);
    expect(whole.nets[0]).toMatchObject({ color: "#119955", name: "OUT", junctions: [{ point: { x: 450, y: 500 } }] });
    expect(whole.nets[0]!.wires).toHaveLength(3);
    expect(whole.annotations[0]!.netId).toBe(whole.nets[0]!.id);
    expect(findNetGraphViolations(whole)).toEqual([]);
  });

  it("accepts a single source object ID without lists and gives same-page copies free references", () => {
    const doc = branch();
    const next = apply(doc, { type: "copy_circuit", id: "a", x: 500, y: 500 });
    expect(next.pages[0]!.nodes.at(-1)).toMatchObject({ x: 500, y: 500, reference: "R4" });
    const whole = apply(doc, { ...copy, id: "signal" }, "detail");
    expect(allWires(whole.pages[1]!)).toHaveLength(3);
    expect(() => apply(doc, { ...copy, id: "a", nodeIds: [] })).toThrow("empty_selection");
    expect(() => apply(doc, { ...copy, id: "a", wireIds: ["lower", "missing"] })).toThrow("unknown_wire");
    expect(() => apply(doc, { ...copy, id: "absent" })).toThrow("unknown_object");
    expect(() => apply(doc, { ...copy, id: "a", sourcePageId: "absent" })).toThrow("unknown_page");
  });

  it("preserves notes, text, and their relative offsets during placement", () => {
    const doc = branch();
    doc.pages[0]!.annotations.push({ kind: "text", id: "text", x: 0, y: 0, text: "Gain", size: 14 });
    doc.pages[0]!.shapes.push({
      kind: "note",
      id: "note",
      x: 0,
      y: 20,
      width: 100,
      height: 40,
      rotation: 0,
      fill: "#ffffff",
      stroke: "#000000",
    });
    const page = apply(doc, { ...copy, id: "memo", annotationIds: ["text"], shapeIds: ["note"] }, "detail").pages[1]!;
    expect(page.annotations[0]).toMatchObject({ x: 450, y: 470, text: "Gain" });
    expect(page.shapes[0]).toMatchObject({ x: 450, y: 490, kind: "note" });
    expect(page.nodes).toHaveLength(0);
  });

  it("rejects same-page center overlap and electrical contact after translation across pages", () => {
    const doc = branch();
    expect(() => apply(doc, { ...copy, id: "a", x: 100, y: 100 })).toThrow("paste_conflict");
    addTestWire(doc.pages[1]!, "existing", "occupied", [
      { x: 450, y: 520 },
      { x: 550, y: 520 },
    ]);
    expect(() => apply(doc, { ...copy, id: "a" }, "detail")).toThrow("paste_conflict");
    expect(doc.pages[1]!.nodes).toHaveLength(0);
  });

  it("does not silently omit missing symbols or bypass page limits when pasting", () => {
    const doc = branch();
    expect(() => applyLayout(doc, "detail", { ...copy, id: "a" }, [])).toThrow("unknown_symbol");
    const page = doc.pages[1]!;
    for (let i = 0; i < 2000; i++) {
      page.annotations.push({ kind: "text", id: "item-" + i, x: i, y: 0, text: "Note", size: 14 });
    }
    expect(() => apply(doc, { ...copy, id: "a" }, "detail")).toThrow("page_limit");
    expect(page.nodes).toHaveLength(0);
  });

  it("previews a cross-page transfer, rolls back a failed batch, then commits and undoes the complete page", () => {
    const original = branch();
    const session = new EditorSession(original);
    const pageId = original.pages[0]!.id;
    const send = (request: object) =>
      session.request(
        {
          tool: "edit_page",
          sessionId: session.sessionId,
          pageId,
          expectedRevision: session.revision,
          requestId: "transfer",
          ...request,
        },
        pageId,
        testLibrary,
        false,
      );
    const operations = [
      { type: "add_page", id: "detail-2", name: "Second detail" },
      { ...copy, id: "copied", nodeIds: ["a", "b"] },
      { type: "rename_page", id: "detail-2", name: "Pair" },
    ];
    expect(send({ operations, dryRun: true })).toMatchObject({ dryRun: true, revision: 0 });
    expect(() => send({ operations: [...operations, { type: "rename_page", id: "detail", name: "Other" }] })).toThrow(
      "inactive_page",
    );
    expect(session.snapshot().present).toBe(original);
    expect(send({ operations })).toMatchObject({ committedRevision: 1 });
    expect(session.snapshot().past).toHaveLength(1);
    expect(session.snapshot().present.pages.at(-1)!.name).toBe("Pair");
    expect(session.request({ tool: "read_page", pageId: "detail-2" }, pageId, testLibrary, false)).toMatchObject({
      activePageId: pageId,
      nodeCount: 2,
      wireCount: 1,
    });
    send({ tool: "undo_edit", requestId: "undo-transfer", targetRequestId: "transfer" });
    expect(session.snapshot().present).toBe(original);
  });

  it("creates and renames a batch target, duplicates a chosen source and rejects unrelated rename", () => {
    const doc = branch();
    const added = apply(doc, { type: "add_page", id: "new", name: " Detail 2 " });
    expect(added.pages.at(-1)).toEqual(createEmptyPage("Detail 2", "new"));
    const renamed = apply(added, { type: "rename_page", id: "new", name: "Result" }, "new");
    expect(renamed.pages.at(-1)!.name).toBe("Result");
    const duplicate = apply(renamed, { type: "duplicate_page", id: "clone", sourcePageId: "page_main" }, "new");
    const page = duplicate.pages.at(-1)!;
    expect(page).toMatchObject({ name: "Main copy", id: "clone" });
    expect(page.nodes[0]!.id).not.toBe("a");
    expect(page.nets[0]!.name).toBe("OUT");
    expect(findNetGraphViolations(page)).toEqual([]);
    expect(parseProjectText(serializeProject(duplicate))).toEqual(duplicate);
    expect(() => apply(doc, { type: "rename_page", id: "detail", name: "No" })).toThrow("inactive_page");
    expect(() => apply(doc, { type: "duplicate_page", id: "detail" })).toThrow("duplicate_id");
  });
});
