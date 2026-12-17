import React from "react";
import { flushSync } from "react-dom";
import type { Root } from "react-dom/client";
import { createThemedRoot as createRoot } from "./themedRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDeviceLibrary, type DeviceLibraryRecord } from "../src/core/library";
import builtins from "../src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json";
import { DeviceEditor } from "../src/renderer/components/DeviceEditor";
import { createStarterDevice } from "../src/renderer/components/DeviceLibraryScreen";

function button(container: HTMLElement, text: string): HTMLButtonElement {
  const match = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!match) {
    throw new Error(`Button ${text} not found.`);
  }
  return match as HTMLButtonElement;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  flushSync(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function lockedRecord(): DeviceLibraryRecord {
  return {
    id: "custom-locked",
    title: "Locked Device",
    category: "custom",
    keywords: [],
    electrical: true,
    palette: true,
    frame: { x: -20, y: -20, width: 40, height: 40 },
    artwork: {
      type: "svg",
      viewBox: "-20 -20 40 40",
      body: '<circle cx="0" cy="0" r="10" fill="none" stroke="currentColor"/>',
      source: "locked.svg",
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
        x: -20,
        y: 0,
      },
    ],
    labelAnchors: {
      reference: { x: 26, y: -4, anchor: "start" },
      value: { x: 26, y: 10, anchor: "start" },
    },
    spice: { prefix: "X", defaultValue: "", supported: false },
    metadata: { sourceCollection: "user", sourceRevision: null },
  };
}

describe("device editor", () => {
  let container: HTMLElement;
  let root: Root;

  function render(record: DeviceLibraryRecord, artworkLocked: boolean) {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() =>
      root.render(
        <DeviceEditor
          initial={record}
          mode="create"
          artworkLocked={artworkLocked}
          onSave={onSave}
          onCancel={onCancel}
        />,
      ),
    );
    return { onSave, onCancel };
  }

  function canvas(): SVGSVGElement {
    return container.querySelector(".device-editor-canvas") as SVGSVGElement;
  }

  function pointer(
    type: "pointerdown" | "pointermove" | "pointerup",
    clientX: number,
    clientY: number,
  ): void {
    flushSync(() =>
      canvas().dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX,
          clientY,
        }),
      ),
    );
  }

  function hit(selector: string, clientX: number, clientY: number, shiftKey = false) {
    flushSync(() => canvas().querySelector(selector)!.dispatchEvent(new MouseEvent("pointerdown", {
      bubbles: true, button: 0, clientX, clientY, shiftKey,
    })));
  }

  function key(key: string, ctrlKey = false) {
    flushSync(() => window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, ctrlKey })));
  }

  beforeEach(() => {
    Object.defineProperty(SVGSVGElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 400,
        width: 400,
        height: 400,
        toJSON: () => ({}),
      }),
    });
    Object.assign(Element.prototype, {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
    });
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  it("draws a rectangle, adds a pin, and saves a complete record", () => {
    const { onSave } = render(createStarterDevice("custom-test"), false);

    flushSync(() => button(container, "Rect").click());
    pointer("pointerdown", 103, 103);
    pointer("pointermove", 303, 303);
    pointer("pointerup", 303, 303);

    flushSync(() => button(container, "Pin").click());
    pointer("pointerdown", 350, 200);
    pointer("pointerup", 350, 200);

    const titleLabel = [...container.querySelectorAll("label")].find(
      (label) => label.textContent?.trim() === "Title",
    );
    setInputValue(titleLabel!.querySelector("input")!, "Divider");

    flushSync(() => button(container, "Save device").click());

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.title).toBe("Divider");
    expect(saved.artwork.shapes).toHaveLength(1);
    expect(saved.artwork.shapes![0]).toMatchObject({
      kind: "rect",
      x: -10,
      y: -10,
      width: 20,
      height: 20,
    });
    expect(saved.artwork.body).toContain("<rect");
    expect(saved.pins).toHaveLength(1);
    expect(saved.pins[0]!.direction).toBe("east");
    expect(saved.pins[0]!.x).toBe(20);
    expect(saved.pins[0]!.y).toBe(0);
    expect(saved.frame).toEqual({ x: -20, y: -20, width: 40, height: 40 });
  });

  it("blocks saving an empty device and shows validation errors", () => {
    const { onSave } = render(createStarterDevice("custom-empty"), false);
    flushSync(() => button(container, "Save device").click());
    expect(onSave).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Draw at least one artwork shape.");
    expect(container.textContent).toContain("Add at least one pin.");
  });

  it("keeps the editor open after saving and confirms unsaved changes on return", () => {
    const { onSave, onCancel } = render(createStarterDevice("custom-navigation"), false);
    flushSync(() => button(container, "Rect").click());
    pointer("pointerdown", 103, 103);
    pointer("pointermove", 303, 303);
    pointer("pointerup", 303, 303);
    flushSync(() => button(container, "Pin").click());
    pointer("pointerdown", 350, 200);
    pointer("pointerup", 350, 200);

    flushSync(() => button(container, "Device library").click());
    expect(document.body.textContent).toContain("Return to the device library?");
    flushSync(() => button(document.body, "Keep editing").click());
    expect(onCancel).not.toHaveBeenCalled();

    flushSync(() => button(container, "Save device").click());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(container.querySelector(".device-editor")).not.toBeNull();

    flushSync(() => button(container, "Device library").click());
    expect(document.body.textContent).not.toContain("Return to the device library?");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("offers discard or save when returning with an unsaved edit", () => {
    const { onSave, onCancel } = render(createStarterDevice("custom-leave"), false);
    flushSync(() => button(container, "Rect").click());
    pointer("pointerdown", 103, 103);
    pointer("pointermove", 303, 303);
    pointer("pointerup", 303, 303);
    flushSync(() => button(container, "Pin").click());
    pointer("pointerdown", 350, 200);
    pointer("pointerup", 350, 200);

    flushSync(() => button(container, "Device library").click());
    flushSync(() => button(document.body, "Save and return").click());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("discards an unsaved metadata edit only after confirmation", () => {
    const { onSave, onCancel } = render(createStarterDevice("custom-discard"), false);
    const title = [...container.querySelectorAll("label")].find(
      (label) => label.textContent?.trim() === "Title",
    )?.querySelector("input");
    setInputValue(title!, "Changed title");
    flushSync(() => button(container, "Device library").click());
    expect(onCancel).not.toHaveBeenCalled();
    flushSync(() => button(document.body, "Discard changes").click());
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("puts the selected object before device setup and explains the active tool", () => {
    render(createStarterDevice("custom-inspector"), false);
    expect(container.querySelectorAll(".device-editor-tool-group")).toHaveLength(3);
    expect(button(container, "Select").getAttribute("aria-pressed")).toBe("true");
    expect(button(container, "Rect").querySelector("svg")).not.toBeNull();
    expect(container.querySelector(".device-editor-stage-hint")?.textContent).toContain(
      "Pick a tool and drag to draw",
    );

    flushSync(() => button(container, "Rect").click());
    expect(button(container, "Rect").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".device-editor-stage-hint")?.textContent).toContain(
      "Drag on the artwork",
    );
    pointer("pointerdown", 120, 120);
    pointer("pointermove", 280, 280);
    pointer("pointerup", 280, 280);

    const inspector = container.querySelector(".device-editor-inspector")!;
    const object = inspector.querySelector(".device-editor-object-section")!;
    const setup = inspector.querySelector(".device-editor-metadata")!;
    expect(object.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(setup.querySelector("summary")?.textContent).toBe("Device setup");
    expect(setup.hasAttribute("open")).toBe(false);
  });

  it("edits cloned SVG geometry, undoes the change and saves the edited artwork", () => {
    const { onSave } = render(lockedRecord(), true);
    const part = container.querySelector('[data-svg-element="0"]')!;
    flushSync(() => part.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    const radius = () => container.querySelector<HTMLInputElement>('[aria-label="SVG r"]')!;
    setInputValue(radius(), "14");
    expect(container.querySelector('.device-editor-art circle')?.getAttribute('r')).toBe("14");
    flushSync(() => button(container, "Undo").click());
    expect(container.querySelector('.device-editor-art circle')?.getAttribute('r')).toBe("10");
    flushSync(() => button(container, "Redo").click());
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.artwork.body).toContain('r="14"');
    expect(saved.artwork.body).not.toContain("data-svg-element");
    expect(saved.pins).toEqual(lockedRecord().pins);
    expect(saved.artwork.shapes).toBeUndefined();
  });

  it("blocks saving and switching parts until invalid paint is corrected", () => {
    const { onSave } = render(lockedRecord(), true);
    flushSync(() => container.querySelector('[data-svg-element="0"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    setInputValue(container.querySelector<HTMLInputElement>('[aria-label="SVG fill"]')!, "url(https://example.invalid/paint)");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Check fill");
    expect(container.querySelector('.device-editor-art circle')?.getAttribute('fill')).toBe("none");
    flushSync(() => button(container, "Save device").click());
    expect(onSave).not.toHaveBeenCalled();
    hit("[data-pin-id]", 0, 200);
    pointer("pointerup", 0, 200);
    expect(container.querySelector('[aria-label="SVG fill"]')).not.toBeNull();
    setInputValue(container.querySelector<HTMLInputElement>('[aria-label="SVG fill"]')!, "#56789a");
    flushSync(() => button(container, "Save device").click());
    expect(onSave.mock.calls[0]![0].artwork.body).toContain('fill="#56789a"');
  });

  it("adds new artwork to a cloned SVG without dropping the original", () => {
    const initial = lockedRecord();
    const { onSave } = render(initial, true);
    flushSync(() => button(container, "Line").click());
    pointer("pointerdown", 100, 100);
    pointer("pointermove", 300, 100);
    pointer("pointerup", 300, 100);
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.artwork.body).toContain(initial.artwork.body);
    expect(saved.artwork.body).toContain('<line x1="-10"');
    expect(saved.artwork.baseBody).toBe(initial.artwork.body);
    expect(saved.artwork.shapes).toHaveLength(1);
    flushSync(() => root.unmount());
    container.remove();
    render(saved, true);
    expect(container.querySelector('[data-shape-id="shape-1"]')).not.toBeNull();
    expect(container.querySelector('.device-editor-art circle')).not.toBeNull();
  });

  it("selects and moves multiple editable shapes as a group", () => {
    render(createStarterDevice("group"), false);
    flushSync(() => button(container, "Line").click());
    pointer("pointerdown", 100, 100);
    pointer("pointermove", 300, 100);
    pointer("pointerup", 300, 100);
    flushSync(() => button(container, "Line").click());
    pointer("pointerdown", 100, 300);
    pointer("pointermove", 300, 300);
    pointer("pointerup", 300, 300);
    flushSync(() => button(container, "Select all").click());
    expect(container.querySelector(".device-editor-inspector-heading h2")?.textContent).toBe("2 shapes");
    const firstHit = container.querySelector('[data-shape-id="shape-1"]')!;
    flushSync(() => firstHit.dispatchEvent(new MouseEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 100, clientY: 100,
    })));
    pointer("pointermove", 200, 100);
    pointer("pointerup", 200, 100);
    const artwork = [...container.querySelectorAll(".device-editor-art line")];
    expect(artwork.map(line => line.getAttribute("x1"))).toEqual(["0", "0"]);
    const corner = container.querySelector(".device-editor-handle-hit.handle-se")!;
    flushSync(() => corner.dispatchEvent(new MouseEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 400, clientY: 300,
    })));
    pointer("pointermove", 450, 350);
    pointer("pointerup", 450, 350);
    const rightEdges = [...container.querySelectorAll(".device-editor-art line")]
      .map(line => Number(line.getAttribute("x2")));
    expect(rightEdges[0]).toBeGreaterThan(20);
    expect(rightEdges).toEqual([rightEdges[0], rightEdges[0]]);
    expect(rightEdges.every(Number.isInteger)).toBe(true);
  });

  it("moves all copied SVG artwork on the unit grid without moving pins", () => {
    const { onSave } = render(lockedRecord(), true);
    flushSync(() => button(container, "Select all").click());
    const moveX = container.querySelector('input[aria-label="Move all artwork X"]') as HTMLInputElement;
    setInputValue(moveX, "3.5");
    flushSync(() => button(container, "Move selected artwork").click());
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.artwork.baseBody).toContain('cx="4"');
    expect(saved.artwork.baseBody).not.toContain("transform=");
    expect(saved.pins[0]?.x).toBe(-20);
  });

  it("preserves SVG artwork when saving without geometry edits", () => {
    const initial = lockedRecord();
    const { onSave } = render(initial, true);
    expect(button(container, "Line").disabled).toBe(false);
    expect(button(container, "Pin").disabled).toBe(false);

    flushSync(() => button(container, "Save device").click());
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.artwork.body).toBe(initial.artwork.body);
    expect(saved.artwork.shapes).toBeUndefined();
  });
  it("drags, selects and deletes inherited parts together with added shapes without moving pins", () => {
    const initial = lockedRecord();
    initial.artwork.body += '<line x1="0.125" y1="1" x2="12.5" y2="1"/>';
    const { onSave } = render(initial, true);
    flushSync(() => button(container, "Line").click());
    pointer("pointerdown", 100, 100);
    pointer("pointermove", 300, 100);
    pointer("pointerup", 300, 100);
    hit('[data-svg-element="0"]', 200, 100, true);
    pointer("pointerup", 200, 100);
    expect(container.querySelector(".device-editor-inspector-heading h2")?.textContent).toBe("2 shapes");
    hit('[data-svg-element="0"]', 200, 100);
    pointer("pointermove", 240, 130);
    pointer("pointerup", 240, 130);
    expect(canvas().querySelector(".device-editor-art circle")?.getAttribute("cx")).toBe("4");
    expect(canvas().querySelector(".device-editor-art circle")?.getAttribute("cy")).toBe("3");
    expect(canvas().querySelector('[data-shape-id="shape-1"]')?.getAttribute("x1")).toBe("-6");
    key("Delete");
    expect(canvas().querySelectorAll("[data-svg-element]")).toHaveLength(1);
    expect(canvas().querySelector("[data-shape-id]")).toBeNull();
    key("z", true);
    key("a", true);
    expect(container.querySelector(".device-editor-inspector-heading h2")?.textContent).toBe("3 shapes");
    key("Backspace");
    expect(canvas().querySelectorAll("[data-svg-element],[data-shape-id]")).toHaveLength(0);
    expect(canvas().querySelector("[data-pin-id]")).not.toBeNull();
    key("z", true);
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.artwork.baseBody).toContain('x1="0.125"');
    expect(saved.artwork.baseBody).not.toContain("data-svg-selected");
    expect(saved.pins).toEqual(initial.pins);
  });

  it("deletes only the newly drawn object after selecting an older one", () => {
    render(createStarterDevice("stale"), false);
    for (const y of [100, 200]) {
      flushSync(() => button(container, "Line").click());
      pointer("pointerdown", 100, y);
      pointer("pointermove", 300, y);
      pointer("pointerup", 300, y);
      if (y === 100) {
        hit('[data-shape-id="shape-1"]', 100, 100);
        pointer("pointerup", 100, 100);
      }
    }
    key("Delete");
    expect(canvas().querySelector('[data-shape-id="shape-1"]')).not.toBeNull();
    expect(canvas().querySelector('[data-shape-id="shape-2"]')).toBeNull();
    key("z", true);
    pointer("pointerdown", 50, 50);
    pointer("pointermove", 350, 250);
    pointer("pointerup", 350, 250);
    expect(container.querySelector(".device-editor-inspector-heading h2")?.textContent).toBe("2 shapes");
  });

  it("preserves a non-centered NPN viewBox, contacts and original art on a metadata edit", () => {
    const npn = parseDeviceLibrary(builtins).devices.find(device => device.id === "npn")!;
    const initial = { ...npn, templateId: npn.id, id: "custom-npn" };
    const { onSave } = render(initial, true);
    const pin = initial.pins[0]!;
    expect(canvas().getAttribute("viewBox")).toBe("-40 -30 60 60");
    expect(canvas().querySelector("[data-pin-id]")?.parentElement?.getAttribute("transform")).toBe("translate(-10 0)");
    expect(canvas().querySelector("[data-pin-id]")?.getAttribute("cx")).toBe(String(pin.x));
    const title = [...container.querySelectorAll("label")].find(label => label.textContent?.trim() === "Title")!.querySelector("input")!;
    setInputValue(title, "Custom transistor");
    key("z", true);
    expect(title.value).toBe(initial.title);
    key("y", true);
    expect(title.value).toBe("Custom transistor");
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved).toMatchObject({
      frame: npn.frame, pins: npn.pins, templateId: "npn", labelAnchors: npn.labelAnchors,
      selectionBox: npn.selectionBox, labelBounds: npn.labelBounds,
      artwork: { body: npn.artwork.body, viewBox: npn.artwork.viewBox },
    });
  });

  it("adds several unique pins after a deletion and exits pin placement with Escape", () => {
    const initial = lockedRecord();
    initial.pins.push({ ...initial.pins[0]!, id: "pin-2", name: "2", key: "2", x: 20, direction: "east", side: "east" });
    const { onSave, onCancel } = render(initial, true);
    hit('[data-pin-id="1"]', 0, 200);
    pointer("pointerup", 0, 200);
    key("Delete");
    key("p");
    for (const y of [0, 400]) {
      pointer("pointerdown", 200, y);
      pointer("pointerup", 200, y);
    }
    expect(button(container, "Pin").getAttribute("aria-pressed")).toBe("true");
    key("Escape");
    expect(button(container, "Select").getAttribute("aria-pressed")).toBe("true");
    expect(onCancel).not.toHaveBeenCalled();
    flushSync(() => button(container, "Save device").click());
    const saved = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    expect(saved.pins.map(pin => pin.key)).toEqual(["2", "1", "3"]);
    expect(saved.pins.map(pin => pin.y)).toEqual([0, -20, 20]);
    expect(new Set(saved.pins.map(pin => pin.id)).size).toBe(3);
  });

  it("waits for disk confirmation before returning and keeps failed edits available for retry", () => {
    const initial = lockedRecord();
    const { onSave, onCancel } = render(initial, true);
    const onPlace = vi.fn();
    const rerender = (record: DeviceLibraryRecord, saving: boolean, saveError = "", savedRecord?: DeviceLibraryRecord) =>
      flushSync(() => root.render(<DeviceEditor mode="edit" initial={record} artworkLocked
        onSave={onSave} onCancel={onCancel} onPlace={onPlace} saving={saving} saveError={saveError}
        savedRecord={savedRecord}/>));
    rerender(initial, false, "", initial);
    flushSync(() => button(container, "Place").click());
    expect(onPlace).toHaveBeenCalledOnce();
    hit('[data-svg-element="0"]', 200, 100);
    pointer("pointerup", 200, 100);
    setInputValue(container.querySelector<HTMLInputElement>('[aria-label="SVG r"]')!, "12");
    flushSync(() => button(container, "Device library").click());
    flushSync(() => button(document.body, "Save and return").click());
    const next = onSave.mock.calls[0]![0] as DeviceLibraryRecord;
    rerender(next, true);
    expect(button(container, "Device library").disabled).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
    rerender(next, false, "Disk full");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Disk full");
    expect(canvas().querySelector("[data-svg-element]")?.getAttribute("r")).toBe("12");
    expect(onCancel).not.toHaveBeenCalled();
    flushSync(() => button(container, "Device library").click());
    flushSync(() => button(document.body, "Save and return").click());
    rerender(next, true);
    rerender(next, false, "", next);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("offers an export and confirms leaving a failed clone even if artwork is untouched", () => {
    const initial = lockedRecord();
    const { onSave, onCancel } = render(initial, true);
    const exportCopy = vi.fn();
    flushSync(() => root.render(<DeviceEditor initial={initial} mode="clone" artworkLocked
      onSave={onSave} onCancel={onCancel} saving={false} saveError="Write failed" onExportFailed={exportCopy} />));
    flushSync(() => button(container, "Export copy").click());
    expect(exportCopy).toHaveBeenCalledOnce();
    flushSync(() => button(container, "Device library").click());
    expect(onCancel).not.toHaveBeenCalled();
    flushSync(() => button(document.body, "Discard changes").click());
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("moves cloned plate endpoints in the inspector and preserves the imported decimal positions", () => {
    const initial = lockedRecord();
    initial.artwork.body = '<line x1="-8.05064" x2="8.05064" y1="-3.233605" y2="-3.233605"/>';
    const { onSave } = render(initial, true);
    hit("[data-svg-element]", 130, 168);
    pointer("pointermove", 160, 168);
    pointer("pointerup", 160, 168);
    const value = (attr: string) => container.querySelector<HTMLInputElement>(`[aria-label="SVG ${attr}"]`)!.value;
    expect(value("x1")).toBe("-5.05064");
    expect(value("x2")).toBe("11.05064");
    expect(value("y2")).toBe("-3.233605");
    expect(value("transform")).toBe("");
    expect(container.querySelector('[aria-label="SVG fill"]')).toBeNull();
    flushSync(() => button(container, "Save device").click());
    expect(onSave.mock.calls[0]![0].artwork.baseBody).toContain('x2="11.05064"');
    key("z", true);
    expect(value("x1")).toBe("-8.05064");
  });

  it("shows local coordinates and the transform chain for nested artwork", () => {
    const initial = lockedRecord();
    initial.artwork.body = '<g transform="translate(1 1)"><rect x="-2.5" y="-1" width="4" height="5"/></g>';
    render(initial, true);
    hit("[data-svg-element]", 190, 200);
    pointer("pointermove", 220, 210);
    pointer("pointerup", 220, 210);
    expect(container.querySelector(".device-editor-note")?.textContent)
      .toContain("Local coordinates · translate(1 1) translate(3 1)");
    expect(container.querySelector<HTMLInputElement>('[aria-label="SVG x"]')?.value).toBe("-2.5");
  });
});
