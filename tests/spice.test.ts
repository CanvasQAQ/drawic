import { describe, expect, it } from "vitest";
import {
  mirrorSelection,
  mirrorSelectionVertical,
  moveNodes,
  removeSelection,
  rotateSelection,
  updateAnnotation,
} from "../src/core/editor";
import { runElectricalRules } from "../src/core/erc";
import { nodePinPosition } from "../src/core/geometry";
import {
  createDocument,
  createEmptyPage,
  parseProjectText,
  serializeProject,
  type SymbolDefinition,
} from "../src/core/model";
import { duplicatePage } from "../src/core/project";
import { exportSpice, importSpice } from "../src/core/spice";
import { addTestNet, addTestWire, sourceSymbol, testLibrary, twoPinSymbol } from "./fixtures";

describe("SPICE interchange", () => {
  const rc = "R1 IN OUT 2k\nC1 OUT 0 10u\n.end\n";
  const ac: SymbolDefinition = {
    ...sourceSymbol, id: "ac-voltage-source", label: "AC Voltage Source",
    spice: { prefix: "V", supported: true, defaultValue: "AC 1" },
  };
  const sources = [...testLibrary, ac, { ...sourceSymbol, id: "current-source" }];

  it.each(["AC", "AC 1", "ac 2m -30", "SIN(0 2 1k)", "sin (0 2 1k 1u 0 90)"])(
    "preserves a standalone voltage source %s and its polarity", (value) => {
      const line = "V1 IN OUT " + value;
      const { page, warnings } = importSpice(line, { library: sources });
      expect(warnings).toEqual([]);
      expect(page.nodes[0]).toMatchObject({ symbolId: ac.id, value });
      expect(page.annotations.map(label => [label.text, label.pinAnchor?.pinId]))
        .toEqual([["IN", "+"], ["OUT", "-"]]);
      expect(exportSpice(page, sources).text).toContain(line + "\n");
    },
  );

  it("uses a general voltage source when an older library lacks the AC symbol", () => {
    const line = "V2 IN 0 AC 0.5 30";
    const { page } = importSpice(line, { library: testLibrary });
    expect(page.nodes[0]?.symbolId).toBe("voltage-source");
    expect(exportSpice(page, testLibrary).text).toContain(line + "\n");
    const synthetic = importSpice(line).page;
    expect(synthetic.nodes[0]?.symbolId).toBe(ac.id);
    expect(exportSpice(synthetic, sources).text).toContain(line + "\n");
  });

  it("uses AC for an unqualified amplitude on an AC symbol or its clone", () => {
    const { page } = importSpice("V1 IN OUT AC 1", { library: sources });
    const node = page.nodes[0]!;
    node.value = "1.25m";
    expect(exportSpice(page, sources).text).toContain("V1 IN OUT AC 1.25m\n");
    const clone = { ...ac, id: "custom-ac", templateId: ac.id, pins: [...ac.pins].reverse() };
    node.symbolId = clone.id;
    expect(exportSpice(page, [clone]).text).toContain("V1 IN OUT AC 1.25m\n");
    node.value = "DC 2 AC 1";
    expect(exportSpice(page, [clone]).text).toContain("V1 IN OUT DC 2 AC 1\n");
    node.value = "DC AC 1";
    expect(exportSpice(page, [clone]).text).toContain("V1 IN OUT AC 1\n");
  });

  it("keeps ordinary DC, mixed clauses and AC current sources on their original symbols", () => {
    const lines = [
      "V1 IN 0 DC 5", "V2 OUT 0 DC 1 AC 2 45", "V3 OUT 0 AC 2 SIN(0 1 1k)",
      "V4 IN 0 SIN(0 1 1k) AC 1", "V5 IN 0 5 AC 1", "V6 IN 0 PULSE(0 5 0 1n 1n 10n 20n)",
      "I1 IN 0 AC 2m", "I2 IN 0 DC 5m",
    ];
    const { page } = importSpice(lines.join("\n"), { library: sources });
    expect(page.nodes.map(node => node.symbolId)).toEqual(lines.map(line =>
      line.startsWith("I") ? "current-source" : "voltage-source"));
    expect(page.nodes[0]?.value).toBe("5");
    expect(exportSpice(page, sources).text).toContain(lines.join("\n"));
  });

  it("keeps imported pin names through edits and a project round trip", () => {
    const { page } = importSpice(rc, { library: testLibrary });
    const resistor = page.nodes[0]!;
    const selection = [{ kind: "node" as const, id: resistor.id }];
    let doc = { ...createDocument(), pages: [page] };
    doc = moveNodes(doc, page.id, [resistor.id], { x: 10, y: 0 }, testLibrary);
    expect(exportSpice(doc.pages[0]!, testLibrary).text).toContain(rc);
    doc = parseProjectText(serializeProject(doc));
    for (const transform of [rotateSelection, mirrorSelection, mirrorSelectionVertical]) {
      doc = transform(doc, page.id, selection, testLibrary);
      const edited = doc.pages[0]!;
      expect(exportSpice(edited, testLibrary).text).toContain(rc);
      expect(runElectricalRules(edited, testLibrary)).toEqual([]);
      for (const index of [0, 1]) {
        expect(edited.annotations[index]).toMatchObject({
          ...nodePinPosition(edited.nodes[0]!, twoPinSymbol, index),
          pinAnchor: { deviceId: resistor.id, pinId: twoPinSymbol.pins[index]!.key },
        });
      }
    }
  });

  it("keeps a moved pin label attached even directly over a different pin", () => {
    const { page } = importSpice(rc, { library: testLibrary });
    const label = page.annotations[0]!;
    const other = page.annotations[3]!;
    const doc = updateAnnotation({ ...createDocument(), pages: [page] }, page.id, label.id, {
      x: other.x, y: other.y,
    });
    const edited = moveNodes(doc, page.id, [page.nodes[0]!.id], { x: -10, y: 0 }, testLibrary);
    expect(edited.pages[0]!.annotations[0]).toMatchObject({ x: other.x - 10, y: other.y });
    expect(exportSpice(edited.pages[0]!, testLibrary).text).toContain(rc);
    expect(runElectricalRules(edited.pages[0]!, testLibrary)).toEqual([]);
  });

  it("remaps imported labels when duplicating pages and removes them with their owner", () => {
    const { page } = importSpice(rc, { library: testLibrary });
    const doc = duplicatePage({ ...createDocument(), pages: [page] }, page.id);
    const copy = doc.pages[1]!;
    const id = copy.nodes[0]!.id;
    expect(copy.annotations[0]?.pinAnchor?.deviceId).toBe(id);
    expect(exportSpice(copy, testLibrary).text).toContain(rc);
    const deleted = removeSelection(doc, copy.id, [{ kind: "node", id }]);
    expect(deleted.pages[1]?.annotations.map((a) => a.text)).toEqual(["OUT", "0"]);
    expect(deleted.pages[0]).toEqual(page);
  });

  it("rejects malformed pin attachments and reports a missing pin without geometric fallback", () => {
    const { page } = importSpice(rc, { library: testLibrary });
    const label = page.annotations[0]!;
    label.pinAnchor!.pinId = "nonexistent";
    expect(runElectricalRules(page, testLibrary)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "dangling-pin", pinId: "1" }),
      expect.objectContaining({ code: "missing-label-pin", itemId: label.id }),
    ]));
    const doc = { ...createDocument(), pages: [page] };
    label.wireId = "ambiguous";
    expect(() => parseProjectText(serializeProject(doc))).toThrow(/pinAnchor/);
  });

  it("exports a deterministic golden netlist", () => {
    const page = createEmptyPage("Main");
    page.nodes.push({
      id: "r1",
      symbolId: twoPinSymbol.id,
      reference: "R1",
      value: "1k",
      x: 100,
      y: 100,
      rotation: 0,
      mirrored: false,
    });
    page.annotations.push(
      { id: "in", kind: "net", text: "IN", x: 100, y: 80, size: 14 },
      { id: "out", kind: "net", text: "OUT", x: 100, y: 120, size: 14 },
    );
    expect(exportSpice(page, testLibrary).text).toBe(
      [
        "* Drawic SPICE netlist",
        "* Page: Main",
        "* Generated locally; values are normalized only by trimming whitespace.",
        "R1 IN OUT 1k",
        ".end",
        "",
      ].join("\n"),
    );
  });

  it("imports and re-exports basic elements without losing connectivity", () => {
    const imported = importSpice("Basic RC\nR1 IN OUT 2k\nC1 OUT 0 10u\n.end\n", {
      library: testLibrary,
      idFactory: (() => {
        let index = 0;
        return (prefix: string) => `${prefix}_${++index}`;
      })(),
    });
    expect(imported.page.nodes).toHaveLength(2);
    expect(imported.page.annotations.map((annotation) => annotation.text)).toEqual([
      "IN",
      "OUT",
      "OUT",
      "0",
    ]);
    const output = exportSpice(imported.page, testLibrary).text;
    expect(output).toContain("R1 IN OUT 2k");
    expect(output).toContain("C1 OUT 0 10u");
  });

  it("reports non-SPICE electrical blocks instead of pretending to export them", () => {
    const page = createEmptyPage("Blocks");
    page.nodes.push({
      id: "op",
      symbolId: "opamp",
      reference: "U1",
      value: "",
      x: 100,
      y: 100,
      rotation: 0,
      mirrored: false,
    });
    const result = exportSpice(page, testLibrary);
    expect(result.unsupportedDevices).toEqual(["U1: Operational Amplifier"]);
    expect(result.text).toContain("* Not exported by Drawic 0.2:");
  });

  it("ties the bulk node of a three-terminal MOS symbol to its source", () => {
    const nmos: SymbolDefinition = {
      id: "nmos",
      label: "NMOS",
      category: "transistor",
      electrical: true,
      palette: true,
      frame: { x: -24, y: -24, width: 48, height: 48 },
      pins: [
        { key: "D", role: "drain", side: "north" },
        { key: "G", role: "gate", side: "west" },
        { key: "S", role: "source", side: "south" },
      ],
      file: "nmos.svg",
      svgBody: "",
    };
    const page = createEmptyPage("Three-terminal MOS");
    page.nodes.push({
      id: "m1",
      symbolId: "nmos",
      reference: "M1",
      value: "NMOS",
      x: 100,
      y: 100,
      rotation: 0,
      mirrored: false,
    });
    addTestNet(page, "net_drain", "DRAIN");
    addTestNet(page, "net_gate", "GATE");
    addTestNet(page, "net_source", "SOURCE");
    addTestWire(
      page,
      "net_drain",
      "drain",
      [{ x: 100, y: 76 }, { x: 100, y: 40 }],
      { kind: "pin", deviceId: "m1", pinId: "D" },
    );
    addTestWire(
      page,
      "net_gate",
      "gate",
      [{ x: 76, y: 100 }, { x: 40, y: 100 }],
      { kind: "pin", deviceId: "m1", pinId: "G" },
    );
    addTestWire(
      page,
      "net_source",
      "source",
      [{ x: 100, y: 124 }, { x: 100, y: 160 }],
      { kind: "pin", deviceId: "m1", pinId: "S" },
    );
    page.annotations.push(
      {
        id: "d",
        kind: "net",
        text: "DRAIN",
        x: 100,
        y: 50,
        size: 14,
        netId: "net_drain",
        wireId: "drain",
      },
      {
        id: "g",
        kind: "net",
        text: "GATE",
        x: 50,
        y: 100,
        size: 14,
        netId: "net_gate",
        wireId: "gate",
      },
      {
        id: "s",
        kind: "net",
        text: "SOURCE",
        x: 100,
        y: 150,
        size: 14,
        netId: "net_source",
        wireId: "source",
      },
    );

    expect(exportSpice(page, [nmos]).text).toContain(
      "M1 DRAIN GATE SOURCE SOURCE NMOS",
    );
  });

  it("warns instead of failing when a four-terminal MOS netlist meets a three-terminal symbol", () => {
    const nmos: SymbolDefinition = {
      id: "nmos",
      label: "NMOS",
      category: "transistor",
      electrical: true,
      palette: true,
      frame: { x: -24, y: -24, width: 48, height: 48 },
      pins: [
        { key: "D", role: "drain", side: "north" },
        { key: "G", role: "gate", side: "west" },
        { key: "S", role: "source", side: "south" },
      ],
      file: "nmos.svg",
      svgBody: "",
    };
    const imported = importSpice("M1 DRAIN GATE SOURCE BULK NMOS\n.end\n", {
      library: [nmos],
    });
    expect(imported.page.nodes).toHaveLength(1);
    expect(imported.page.annotations).toHaveLength(3);
    expect(imported.warnings).toEqual([
      "M1: 1 terminal net(s) omitted because nmos is three-terminal.",
    ]);
  });

  it("selects a four-terminal MOS variant when importing a bulk net", () => {
    const nmos: SymbolDefinition = {
      id: "nmos",
      label: "NMOS",
      category: "transistor",
      electrical: true,
      palette: true,
      frame: { x: -24, y: -24, width: 48, height: 48 },
      pins: [
        { key: "D", role: "drain", side: "north" },
        { key: "G", role: "gate", side: "west" },
        { key: "S", role: "source", side: "south" },
      ],
      file: "nmos.svg",
      svgBody: "",
    };
    const nmosBase: SymbolDefinition = {
      ...nmos,
      id: "nmos--base",
      variantOf: "nmos",
      variantId: "base",
      label: "NMOS (4-terminal)",
      pins: [...nmos.pins, { key: "B", role: "bulk", side: "east" }],
      file: "variants/nmos--base.svg",
    };
    const imported = importSpice("M1 DRAIN GATE SOURCE BULK NMOS\n.end\n", {
      library: [nmos, nmosBase],
    });
    expect(imported.page.nodes[0]?.symbolId).toBe("nmos--base");
    expect(imported.page.annotations).toHaveLength(4);
    expect(imported.warnings).toEqual([]);
  });
});
