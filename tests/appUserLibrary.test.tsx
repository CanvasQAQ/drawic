import React from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDeviceLibraryFile } from "../src/core/deviceLibraryRegistry";
import { addComponent } from "../src/core/editor";
import {
  loadDeviceLibrary,
  parseDeviceLibraryText,
  serializeDeviceLibraryFile,
  type DeviceLibraryRecord,
} from "../src/core/library";
import { createDocument, parseProjectText, serializeProject } from "../src/core/model";
import { App } from "../src/renderer/App";

const customDevice: DeviceLibraryRecord = {
  id: "custom-a",
  title: "Custom A",
  category: "custom",
  keywords: ["custom"],
  electrical: true,
  palette: true,
  frame: { x: -10, y: -10, width: 20, height: 20 },
  artwork: {
    type: "svg",
    viewBox: "0 0 20 20",
    body: '<path d="M -10 0 L 10 0" fill="none" stroke="currentColor"/>',
    source: "custom-a.svg",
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
  ],
  labelAnchors: {
    reference: { x: 10, y: -6, anchor: "start" },
    value: { x: 10, y: 6, anchor: "start" },
  },
  spice: { prefix: "X", defaultValue: "", supported: false },
  metadata: { sourceCollection: "user", sourceRevision: null },
};

function userLibraryText(): string {
  return serializeDeviceLibraryFile(
    buildDeviceLibraryFile({
      id: "drawic-user",
      title: "Custom devices",
      collection: "user",
      devices: [customDevice],
    }),
  );
}

function createBridge(content: string | null): Window["drawic"] {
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
    loadUserDeviceLibrary: vi.fn().mockResolvedValue(content),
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

describe("App user device library", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(window, "drawic", {
      configurable: true,
      value: createBridge(userLibraryText()),
    });
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => root.render(<App />));
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    Reflect.deleteProperty(window, "drawic");
    document.documentElement.removeAttribute("data-theme");
  });

  it("merges the user library into the palette at startup", async () => {
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Custom A"),
    );
    expect(container.textContent).toContain("Resistor");
  });

  it("opens the device manager from the palette", async () => {
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Custom A"),
    );
    const manage = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Manage devices"),
    ) as HTMLButtonElement | undefined;
    expect(manage).toBeTruthy();
    flushSync(() => manage!.click());
    expect(container.querySelector(".device-library-screen")).not.toBeNull();

    const customTab = [
      ...container.querySelectorAll(".device-library-tabs button"),
    ].find((button) => button.textContent?.includes("Custom")) as
      | HTMLButtonElement
      | undefined;
    flushSync(() => customTab!.click());
    expect(container.textContent).toContain("Custom A");
    expect(container.textContent).toContain("Save library");
  });

  it("persists only the active device immediately on native Save, without a second write on close", async () => {
    const bridge = window.drawic;
    await vi.waitFor(() => expect(container.textContent).toContain("Custom A"));
    const click = (selector: string) => flushSync(() =>
      (container.querySelector(selector) as HTMLButtonElement).click(),
    );
    click(".library-manage");
    click(".catalog-card button");
    const command = (name: import("../src/shared/bridge").AppCommand) =>
      flushSync(() => vi.mocked(bridge.onCommand).mock.calls.at(-1)![0](name));
    const title = [...container.querySelectorAll("label")].find(label => label.textContent?.trim() === "Title")!.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(title,"Bench device");
      title.dispatchEvent(new Event("input",{bubbles:true}));
    });
    expect(bridge.setDocumentDirty).toHaveBeenLastCalledWith(true);
    command("save-project");
    expect(bridge.saveProject).not.toHaveBeenCalled();
    expect(bridge.saveUserDeviceLibrary).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(bridge.setDocumentDirty).toHaveBeenLastCalledWith(false));
    command("save-project-before-close");
    await vi.waitFor(() => expect(bridge.finishClose).toHaveBeenCalledOnce());
    expect(bridge.saveUserDeviceLibrary).toHaveBeenCalledOnce();
    const saved = vi.mocked(bridge.saveUserDeviceLibrary).mock.calls[0]![0].content;
    expect(parseDeviceLibraryText(saved).devices.some(d => d.title === "Bench device")).toBe(true);
  });

  it("keeps the edit and current filter through save failure, retry, return and placement", async () => {
    await vi.waitFor(() => expect(container.textContent).toContain("Custom A"));
    const click = (selector: string) => flushSync(() =>
      (container.querySelector(selector) as HTMLButtonElement).click());
    click(".library-manage");
    click(".device-library-tabs button:last-child");
    const search = container.querySelector(".custom-filter input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(search,"custom a");
      search.dispatchEvent(new Event("input", {bubbles:true}));
    });
    click(".custom-record .custom-buttons button");
    const state = () => container.querySelector(".device-editor-save-state")?.textContent;
    expect(state()).toBe("Saved");
    click(".editor-pin-index button");
    const input = [...container.querySelectorAll("label")].find(el => el.textContent?.trim() === "Name")!.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"Sense");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    expect(state()).toBe("Unsaved changes");
    vi.mocked(window.drawic.saveUserDeviceLibrary).mockRejectedValueOnce(new Error("Write failed"));
    click(".device-draft-button");
    await vi.waitFor(() => expect(state()).toBe("Save failed"));
    expect(container.querySelector(".editor-pin-index")?.textContent).toContain("Sense");
    const exportCopy = [...container.querySelectorAll("button")].find(el => el.textContent === "Export copy")!;
    flushSync(() => exportCopy.click());
    expect(window.drawic.exportDeviceLibrary).toHaveBeenCalledOnce();
    const backup = vi.mocked(window.drawic.exportDeviceLibrary).mock.calls[0]![0].content;
    expect(parseDeviceLibraryText(backup).devices[0]!.pins[0]!.name).toBe("Sense");
    click(".device-draft-button");
    await vi.waitFor(() => expect(state()).toBe("Saved"));
    const last = vi.mocked(window.drawic.saveUserDeviceLibrary).mock.calls.at(-1)![0].content;
    expect(parseDeviceLibraryText(last).devices[0]!.pins[0]!.name).toBe("Sense");
    click(".device-editor-back");
    expect(container.querySelector<HTMLInputElement>(".custom-filter input")?.value).toBe("custom a");
    expect(container.querySelector(".custom-record.is-current")).toBeTruthy();
    click(".custom-record .custom-buttons button:nth-child(2)");
    expect(container.querySelector(".device-library-screen")).toBeNull();
    expect(container.querySelector(".canvas-context")?.textContent).toContain("Custom A");
  });

  it("leaves the original library intact after a failed clone save followed by discard", async () => {
    await vi.waitFor(() => expect(container.textContent).toContain("Custom A"));
    const click = (selector: string) => flushSync(() =>
      document.querySelector<HTMLButtonElement>(selector)!.click());
    click(".library-manage");
    click('[data-device-id="resistor"] button');
    vi.mocked(window.drawic.saveUserDeviceLibrary).mockRejectedValueOnce(new Error("Write failed"));
    click(".device-draft-button");
    await vi.waitFor(() => expect(container.querySelector(".device-editor-save-state")?.textContent).toBe("Save failed"));
    click(".device-editor-back");
    click(".device-editor-leave-dialog .modal-actions button:nth-child(2)");
    click(".device-library-tabs button:last-child");
    expect(container.querySelectorAll(".custom-record")).toHaveLength(1);
    expect(container.querySelector(".custom-record")?.textContent).toContain("Custom A");
    expect(window.drawic.setDocumentDirty).toHaveBeenLastCalledWith(false);
  });

  it("blocks write after a failed load until a successful retry", async () => {
    root.unmount();
    const bridge = createBridge("{");
    Object.defineProperty(window, "drawic", { configurable: true, value: bridge });
    root = createRoot(container);
    flushSync(() => root.render(<App />));
    flushSync(() => container.querySelector<HTMLButtonElement>(".library-manage")!.click());
    await vi.waitFor(() => expect(container.textContent).toContain("Saving is disabled"));
    flushSync(() => vi.mocked(bridge.onCommand).mock.calls.at(-1)![0]("save-project"));
    expect(bridge.saveUserDeviceLibrary).not.toHaveBeenCalled();
    expect(bridge.saveProject).not.toHaveBeenCalled();
    vi.mocked(bridge.loadUserDeviceLibrary).mockResolvedValue(userLibraryText());
    flushSync(() => container.querySelector<HTMLButtonElement>(".library-unavailable button:last-child")!.click());
    await vi.waitFor(() => expect(container.querySelector(".device-catalog")?.textContent).toContain("Custom A"));
    expect(bridge.saveUserDeviceLibrary).not.toHaveBeenCalled();
  });

  it("does not silently persist a pending duplicate when saving another device", async () => {
    await vi.waitFor(() => expect(container.textContent).toContain("Custom A"));
    const click = (selector: string) => flushSync(() =>
      container.querySelector<HTMLButtonElement>(selector)!.click());
    click(".library-manage");
    click(".device-library-tabs button:last-child");
    click(".custom-record .custom-buttons button:nth-child(3)");
    expect(container.querySelectorAll(".custom-record")).toHaveLength(2);
    click(".device-library-tabs button:first-child");
    click('[data-device-id="resistor"] button');
    click(".device-draft-button");
    await vi.waitFor(() => expect(container.querySelector(".device-editor-save-state")?.textContent).toBe("Saved"));
    const saved = vi.mocked(window.drawic.saveUserDeviceLibrary).mock.calls[0]![0].content;
    expect(parseDeviceLibraryText(saved).devices.map(d => d.title)).toEqual(["Custom A", "Resistor (custom)"]);
    click(".device-editor-back");
    expect(container.querySelectorAll(".custom-record")).toHaveLength(3);
    expect(container.querySelector(".custom-save")?.textContent).toContain("Unsaved library changes");
  });

  it("protects the first custom placement from library edits until an explicit undoable refresh", async () => {
    await vi.waitFor(() => expect(container.textContent).toContain("Custom A"));
    const click = (selector: string) => flushSync(() =>
      document.querySelector<HTMLButtonElement>(selector)!.click());
    const command = (name: import("../src/shared/bridge").AppCommand) =>
      flushSync(() => vi.mocked(window.drawic.onCommand).mock.calls.at(-1)![0](name));
    click(".library-manage");
    click(".device-library-tabs button:last-child");
    click(".custom-record .custom-buttons button:nth-child(2)");
    const canvas = container.querySelector(".schematic-canvas")!;
    Object.defineProperty(canvas, "getScreenCTM", { value: () => ({inverse: () => ({})}) });
    Object.defineProperty(canvas, "createSVGPoint", {
      value: () => ({x:0,y:0,matrixTransform: () => ({x:100,y:100})}),
    });
    flushSync(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles:true, button:0 })));
    flushSync(() => window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"})));
    expect(container.querySelector(".component-node")).toBeTruthy();
    click(".library-manage");
    click(".device-library-tabs button:last-child");
    click(".custom-record .custom-buttons button");
    const title = [...container.querySelectorAll("label")].find(label => label.textContent?.trim() === "Title")!.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(title,"Revised");
      title.dispatchEvent(new Event("input",{bubbles:true}));
    });
    click(".device-draft-button");
    await vi.waitFor(() => expect(container.querySelector(".device-editor-save-state")?.textContent).toBe("Saved"));
    click(".device-editor-back");
    click(".custom-save button");
    expect(document.body.textContent).toContain("1 instance on 1 page");
    click('[role="alertdialog"] button:last-child');
    click('[aria-label="Close device library"]');
    const savedTitle = () => {
      command("save-project");
      const saved = vi.mocked(window.drawic.saveProject).mock.calls.at(-1)![0].content;
      return parseProjectText(saved).embeddedLibrary?.devices[0]?.title;
    };
    expect(savedTitle()).toBe("Revised");
    command("undo");
    expect(savedTitle()).toBe("Custom A");
  });

  it("keeps the embedded device snapshot in memory after saving a project", async () => {
    const user = loadDeviceLibrary(parseDeviceLibraryText(userLibraryText()));
    const initial = createDocument({ id: "project", pageId: "page", now: "2026-11-01T00:00:00.000Z" });
    const document = addComponent(initial, "page", {
      id: "node",
      symbol: user.byId.get("custom-a")!,
      reference: "X1",
      point: { x: 0, y: 0 },
      library: user.symbols,
      now: "2026-11-01T00:00:00.000Z",
    });
    const bridge = createBridge(userLibraryText());
    vi.mocked(bridge.getLaunchProject).mockResolvedValue({
      path: "/tmp/project.drawic.json",
      content: serializeProject(document),
    });
    vi.mocked(bridge.saveProject).mockResolvedValue({
      canceled: false,
      path: "/tmp/project.drawic.json",
    });
    root.unmount();
    Object.defineProperty(window, "drawic", { configurable: true, value: bridge });
    root = createRoot(container);
    flushSync(() => root.render(<App />));

    await vi.waitFor(() => {
      expect(container.querySelector(".component-node")).not.toBeNull();
      expect(container.textContent).toContain("Custom A");
    });
    flushSync(() =>
      (container.querySelector('[aria-label="Save"]') as HTMLButtonElement).click(),
    );
    await vi.waitFor(() => expect(bridge.saveProject).toHaveBeenCalledOnce());
    const request = vi.mocked(bridge.saveProject).mock.calls[0]![0];
    expect(parseProjectText(request.content).embeddedLibrary?.devices[0]?.id).toBe("custom-a");
    await vi.waitFor(() => expect(bridge.clearRecovery).toHaveBeenCalledWith(document.id));
    expect(container.querySelector('[aria-label="Unsaved changes"]')).toBeNull();
    expect(bridge.setDocumentDirty).toHaveBeenLastCalledWith(false);
    flushSync(() =>
      (container.querySelector(".library-manage") as HTMLButtonElement).click(),
    );
    expect(container.querySelector(".device-catalog")?.textContent).toContain("This project");
  });
});
