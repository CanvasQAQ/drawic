import React from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProjectText } from "../src/core/model";
import { App } from "../src/renderer/App";

function createBridge(): Window["drawic"] {
  const unsubscribe = (): void => undefined;
  return {
    platform: "linux",
    version: "test",
    openProject: vi.fn().mockResolvedValue(null),
    saveProject: vi.fn().mockResolvedValue({ canceled: true }),
    openRecentProject: vi.fn().mockResolvedValue(null),
    getRecentProjects: vi.fn().mockResolvedValue([]),
    exportSchematic: vi.fn().mockResolvedValue({ canceled: true }),
    importSpice: vi.fn().mockResolvedValue(null),
    saveSpice: vi.fn().mockResolvedValue({ canceled: true }),
    savePinAudit: vi.fn().mockResolvedValue({ canceled: true }),
    loadUserDeviceLibrary: vi.fn().mockResolvedValue(null),
    saveUserDeviceLibrary: vi.fn().mockResolvedValue(undefined),
    importDeviceLibrary: vi.fn().mockResolvedValue({ canceled: true }),
    exportDeviceLibrary: vi.fn().mockResolvedValue({ canceled: true }),
    checkpoint: vi.fn().mockResolvedValue(undefined),
    clearRecovery: vi.fn().mockResolvedValue(undefined),
    getRecovery: vi.fn().mockResolvedValue(null),
    getLaunchProject: vi.fn().mockResolvedValue(null),
    setDocumentDirty: vi.fn(),
    finishClose: vi.fn(),
    isWindowMaximized: vi.fn().mockResolvedValue(false),
    minimizeWindow: vi.fn(),
    toggleWindowMaximize: vi.fn(),
    closeWindow: vi.fn(),
    onCommand: vi.fn(() => unsubscribe),
    onProjectOpen: vi.fn(() => unsubscribe),
    onWindowMaximizedChange: vi.fn(() => unsubscribe),
  };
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

function pointerDown(element: Element): void {
  flushSync(() =>
    element.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0, buttons: 1 }),
    ),
  );
}

function canvasPointer(
  element: Element,
  type: "pointerdown" | "pointerup",
  clientX: number,
  clientY: number,
): void {
  flushSync(() =>
    element.dispatchEvent(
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

function pointerUp(element: Element): void {
  flushSync(() =>
    element.dispatchEvent(
      new MouseEvent("pointerup", { bubbles: true, button: 0 }),
    ),
  );
}

function fieldByLabel(container: HTMLElement, label: string): HTMLInputElement {
  const labelElement = Array.from(container.querySelectorAll("label")).find(
    (element) => element.textContent?.trim() === label,
  );
  return (labelElement as HTMLLabelElement | undefined)?.control as HTMLInputElement;
}

const wait = (milliseconds = 0): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("App workspace and preview history", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(window, "drawic", {
      configurable: true,
      value: createBridge(),
    });
    localStorage.clear();
    Object.assign(Element.prototype, {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    });
    Object.defineProperty(SVGSVGElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 800,
        bottom: 500,
        width: 800,
        height: 500,
        toJSON: () => ({}),
      }),
    });
    Object.defineProperty(SVGSVGElement.prototype, "createSVGPoint", {
      configurable: true,
      value: function createSVGPoint(this: SVGSVGElement) {
        return {
          x: 0,
          y: 0,
          matrixTransform() {
            return { x: this.x, y: this.y };
          },
        };
      },
    });
    Object.defineProperty(SVGSVGElement.prototype, "getScreenCTM", {
      configurable: true,
      value: () => ({ inverse: () => ({}) }),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() =>
      root.render(
        <React.StrictMode>
          <App />
        </React.StrictMode>,
      ),
    );
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    Reflect.deleteProperty(window, "drawic");
    document.documentElement.removeAttribute("data-theme");
  });

  function click(selector: string) {
    flushSync(() => container.querySelector<HTMLButtonElement>(selector)!.click());
  }

  function key(target: Element | Window, key: string) {
    flushSync(() => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  }

  function placeResistor() {
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search devices"]')!;
    search.focus();
    setInputValue(search, "resistor");
    key(search, "Enter");
    expect(container.querySelector(".canvas-context")?.textContent).toContain("Resistor");
    const canvas = container.querySelector(".schematic-canvas")!;
    canvasPointer(canvas, "pointerdown", 120, 100);
    canvasPointer(canvas, "pointerup", 120, 100);
    key(window, "Escape");
    return canvas;
  }

  it("places the ranked search result and commits quick edits before the canvas clears the selection", async () => {
    await wait();
    expect(container.querySelector(".window-titlebar .app-toolbar")).toBeTruthy();
    expect(container.querySelector(".status-bar .page-bar")).toBeTruthy();
    expect(container.querySelector(".status-bar .canvas-controls")).toBeTruthy();
    const canvas = placeResistor();
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search devices"]')!;
    setInputValue(search, "");
    expect(container.querySelector(".device-list h3")?.textContent).toBe("Recent");
    expect(container.querySelector(".symbol-tile .symbol-label")?.textContent).toBe("Resistor");
    const field = fieldByLabel(container, "Value");
    expect(field.value).toBe("1k");
    field.focus();
    setInputValue(field, "22k");
    canvasPointer(canvas, "pointerdown", 420, 240);
    canvasPointer(canvas, "pointerup", 420, 240);
    expect(container.querySelector(".canvas-context")).toBeNull();
    const node = container.querySelector(".component-node")!;
    canvasPointer(node, "pointerdown", 120, 100);
    canvasPointer(node, "pointerup", 120, 100);
    expect(fieldByLabel(container, "Value").value).toBe("22k");
    click('[aria-label="Undo"]');
    expect(fieldByLabel(container, "Value").value).toBe("1k");
    expect(container.querySelector(".window-unsaved")).toBeTruthy();
    click('[aria-label="Undo"]');
    expect(container.querySelector(".component-node")).toBeNull();
    expect(container.querySelector(".window-unsaved")).toBeNull();
  });

  it("cancels a draft with Escape and includes an active edit in Save", async () => {
    await wait();
    placeResistor();
    const field = fieldByLabel(container, "Value");
    field.focus();
    setInputValue(field, "3k");
    key(field, "Escape");
    expect(field.value).toBe("1k");
    field.focus();
    setInputValue(field, "4k");
    click('[aria-label="Save"]');
    const request = vi.mocked(window.drawic.saveProject).mock.calls[0]![0];
    expect(parseProjectText(request.content).pages[0]!.nodes[0]!.value).toBe("4k");
  });

  it("starts a wire from the selected ERC pin and clears it on a tool switch", async () => {
    await wait();
    placeResistor();
    expect(container.querySelector(".erc-trigger")?.textContent).toContain("2");
    click('[aria-label="Run ERC"]');
    click(".erc-panel li:nth-child(2) button");
    expect(container.querySelector(".diagnostic-pin")?.getAttribute("aria-label")).toBe("R1 pin 2");
    click(".canvas-context button");
    expect(container.querySelector(".wire-draft")).toBeTruthy();
    key(window, "v");
    key(window, "w");
    expect(container.querySelector(".wire-draft, .diagnostic-pin")).toBeNull();
  });

  it("duplicates the current selection with C and reverts the whole copy at once", async () => {
    await wait();
    selectPair();
    expect(container.querySelector(".canvas-context")?.textContent).toContain("2 selected");
    key(window, "c");
    expect(container.querySelectorAll(".component-node")).toHaveLength(4);
    key(window, "u");
    expect(container.querySelectorAll(".component-node")).toHaveLength(2);
  });

  function shortcut(key: string, target: Element | Window = window, meta = false) {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: !meta, metaKey: meta, bubbles: true, cancelable: true });
    flushSync(() => target.dispatchEvent(event));
    return event.defaultPrevented;
  }

  function selectPair() {
    const canvas = placeResistor();
    click(".symbol-tile");
    canvasPointer(canvas, "pointerdown", 250, 100);
    canvasPointer(canvas, "pointerup", 250, 100);
    key(window, "Escape");
    const first = container.querySelector(".component-node")!;
    flushSync(() => first.dispatchEvent(new MouseEvent("pointerdown", {
      bubbles: true, shiftKey: true, clientX: 120, clientY: 100, button: 0,
    })));
    canvasPointer(canvas, "pointerup", 120, 100);
    return canvas;
  }

  it("pastes a selection on a new page with one undo per placement and no change on Escape", async () => {
    await wait();
    const canvas = selectPair();
    expect(shortcut("c", window, true)).toBe(true);
    expect(container.querySelectorAll(".component-node")).toHaveLength(2);
    click(".page-add");
    const add = document.querySelector<HTMLButtonElement>('.modal-actions button[type="submit"]')!;
    flushSync(() => add.click());
    await wait();
    expect(container.querySelectorAll(".component-node")).toHaveLength(0);
    const search = container.querySelector('[aria-label="Search devices"]')!;
    expect(shortcut("v", search)).toBe(false);
    expect(container.querySelector(".circuit-preview")).toBeNull();
    for (const x of [301, 503]) {
      expect(shortcut("v")).toBe(true);
      const image = container.querySelector(".circuit-preview")!;
      expect(decodeURIComponent(image.getAttribute("href")!)).toContain("component-reference");
      canvasPointer(canvas, "pointerdown", x, 208);
      canvasPointer(canvas, "pointerup", x, 208);
      expect(container.querySelector(".circuit-preview")).toBeNull();
    }
    expect(container.querySelectorAll(".component-node")).toHaveLength(4);
    shortcut("v");
    key(window, "Escape");
    expect(container.querySelector(".circuit-preview")).toBeNull();
    key(window, "u");
    expect(container.querySelectorAll(".component-node")).toHaveLength(2);
    click('[aria-label="Save"]');
    const pages = parseProjectText(vi.mocked(window.drawic.saveProject).mock.calls.at(-1)![0].content).pages;
    expect(pages.map(page => page.nodes.length)).toEqual([2, 2]);
    expect(pages[1]!.nodes.map(node => node.y)).toEqual([210, 210]);
    expect(new Set(pages.flatMap(page => page.nodes.map(node => node.id))).size).toBe(4);
  });

  it("duplicates the entire selection on modifier-drag and accepts native clipboard events", async () => {
    await wait();
    const canvas = selectPair();
    const first = container.querySelector(".component-node")!;
    flushSync(() => first.dispatchEvent(new MouseEvent("pointerdown", {
      bubbles: true, metaKey: true, clientX: 120, clientY: 100, button: 0,
    })));
    expect(container.querySelector(".circuit-preview")).toBeTruthy();
    canvasPointer(canvas, "pointerup", 120, 200);
    expect(container.querySelectorAll(".component-node")).toHaveLength(4);
    flushSync(() => canvas.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true })));
    flushSync(() => canvas.dispatchEvent(new Event("paste", { bubbles: true, cancelable: true })));
    canvasPointer(canvas, "pointerdown", 300, 310);
    expect(container.querySelectorAll(".component-node")).toHaveLength(6);
  });

  it("keeps the preview active when a paste would put a conductor through another pin", async () => {
    await wait();
    const canvas = placeResistor();
    key(window, "w");
    for (const x of [200, 300]) {
      canvasPointer(canvas, "pointerdown", x, 150);
      canvasPointer(canvas, "pointerup", x, 150);
    }
    key(window, "Enter");
    key(window, "Escape");
    const wire = container.querySelector("[data-wire-id]")!;
    expect(wire).toBeTruthy();
    pointerDown(wire);
    pointerUp(wire);
    shortcut("c");
    shortcut("v");
    canvasPointer(canvas, "pointerdown", 120, 120);
    expect(container.querySelector(".paste-status.is-blocked")).toBeTruthy();
    expect(container.querySelectorAll(".wire-visible")).toHaveLength(1);
    canvasPointer(canvas, "pointerdown", 180, 220);
    expect(container.querySelector(".circuit-preview")).toBeNull();
    expect(container.querySelectorAll(".wire-visible")).toHaveLength(2);
  });

  it("uses the exact page preview SVG for export", async () => {
    await wait();
    placeResistor();
    click('[aria-label="Export"]');
    const preview = document.querySelector<HTMLImageElement>(".export-preview")!;
    const svg = decodeURIComponent(preview.src.slice(preview.src.indexOf(",") + 1));
    expect(svg).toContain('class="component-reference"');
    const button = [...document.querySelectorAll<HTMLButtonElement>(".export-formats button")].find(item => item.textContent === "SVG")!;
    flushSync(() => button.click());
    expect(window.drawic.exportSchematic).toHaveBeenCalledWith(expect.objectContaining({ kind: "svg", svg }));
  });

  it("keeps a multi-step slider drag to one undo step", async () => {
    await wait();

    expect(container.querySelector(".properties-panel")).toBeNull();
    flushSync(() => container.querySelector<HTMLButtonElement>('[aria-label="Show properties"]')!.click());
    const slider = fieldByLabel(container, "Component label scale");
    expect(slider.value).toBe("1");

    pointerDown(slider);
    for (const value of ["1.05", "1.1", "1.15"]) {
      setInputValue(slider, value);
      await wait();
    }
    expect(fieldByLabel(container, "Component label scale").value).toBe("1.15");

    // Releasing outside the range input must still close the preview.
    pointerUp(document.body);
    await wait();

    const undo = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Undo"]',
    )!;
    expect(undo.disabled).toBe(false);
    flushSync(() =>
      undo.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await wait();

    expect(fieldByLabel(container, "Component label scale").value).toBe("1");
  });

  it("switches from the Text tool to Select after finishing a new text", async () => {
    await wait();

    const textTool = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Text"]',
    )!;
    flushSync(() =>
      textTool.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await wait();

    const svg = container.querySelector<SVGSVGElement>(
      "svg.schematic-canvas",
    )!;
    canvasPointer(svg, "pointerdown", 400, 300);
    canvasPointer(svg, "pointerup", 400, 300);
    await wait(80);

    expect(
      container.querySelector('[aria-label="Editable text annotation"]'),
    ).not.toBeNull();
    expect(textTool.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".annotation-text")).toHaveLength(1);

    canvasPointer(svg, "pointerdown", 600, 420);
    await wait(80);

    expect(container.querySelector('[aria-label="Select"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".annotation-text")).toHaveLength(1);
  });
});
