// @vitest-environment node
import { describe, expect, it } from "vitest";
import { EditorSession } from "../src/core/editorSession";
import { loadDeviceLibrary, parseDeviceLibrary } from "../src/core/library";
import { buildDeviceLibraryFile } from "../src/core/deviceLibraryRegistry";
import {
  allWires,
  createDocument,
  createEmptyPage,
  findWire,
  parseProjectText,
  serializeProject,
} from "../src/core/model";
import { redoHistory, undoHistory } from "../src/core/history";
import raw from "../src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json";

const file = parseDeviceLibrary(raw);
const builtIn = loadDeviceLibrary(file);
const userLibrary = buildDeviceLibraryFile({
  id: "drawic-user",
  title: "Custom",
  collection: "user",
  devices: [{ ...file.devices.find((d) => d.id === "resistor")!, id: "custom-r", title: "Custom R" }],
});
const library = [...builtIn.symbols, ...loadDeviceLibrary(userLibrary).symbols];
const pin = (deviceId: string, pinId: string) => ({ deviceId, pinId });
const circuit = [
  { type: "place", id: "source", symbolId: "ac-voltage-source", x: 0, y: 0, reference: "V2", showValue: true },
  { type: "place", id: "load", symbolId: "resistor", x: 0, y: 140, value: "33k" },
  { type: "connect", id: "w", start: pin("source", "-"), end: pin("load", "1") },
];

function setup() {
  const original = createDocument({ pageId: "main" });
  original.pages.push(createEmptyPage("Other", "other"));
  const session = new EditorSession(original);
  const run = (input: unknown, busy = false) =>
    session.request(input, "main", library, busy, {
      builtIn,
      userLibrary,
      selection: [{ kind: "node", id: "source" }],
    });
  const base = (requestId: string) => ({
    sessionId: session.sessionId,
    pageId: "main",
    requestId,
    expectedRevision: session.revision,
  });
  const edit = (operations: unknown[], requestId = "edit", dryRun = false) =>
    run({ ...base(requestId), tool: "edit_page", operations, dryRun });
  const undo = (targetRequestId: string) => ({ ...base("undo"), tool: "undo_edit", targetRequestId });
  const page = () => session.snapshot().present.pages[0]!;
  const roundTrip = () => parseProjectText(serializeProject(session.snapshot().present));
  return { session, run, base, edit, undo, page, roundTrip };
}

describe("Agent document edits", () => {
  it("previews pin deletion, preserves the visible wire tip, then undoes only this batch", () => {
    const { session, run, edit, undo, page } = setup();
    edit([...circuit, { type: "add_label", id: "tag", text: "AC_IN", pin: pin("source", "+"), x: 20, y: -20 }]);
    const original = session.snapshot();
    const remove = [{ type: "delete", id: "source" }];
    expect(edit(remove, "delete", true)).toMatchObject({
      dryRun: true,
      revision: 1,
      changes: {
        removed: 2,
        openEndsDelta: 1,
        items: expect.arrayContaining([
          expect.objectContaining({ kind: "wire", change: "modified", id: "w" }),
          expect.objectContaining({ kind: "annotation", change: "removed", id: "tag" }),
        ]),
      },
    });
    expect(session.snapshot()).toBe(original);
    expect(run({ tool: "read_page", reference: "v2", includeErc: true })).toMatchObject({
      activePageId: "main",
      selection: [{ kind: "node", id: "source" }],
      nodes: [{ reference: "V2", value: "AC 1" }],
    });
    expect(edit(remove, "delete")).toMatchObject({ committedRevision: 2 });
    expect(page().annotations).toHaveLength(0);
    const wire = findWire(page(), "w")!.wire;
    expect([wire.start, wire.end]).toContainEqual({ kind: "open" });
    expect(wire.points).toContainEqual({ x: 0, y: 20 });
    expect(() => run(undo("edit"))).toThrow("undo_not_available");
    const revert = undo("delete");
    expect(() => run(revert, true)).toThrow("busy");
    expect(run(revert)).toMatchObject({ undone: "delete", revision: 3, changes: { added: 2, openEndsDelta: -1 } });
    expect(run(revert)).toMatchObject({ replayed: true, committedRevision: 3 });
    expect(session.snapshot().present).toBe(original.present);
    session.update(redoHistory);
    expect(page().nodes.map((n) => n.id)).toEqual(["load"]);
  });

  it("never undoes an intervening local change or a replaced library", () => {
    const { session, run, edit, undo } = setup();
    edit(circuit);
    const stale = undo("edit");
    session.update(undoHistory);
    session.update(redoHistory);
    expect(() => run(stale)).toThrow("revision_conflict");
    expect(() => run(undo("edit"))).toThrow("undo_not_available");
    edit([{ type: "transform", id: "load", x: 80 }], "move");
    session.invalidateDeviceContext();
    expect(() => run(undo("move"))).toThrow("undo_not_available");
  });

  it("edits device properties, moves a label, replaces only pin-compatible devices and embeds custom records", () => {
    const { edit, page, roundTrip, run, session } = setup();
    edit(circuit);
    const before = session.snapshot();
    expect(() =>
      edit(
        [
          { type: "set_device", id: "load", value: "10k" },
          { type: "set_device", id: "source", symbolId: "resistor" },
        ],
        "fail",
      ),
    ).toThrow(/operation 2.*incompatible_pin_keys/);
    expect(() => edit([{ type: "set_device", id: "load", reference: "v2" }], "fail")).toThrow("duplicate_reference");
    expect(session.snapshot()).toBe(before);
    edit(
      [
        {
          type: "set_device",
          id: "source",
          symbolId: "voltage-source",
          reference: "V3",
          value: "5",
          showReference: false,
        },
        { type: "set_device", id: "load", symbolId: "custom-r", showValue: true, value: "1k" },
        { type: "move_label", id: "load", label: "value", x: 45, y: 160 },
      ],
      "replace",
    );
    expect(page().nodes[0]).toMatchObject({
      reference: "V3",
      value: "5",
      labelLayout: { reference: { hidden: true } },
    });
    expect(roundTrip().embeddedLibrary?.devices.map((d) => d.id)).toEqual(["custom-r"]);
    expect(run({ tool: "read_page", objectId: "load" })).toMatchObject({
      nodes: [
        { value: "1k", symbolId: "custom-r", labels: { value: { x: 45, y: 160, visible: true, placement: "manual" } } },
      ],
    });
    expect(allWires(page())).toHaveLength(1);
    expect(session.snapshot().past).toHaveLength(2);
  });

  it("distinguishes physical and electrical nets and guards accidental name merges", () => {
    const { edit, page, roundTrip } = setup();
    edit([
      ...circuit,
      { type: "add_label", id: "tag", wireId: "w", text: "VIN", x: 30, y: 50 },
      {
        type: "draw_wire",
        id: "other-line",
        points: [
          { x: 200, y: 0 },
          { x: 200, y: 80 },
        ],
      },
      {
        type: "draw_wire",
        id: "unrelated",
        points: [
          { x: 300, y: 0 },
          { x: 300, y: 80 },
        ],
      },
    ]);
    expect(() => edit([{ type: "set_net", id: "other-line", name: "VIN" }], "reject")).toThrow("net_name_in_use");
    edit(
      [
        { type: "set_net", id: "w", name: "IN", color: "#006680" },
        { type: "set_net", id: "other-line", name: "IN", allowMerge: true },
      ],
      "join",
    );
    expect(roundTrip().pages[0]!.annotations[0]).toMatchObject({ text: "IN" });
    const net = findWire(page(), "w")!.net;
    expect(net.color).toBe("#006680");
    expect(net.wires.map((wire) => wire.id).sort()).toEqual(["other-line", "w"]);
    expect(edit([{ type: "delete", id: net.id, kind: "net" }], "delete-net", true)).toMatchObject({
      changes: { items: expect.arrayContaining([expect.objectContaining({ id: "other-line", change: "removed" })]) },
    });
    edit([{ type: "delete", id: net.id, kind: "net" }], "delete-net");
    expect(page().nodes).toHaveLength(2);
    expect(page().annotations).toHaveLength(0);
    expect(allWires(page()).map((x) => x.wire.id)).toEqual(["unrelated"]);
    edit([{ type: "delete", id: "unrelated", kind: "wire" }], "delete-wire");
    expect(page().nets).toHaveLength(0);
  });

  it("renames all formatted labels on a wire without leaving stale runs in the saved drawing", () => {
    const { edit, page, roundTrip } = setup();
    edit([
      ...circuit,
      { type: "add_label", id: "a", wireId: "w", text: "OUT", x: 20, y: 40 },
      { type: "add_label", id: "b", wireId: "w", text: "OUT", x: 20, y: 100 },
    ]);
    for (const label of page().annotations) {
      label.richText = [{ text: "OUT", bold: true, italic: false, script: "normal" }];
    }
    edit([{ type: "set_net", id: "w", name: "OUT1" }], "set");
    expect(roundTrip().pages[0]!.annotations.map((a) => a.richText?.[0]?.text)).toEqual(["OUT1", "OUT1"]);
    edit([{ type: "edit_annotation", id: "a", text: "Y" }], "edit-label");
    expect(roundTrip().pages[0]!.annotations.map((a) => a.richText?.[0])).toEqual([
      expect.objectContaining({ text: "Y", bold: true }),
      expect.objectContaining({ text: "Y", bold: true }),
    ]);
  });

  it("creates, edits and removes text and shapes with fully validated IDs and styles", () => {
    const { edit, roundTrip, page } = setup();
    const items = [
      { type: "add_text", id: "title", text: "Input", x: 22, y: 41, size: 19, bold: true },
      { type: "add_shape", id: "box", x: 0, y: 0, width: 100, height: 90, kind: "note", text: "A", stroke: "#0e7686" },
    ];
    expect(() => edit([...items, { ...items[1], id: "other" }])).toThrow("duplicate_id");
    expect(() => edit([...items, { type: "delete", kind: "shape", id: "missing" }])).toThrow("unknown_shape");
    expect(() => edit([{ ...items[0], onload: "bad" }])).toThrow();
    expect(page().shapes).toHaveLength(0);
    edit(items);
    edit(
      [
        { type: "edit_annotation", id: "title", text: "Output", x: 60, italic: true, align: "middle", rotation: 90 },
        {
          type: "edit_shape",
          id: "box",
          width: 150,
          fill: "#aabbcc",
          text: "B",
          rotation: 270,
          textSize: 16,
          strokeWidth: 0.5,
          dash: "dashed",
        },
      ],
      "style",
    );
    expect(roundTrip().pages[0]).toMatchObject({
      annotations: [{ text: "Output", x: 60, bold: true, italic: true, size: 19, align: "middle", rotation: 90 }],
      shapes: [
        {
          width: 150,
          text: "B",
          fill: "#aabbcc",
          stroke: "#0e7686",
          rotation: 270,
          textSize: 16,
          strokeWidth: 0.5,
          dash: "dashed",
        },
      ],
    });
    edit(
      [
        { type: "delete", kind: "annotation", id: "title" },
        { type: "delete", kind: "shape", id: "box" },
      ],
      "clear",
    );
    expect(page()).toMatchObject({ annotations: [], shapes: [] });
  });

  it("counts an entire large preview and bounds the reply without committing", () => {
    const { session, edit, run } = setup();
    const add = (index: number) => ({ type: "add_text", id: "text-" + index, text: "Text", x: 20, y: 20 + index });
    edit(Array.from({ length: 32 }, (_, i) => add(i)));
    edit(
      Array.from({ length: 20 }, (_, i) => add(i + 32)),
      "more",
    );
    const preview = edit([{ type: "duplicate_page", id: "copy" }], "preview", true);
    expect(preview).toMatchObject({ dryRun: true, changes: { added: 53, truncated: true } });
    if (!("changes" in preview)) throw new Error("expected edit result");
    expect(preview.changes.items).toHaveLength(50);
    expect(Buffer.byteLength(JSON.stringify(preview))).toBeLessThan(240000);
    expect(run({ tool: "read_page" })).toMatchObject({ pageCount: 2, annotationCount: 52 });
    expect(session.revision).toBe(2);
  });

  it("copies to a newly created page in one batch and leaves unrelated pages read-only", () => {
    const { session, run, base, edit, undo, roundTrip } = setup();
    edit(circuit);
    const copy = [
      { type: "add_page", id: "new", name: "Draft" },
      { type: "copy_circuit", id: "fragment", sourcePageId: "main", nodeIds: ["source", "load"], x: 300, y: 100 },
      { type: "rename_page", id: "new", name: "Output" },
    ];
    expect(edit(copy, "preview", true)).toMatchObject({ revision: 1, changes: { added: 5 } });
    expect(() => run({ ...base("no"), tool: "edit_page", pageId: "other", operations: copy })).toThrow("inactive_page");
    expect(() => edit([...copy, { type: "delete", id: "load" }], "bad")).toThrow("unknown_node");
    expect(session.snapshot().present.pages).toHaveLength(2);
    edit(copy, "copy");
    expect(run({ tool: "read_page", pageId: "new" })).toMatchObject({
      activePageId: "main",
      pageName: "Output",
      selection: [],
      nodeCount: 2,
      wireCount: 1,
    });
    expect(roundTrip().pages[1]?.nodes).toHaveLength(0);
    run(undo("copy"));
    expect(session.snapshot().present.pages).toHaveLength(2);
  });

  it("reports changed paths and ERC deltas without mutating history or consuming the request id", () => {
    const { edit, session, run, base, page } = setup();
    edit(circuit);
    const current = session.snapshot();
    const ops = [
      { type: "move_group", id: "source", nodeIds: ["load"], dx: 100, dy: 0 },
      {
        type: "edit_wire",
        id: "w",
        start: pin("source", "-"),
        end: pin("load", "1"),
        points: [
          { x: 100, y: 20 },
          { x: 150, y: 20 },
          { x: 150, y: 120 },
          { x: 100, y: 120 },
        ],
      },
    ];
    expect(edit(ops, "routing", true)).toMatchObject({
      changes: {
        items: expect.arrayContaining([
          expect.objectContaining({ id: "w", details: expect.objectContaining({ pointCount: 4 }) }),
        ]),
      },
    });
    expect(session.snapshot()).toBe(current);
    edit(ops, "routing");
    expect(findWire(page(), "w")?.wire.points).toHaveLength(4);
    const preview = {
      ...base("remove"),
      tool: "edit_page",
      dryRun: true,
      operations: [{ type: "delete", kind: "wire", id: "w" }],
    };
    expect(run(preview)).toMatchObject({ changes: { erc: { introduced: 2 } } });
    expect(run({ ...preview, dryRun: false })).toMatchObject({ committedRevision: 3 });
    expect(() => run(preview)).toThrow("request_id_reused");
  });
});
