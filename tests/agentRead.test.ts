// @vitest-environment node
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readFields, readPage } from "../src/core/agentRead";
import { EditorSession } from "../src/core/editorSession";
import { createEmptyPage, parseProjectText, type SelectionRef } from "../src/core/model";
import {
  addTestJunction,
  addTestNet,
  addTestWire,
  fixtureDocument,
  nodePin,
  testLibrary,
  twoPinSymbol,
} from "./fixtures";

function circuit() {
  const document = fixtureDocument();
  const page = document.pages[0]!;
  document.pages.push(createEmptyPage("Second", "page-2"));
  page.nodes.push({ ...nodePin(0, 0, "resistor", 90), id: "a" }, { ...nodePin(140, 0), id: "b", reference: "R2" });
  addTestNet(page, "line", "OLD");
  addTestJunction(page, "line", "j", 80, 0);
  addTestWire(
    page,
    "line",
    "wire",
    [
      { x: 0, y: 0 },
      { x: 80, y: 0 },
    ],
    { kind: "pin", deviceId: "a", pinId: "1" },
    { kind: "junction", junctionId: "j" },
  );
  addTestWire(
    page,
    "line",
    "tail",
    [
      { x: 80, y: 0 },
      { x: 100, y: 0 },
    ],
    { kind: "junction", junctionId: "j" },
  );
  addTestWire(
    page,
    "line",
    "branch",
    [
      { x: 80, y: 0 },
      { x: 80, y: 40 },
    ],
    { kind: "junction", junctionId: "j" },
  );
  addTestWire(page, "remote", "other", [
    { x: 200, y: 0 },
    { x: 240, y: 0 },
  ]);
  page.annotations.push(
    { id: "out", kind: "net", text: "OUT", wireId: "wire", netId: "line", x: 50, y: 7, size: 16 },
    { id: "also", kind: "net", text: "OUT", wireId: "other", netId: "remote", x: 225, y: 7, size: 16 },
    { id: "pin", kind: "net", text: "OUT", pinAnchor: { deviceId: "b", pinId: "1" }, x: 0, y: 90, size: 16 },
    { id: "txt", kind: "text", text: "memo", x: 100, y: 10, size: 16 },
  );
  page.shapes.push({
    id: "box",
    kind: "note",
    text: "Detail".repeat(80),
    x: 0,
    y: 200,
    width: 100,
    height: 100,
    rotation: 0,
    stroke: "#000000",
    fill: "#ffffff",
  });
  const selection: SelectionRef[] = [
    { kind: "node", id: "a" },
    { kind: "junction", id: "junction:j" },
  ];
  return { document, page, selection };
}

describe("read_page", () => {
  it("keeps existing geometry and reports physical net membership, effective names and anchored pins", () => {
    const { document, page, selection } = circuit();
    const original = JSON.stringify(document);
    const result = readPage(page, testLibrary, { symbolId: "resistor" }, document, selection);
    expect(result).toMatchObject({
      pageId: page.id,
      pageName: "Main",
      grid: 10,
      nodeCount: 2,
      wireCount: 4,
      netCount: 2,
      pages: [
        { id: page.id, name: "Main" },
        { id: "page-2", name: "Second" },
      ],
      selection,
      frame: twoPinSymbol.frame,
      pins: [
        { key: "1", side: "north" },
        { key: "2", side: "south" },
      ],
    });
    const pin = result.nodes[0]!.pins[0]!;
    expect(pin).toMatchObject({ key: "1", x: 20, y: 0, connected: true, netName: "OUT", netIds: ["line", "remote"] });
    expect(result.wires[0]).toMatchObject({
      id: "wire",
      netId: "line",
      netName: "OUT",
      networkId: pin.networkId,
      points: [
        { x: 20, y: 0 },
        { x: 80, y: 0 },
      ],
    });
    expect(result.nets[0]).toMatchObject({ id: "line", name: "OLD", netName: "OUT", wireCount: 3 });
    expect(result.junctions[0]).toMatchObject({ id: "j", x: 80, y: 0, netId: "line", networkId: pin.networkId });
    expect(result.annotations[2]).toMatchObject({ pinAnchor: { deviceId: "b", pinId: "1" }, networkId: pin.networkId });
    expect(result.nodes[1]?.pins[0]).toMatchObject({ connected: true, networkId: pin.networkId });
    expect(result.nodes[1]?.pins[1]).toMatchObject({ connected: false, netIds: [] });
    expect(result.networks.find((group) => group.networkId === pin.networkId)).toMatchObject({
      name: "OUT",
      netIds: ["line", "remote"],
      pinCount: 2,
      wireCount: 4,
      labelCount: 3,
      junctionCount: 1,
    });
    expect(result.annotations[3]).toMatchObject({ kind: "text", text: "memo" });
    expect(result.shapes[0]!.text!.length).toBeLessThan(page.shapes[0]!.text!.length);
    expect(result).not.toHaveProperty("erc");
    expect(JSON.stringify(document)).toEqual(original);
  });

  it("looks up exact references and individual objects without disconnecting hidden members", () => {
    const { document, page } = circuit();
    page.nodes[1]!.labelLayout = {
      reference: { position: { x: 210, y: -20 }, offset: { x: 0, y: 0 }, hidden: false, placement: "manual" },
      value: { offset: { x: 0, y: 0 }, hidden: true },
    };
    const lookup = (request: { objectId?: string; reference?: string }) =>
      readPage(page, testLibrary, request, document, []);
    const node = lookup({ reference: "  r2 " });
    expect(node.nodes.map((item) => item.id)).toEqual(["b"]);
    expect(node.nodes[0]?.labels).toMatchObject({
      reference: { x: 210, y: -20, placement: "manual", visible: true },
      value: { visible: false },
    });
    expect(node.wires).toEqual([]);
    expect(node.nodes[0]?.pins[0]?.netName).toBe("OUT");
    expect(lookup({ reference: "R" }).nodes).toEqual([]);
    expect(lookup({ objectId: "other" }).wires.map((wire) => wire.id)).toEqual(["other"]);
    expect(lookup({ objectId: "line" }).wires.map((wire) => wire.id)).toEqual(["wire", "tail", "branch"]);
    expect(lookup({ objectId: "junction:j" }).junctions).toMatchObject([{ id: "j" }]);
    expect(lookup({ objectId: "pin" }).annotations).toMatchObject([{ id: "pin", netName: "OUT" }]);
    expect(lookup({ objectId: "box" }).shapes[0]?.text).toBe(page.shapes[0]?.text);
    expect(lookup({ objectId: "unknown" }).networks).toEqual([]);
  });

  it("searches device names, keywords and pin names, including symbols that cannot be placed", () => {
    const { document, page } = circuit();
    const sensor = {
      ...twoPinSymbol,
      id: "custom-s",
      label: "Sensor",
      palette: false,
      keywords: ["temperature"],
      pins: [{ ...twoPinSymbol.pins[0]!, name: "Feedback" }],
      svgBody: "PRIVATE ARTWORK",
    };
    const library = [...testLibrary, sensor];
    for (const symbolQuery of [" SENSOR ", "feedback", "TEMPERATURE"]) {
      const result = readPage(page, library, { symbolQuery, symbolId: sensor.id }, document, []);
      expect(result).toMatchObject({
        symbols: [sensor.id],
        symbolMatchCount: 1,
        pins: [{ name: "Feedback" }],
        symbolMatches: [{ id: sensor.id, label: "Sensor", placeable: false, pinCount: 1 }],
      });
      expect(JSON.stringify(result)).not.toContain(sensor.svgBody);
    }
    expect(() => readPage(page, library, { symbolId: "missing" }, document, [])).toThrow("unknown_symbol");
  });

  it("includes ERC only on request and paginates parallel lists by the reported offset", () => {
    const { document, page, selection } = circuit();
    const first = readPage(page, testLibrary, { includeErc: true, limit: 1 }, document, selection);
    expect(first).toMatchObject({ nextOffset: 1, selectionCount: 2, ercCount: 3 });
    expect(first.erc).toMatchObject([{ code: "dangling-pin", itemId: "a", pinId: "2" }]);
    const next = readPage(
      page,
      testLibrary,
      { includeErc: true, limit: 1, offset: first.nextOffset! },
      document,
      selection,
    );
    expect(next.erc).toMatchObject([{ code: "dangling-pin", itemId: "b", pinId: "2" }]);
    expect(next.nodes.map((node) => node.id)).toEqual(["b"]);
    expect(next.selection).toEqual([selection[1]]);
    expect(readPage(page, testLibrary, { offset: 1000 }, document, []).nextOffset).toBeNull();
  });

  it("counts label-only connections without inventing a physical net", () => {
    const document = fixtureDocument();
    const page = document.pages[0]!;
    page.nodes.push(nodePin(0, 0));
    const anchor = { deviceId: page.nodes[0]!.id, pinId: "1" };
    page.annotations.push({ id: "input", kind: "net", text: "IN", x: 10, y: 90, size: 14, pinAnchor: anchor });
    const result = readPage(page, testLibrary, { includeErc: true }, document, []);
    expect(result.nodes[0]?.pins[0]).toMatchObject({ connected: true, netIds: [], netName: "IN" });
    expect(result.erc).toMatchObject([{ code: "dangling-pin", pinId: "2" }]);
  });

  it("reads legacy graphical, pinless and missing symbols without assuming a pin network", () => {
    const source = fixtureDocument();
    const first = source.pages[0]!;
    first.nodes.push(
      { ...nodePin(100, 0, "opamp"), id: "op", reference: "U1", value: "" },
      { ...nodePin(200, 0, "drawing"), id: "art", reference: "X1", value: "" },
      { ...nodePin(300, 0, "old-custom"), id: "unknown", reference: "U2" },
    );
    addTestWire(
      first,
      "lost",
      "dangling",
      [
        { x: 300, y: 0 },
        { x: 340, y: 0 },
      ],
      { kind: "pin", deviceId: "unknown", pinId: "legacy" },
    );
    const document = parseProjectText(JSON.stringify({ ...source, schemaVersion: 3 }));
    const drawing = { ...twoPinSymbol, id: "drawing", pins: [], electrical: false, referenceLabel: false };
    const result = readPage(document.pages[0]!, [...testLibrary, drawing], { includeErc: true }, document, []);
    expect(result.nodes[0]?.pins.map((pin) => pin.key)).toEqual(["IN+", "IN-", "OUT"]);
    expect(result.nodes[0]?.pins[0]).toMatchObject({ key: "IN+", x: 70, connected: false });
    expect(result.nodes[0]?.labels).toMatchObject({ reference: { visible: true }, value: { visible: false } });
    expect(result.nodes[1]).toMatchObject({
      pins: [],
      labels: { reference: { visible: false }, value: { visible: false } },
    });
    expect(result.nodes[2]).toMatchObject({ missingSymbol: true, pins: [] });
    expect(result.wires[0]).toMatchObject({ unresolved: true, points: first.nets[0]?.wires[0]?.points });
    expect(result.erc).toContainEqual(expect.objectContaining({ code: "missing-symbol", itemId: "unknown" }));
  });

  it("returns visible UI selection IDs only on the active page, including node labels and junctions", () => {
    const { document, page, selection } = circuit();
    const session = new EditorSession(document);
    selection.push({ kind: "node-label", id: "b", label: "value" });
    const context = { selection: [...selection, { kind: "wire" as const, id: "removed" }] };
    expect(session.request({ tool: "read_page" }, page.id, testLibrary, false, context)).toMatchObject({
      selection,
      selectionCount: 3,
      activePageId: page.id,
    });
    expect(
      session.request({ tool: "read_page", pageId: "page-2" }, page.id, testLibrary, false, context),
    ).toMatchObject({ selection: [], selectionCount: 0, pageId: "page-2", activePageId: page.id });
    expect(session.revision).toBe(0);
  });

  it("reduces the page size for large multi-byte records instead of exceeding the host's reply limit", () => {
    const document = fixtureDocument();
    const page = document.pages[0]!;
    page.nodes = Array.from({ length: 50 }, (_, i) => ({ ...nodePin(i * 100, 0), value: "值".repeat(2500) }));
    const result = readPage(page, testLibrary, {}, document, []);
    expect(result.limit).toBeLessThan(50);
    expect(result.nextOffset).toBe(result.nodes.length);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(230_000);
    const next = readPage(page, testLibrary, { offset: result.nextOffset! }, document, []);
    expect(next.nodes[0]?.id).toBe(page.nodes[result.nodes.length]?.id);
  });

  it("validates read-only request boundaries before work starts", () => {
    const schema = z.object(readFields).strict();
    for (const request of [
      { offset: -1 },
      { limit: 0 },
      { limit: 51 },
      { limit: 2.5 },
      { reference: "  " },
      { objectId: "" },
      { includeErc: "yes" },
      { symbolQuery: "x".repeat(121) },
    ]) {
      expect(schema.safeParse(request).success).toBe(false);
    }
  });
});
