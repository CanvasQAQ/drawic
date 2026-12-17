// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  loadDeviceLibrary,
  type DeviceLibraryFile,
  type DeviceLibraryRecord,
} from "../src/core/library";
import {
  buildDeviceLibraryFile,
  embedReferencedDevices,
} from "../src/core/deviceLibraryRegistry";
import { catalogFilter } from "../src/core/deviceCatalog";
import { addComponent } from "../src/core/editor";
import { addTestWire } from "./fixtures";
import {
  createDocument,
  parseProjectText,
  serializeProject,
  type DrawicDocument,
} from "../src/core/model";

const FIXED_TIME = "2026-11-01T00:00:00.000Z";

function record(
  id: string,
  title: string,
  body = '<path d="M -10 0 L 10 0"/>',
): DeviceLibraryRecord {
  return {
    id,
    title,
    category: "test",
    keywords: [],
    electrical: true,
    palette: true,
    frame: { x: -10, y: -10, width: 20, height: 20 },
    artwork: {
      type: "svg",
      viewBox: "0 0 20 20",
      body,
      source: `${id}.svg`,
      sourceSha256: "0",
    },
    pins: [
      {
        id: "1",
        key: "1",
        name: "1",
        role: "passive",
        direction: "west",
        side: "west",
        x: -10,
        y: 0,
      },
      {
        id: "2",
        key: "2",
        name: "2",
        role: "passive",
        direction: "east",
        side: "east",
        x: 10,
        y: 0,
      },
    ],
    labelAnchors: {
      reference: { x: 10, y: -6, anchor: "start" },
      value: { x: 10, y: 6, anchor: "start" },
    },
    spice: { prefix: "X", defaultValue: "", supported: false },
    metadata: { sourceCollection: "test", sourceRevision: null },
  };
}

function fixture(): {
  document: DrawicDocument;
  embedded: DrawicDocument;
} {
  const builtIn = buildDeviceLibraryFile({
    id: "drawic-built-in",
    title: "Built-in",
    collection: "built-in",
    devices: [record("resistor", "Resistor")],
  });
  const user = buildDeviceLibraryFile({
    id: "drawic-user",
    title: "Custom devices",
    collection: "user",
    devices: [record("custom-a", "Custom A")],
  });
  const available = buildDeviceLibraryFile({
    id: "all",
    title: "All",
    collection: "test",
    devices: [...builtIn.devices, ...user.devices],
  });
  const symbols = loadDeviceLibrary(available);
  let document = createDocument({ id: "project", now: FIXED_TIME });
  const pageId = document.pages[0]!.id;
  for (const [index, symbolId] of ["resistor", "custom-a"].entries()) {
    const symbol = symbols.byId.get(symbolId);
    if (!symbol) {
      throw new Error(`Missing test symbol ${symbolId}.`);
    }
    document = addComponent(document, pageId, {
      symbol,
      point: { x: index * 40, y: 0 },
      id: `node-${index}`,
      reference: `X${index}`,
      library: symbols.symbols,
      now: FIXED_TIME,
    });
  }
  const embedded = embedReferencedDevices(document, {
    builtIn: loadDeviceLibrary(builtIn),
    userLibrary: user as DeviceLibraryFile,
  }).document;
  return { document, embedded };
}

describe("embedded project device library", () => {
  it("matches catalog records and placement symbols by the same pin, keyword and source rules", () => {
    const device = record("custom-a","My device");
    device.pins[0]!.name = "Feedback";
    device.keywords = ["Sense"];
    const symbol = loadDeviceLibrary(buildDeviceLibraryFile({id:"user",title:"User",collection:"user",devices:[device]})).symbols[0]!;
    for (const query of [" FEEDBACK ", "sense", "passive", "test", "custom-a"]) {
      const matches = catalogFilter(query,"test","custom");
      expect(matches(device,"custom")).toBe(true);
      expect(matches(symbol,"custom")).toBe(true);
      expect(matches(symbol,"project")).toBe(false);
    }
  });

  it("round-trips referenced custom devices without the user library", () => {
    const { embedded } = fixture();
    expect(embedded.embeddedLibrary?.devices.map((device) => device.id)).toEqual([
      "custom-a",
    ]);

    const parsed = parseProjectText(serializeProject(embedded));
    expect(parsed.schemaVersion).toBe(4);
    expect(parsed.embeddedLibrary?.id).toBe("drawic-embedded");
    expect(parsed.embeddedLibrary?.devices.map((device) => device.id)).toEqual([
      "custom-a",
    ]);
    expect(parsed.embeddedLibrary?.devices[0]?.pins.map((pin) => [pin.key, pin.x])).toEqual([
      ["1", -10],
      ["2", 10],
    ]);
  });

  it("opens projects with legacy duplicate pin keys without silently renumbering them", () => {
    const { embedded } = fixture();
    embedded.embeddedLibrary!.devices[0]!.pins[1]!.key = "1";
    const parsed = parseProjectText(serializeProject(embedded));
    expect(parsed.embeddedLibrary?.devices[0]?.pins.map(pin => pin.key)).toEqual(["1", "1"]);
  });

  it("checks standalone pin labels and carries label offsets through a compatible refresh", () => {
    const { embedded } = fixture();
    const page = embedded.pages[0]!;
    const node = page.nodes[1]!;
    const reference = node.labelLayout!.reference!;
    reference.color = "#ff0000";
    node.value = "test";
    node.labelLayout!.value = {
      placement: "manual", hidden: false, offset: { x: 2, y: 3 }, position: { x: 90, y: 100 },
    };
    page.annotations.push({
      id: "pin-label", kind: "net", x: 53, y: -6, size: 14, text: "OUT",
      pinAnchor: { deviceId: node.id, pinId: "2" },
    });
    const revised = record("custom-a", "Revised");
    revised.frame = { x: -20, y: -20, width: 40, height: 40 };
    revised.pins[1]!.x = 20;
    const refresh = () => embedReferencedDevices(embedded, {
      refreshExisting: true,
      builtIn: loadDeviceLibrary(buildDeviceLibraryFile({
        id: "built-in", title: "Builtin", collection: "builtin", devices: [record("resistor", "Resistor")],
      })),
      userLibrary: buildDeviceLibraryFile({
        id: "user", title: "User", collection: "user", devices: [revised],
      }),
    });

    revised.pins[1]!.key = "other";
    const blocked = refresh();
    expect(blocked.document).toBe(embedded);
    expect(blocked.incompatiblePins).toEqual([
      { page: page.name, device: "X1", pin: "2", wire: "pin-label" },
    ]);

    revised.pins[1]!.key = "2";
    addTestWire(page, "net", "wire", [{ x: 50, y: 0 }, { x: 90, y: 0 }],
      { kind: "pin", deviceId: node.id, pinId: "2" });
    page.annotations.push({
      id: "wire-label", kind: "net", x: 70, y: -7, size: 14, text: "OUT", netId: "net", wireId: "wire",
    });
    const updated = refresh().document.pages[0]!;
    expect(updated.annotations[0]).toMatchObject({ x: 63, y: -6 });
    expect(updated.annotations[1]).toMatchObject({ x: 75, y: -7 });
    expect(updated.nodes[0]).toBe(page.nodes[0]);
    expect(updated.nodes[1]?.labelLayout?.reference).toMatchObject({
      placement: "default", color: "#ff0000", position: { y: reference.position!.y + 10 },
    });
    expect(updated.nodes[1]?.labelLayout?.value).toEqual(node.labelLayout!.value);
    expect(page.annotations[0]?.x).toBe(53);
  });

  it("keeps the project snapshot on normal save and updates it only on refresh", () => {
    const { embedded } = fixture();
    const revisedUser = buildDeviceLibraryFile({
      id: "drawic-user",
      title: "Custom devices",
      collection: "user",
      devices: [record("custom-a", "Revised Custom A")],
    });
    const builtIn = loadDeviceLibrary(
      buildDeviceLibraryFile({
        id: "drawic-built-in",
        title: "Built-in",
        collection: "built-in",
        devices: [record("resistor", "Resistor")],
      }),
    );

    const saved = embedReferencedDevices(embedded, {
      builtIn,
      userLibrary: revisedUser,
    }).document;
    expect(saved.embeddedLibrary?.devices[0]?.title).toBe("Custom A");

    const refreshed = embedReferencedDevices(embedded, {
      builtIn,
      userLibrary: revisedUser,
      refreshExisting: true,
    }).document;
    expect(refreshed.embeddedLibrary?.devices[0]?.title).toBe("Revised Custom A");
  });

  it("blocks the entire refresh when a wired pin key disappears, even if its display name or ID survives", () => {
    const { embedded } = fixture();
    const page = embedded.pages[0]!;
    const net = {id:"net", junctions:[], wires:[{
      id:"wire", points:[{x:50,y:0},{x:80,y:0}],
      start:{kind:"open" as const}, end:{kind:"pin" as const,deviceId:"node-1",pinId:"2"},
    }]};
    const document = { ...embedded, pages:[{...page,nets:[net]}] };
    const revised = record("custom-a","New appearance");
    revised.pins[1]!.key = "replacement";
    const options = {
      refreshExisting:true,
      builtIn:loadDeviceLibrary(buildDeviceLibraryFile({id:"built-in",title:"Builtin",collection:"builtin",devices:[record("resistor","Resistor")]})),
      userLibrary:buildDeviceLibraryFile({id:"user",title:"User",collection:"user",devices:[revised]}),
    };
    const blocked = embedReferencedDevices(document, options);
    expect(blocked.document).toBe(document);
    expect(blocked.incompatiblePins).toEqual([{page:page.name,device:"X1",pin:"2",wire:"wire"}]);
    revised.pins[1]!.key = "2";
    revised.pins.shift(); // Removing an unused pin is safe.
    expect(embedReferencedDevices(document, options).document.embeddedLibrary?.devices[0]?.title).toBe("New appearance");
  });

  it("accepts schema version 3 projects and normalizes them to version 4", () => {
    const { embedded } = fixture();
    const text = JSON.stringify({
      ...embedded,
      schemaVersion: 3,
      embeddedLibrary: undefined,
    });
    const parsed = parseProjectText(text);
    expect(parsed.schemaVersion).toBe(4);
    expect(parsed.embeddedLibrary).toBeUndefined();
    expect(parsed.pages).toHaveLength(1);
  });

  it("rejects a version 3 project that carries an embedded library", () => {
    const { embedded } = fixture();
    expect(() =>
      parseProjectText(JSON.stringify({ ...embedded, schemaVersion: 3 })),
    ).toThrow(/version 3 project cannot contain/i);
  });

  it("rejects future schema versions", () => {
    const { embedded } = fixture();
    expect(() =>
      parseProjectText(JSON.stringify({ ...embedded, schemaVersion: 5 })),
    ).toThrow(/newer Drawic format/i);
  });

  it("sanitizes untrusted embedded artwork on open", () => {
    const { embedded } = fixture();
    const library = embedded.embeddedLibrary!;
    const device = library.devices[0]!;
    const parsed = parseProjectText(
      serializeProject({
        ...embedded,
        embeddedLibrary: {
          ...library,
          devices: [
            {
              ...device,
              artwork: {
                ...device.artwork,
                body: '<rect fill="#000" href="https://example.com/x"/>',
              },
            },
          ],
        },
      }),
    );
    const body = parsed.embeddedLibrary?.devices[0]?.artwork.body ?? "";
    expect(body).toContain('fill="currentColor"');
    expect(body).not.toContain("href=");
    expect(body).not.toContain("https://example.com");
  });

  it("rejects executable embedded artwork", () => {
    const { embedded } = fixture();
    const library = embedded.embeddedLibrary!;
    const device = library.devices[0]!;
    expect(() =>
      parseProjectText(
        serializeProject({
          ...embedded,
          embeddedLibrary: {
            ...library,
            devices: [
              {
                ...device,
                artwork: {
                  ...device.artwork,
                  body: "<script>alert(1)</script>",
                },
              },
            ],
          },
        }),
      ),
    ).toThrow(/executable content/i);
  });

  it("is stable across repeated save and open", () => {
    const { embedded } = fixture();
    const first = parseProjectText(serializeProject(embedded));
    const second = parseProjectText(serializeProject(first));
    expect(second.embeddedLibrary).toEqual(first.embeddedLibrary);
    expect(second.pages).toEqual(first.pages);
  });
});
