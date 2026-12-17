import React from "react";
import { flushSync } from "react-dom";
import { createThemedRoot as createRoot } from "./themedRoot";
import { describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { loadDeviceLibrary, parseDeviceLibrary, type DeviceSymbol } from "../src/core/library";
import raw from "../src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json";
import { LibraryPanel } from "../src/renderer/components/LibraryPanel";
import { testLibrary } from "./fixtures";

function renderPanel(symbols: readonly DeviceSymbol[], onManageDevices = vi.fn()) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <LibraryPanel
        symbols={symbols}
        selectedSymbolId={null}
        onSelect={vi.fn()}
        onCollapse={vi.fn()}
        onManageDevices={onManageDevices}
      />,
    ),
  );
  return { container, root, onManageDevices };
}

describe("device library appearance", () => {
  it("leaves symbol ink to the active theme instead of embedding a light-only color", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <LibraryPanel
          symbols={testLibrary as unknown as readonly DeviceSymbol[]}
          selectedSymbolId={testLibrary[0]!.id}
          onSelect={vi.fn()}
          onCollapse={vi.fn()}
        />,
      ),
    );

    const preview = container.querySelector<SVGElement>(".symbol-preview")!;
    expect(preview.getAttribute("style")).toBeNull();
    expect(preview.getAttribute("class")).toBe("symbol-preview");
    expect(container.textContent).not.toContain("PLACING");
    root.unmount();
    container.remove();
  });

  it("offers the AC source in Common and finds its waveform by either localized or SPICE keywords", () => {
    const { container, root } = renderPanel(loadDeviceLibrary(parseDeviceLibrary(raw)).symbols);
    const source = () => container.querySelector('[aria-label="AC Voltage Source"]');
    expect(source()?.querySelector("svg path")?.getAttribute("d")).toContain("C");
    expect(source()?.previousElementSibling?.textContent).toContain("Voltage Source");
    expect(source()?.closest(".device-list")?.querySelector("h3")?.textContent).toBe("Common");
    for (const value of ["交流源", "VAC", "正弦波"]) {
      fireEvent.change(container.querySelector("input")!, { target: { value } });
      expect(container.querySelector(".symbol-tile")).toBe(source());
      expect(source()).toBeTruthy();
    }
    root.unmount();
    container.remove();
  });

  it("filters by source and opens the device manager", () => {
    const symbols = [
      { ...testLibrary[0]!, libraryId: "drawic-built-in" },
      {
        ...testLibrary[1]!,
        id: "custom-a",
        label: "Custom A",
        libraryId: "drawic-user",
        palette: true,
      },
      {
        ...testLibrary[2]!,
        id: "custom-b",
        label: "Project B",
        libraryId: "drawic-embedded",
        palette: true,
      },
    ] as unknown as DeviceSymbol[];
    const { container, root, onManageDevices } = renderPanel(symbols);

    flushSync(() =>
      (
        [...container.querySelectorAll("button")].find((button) =>
          button.textContent?.includes("Manage devices"),
        ) as HTMLButtonElement
      ).click(),
    );
    expect(onManageDevices).toHaveBeenCalledTimes(1);

    expect(container.querySelector('[aria-label="Source"]')).toBeNull();
    flushSync(() => container.querySelector<HTMLButtonElement>('[aria-label="Device filters"]')!.click());
    flushSync(() => container.querySelector<HTMLButtonElement>('[aria-label="Source"]')!.click());
    flushSync(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes("Custom"))!.click());
    expect(container.textContent).toContain("Custom A");
    expect(container.textContent).not.toContain("Project B");
    root.unmount();
    container.remove();
  });
});
