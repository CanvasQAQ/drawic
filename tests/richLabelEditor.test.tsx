import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { RichLabelEditor } from "../src/renderer/components/RichLabelEditor";
import { DEFAULT_SERIF_FONT_STACK, NAME_BASE_FONT_SIZE } from "../src/core/labels";
import type { RichTextRun } from "../src/core/model";

describe("rich Name editor", () => {
  it("refreshes the editor and preview after an external renumber or undo", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    for (const reference of ["R1", "R42", "R1"]) {
      flushSync(() => root.render(<RichLabelEditor reference={reference} onCommit={vi.fn()} />));
      expect(container.querySelector(".rich-text-content")?.textContent).toBe(reference);
      expect(container.querySelector(".reference-parts-preview")?.textContent).toBe(reference);
    }
    root.unmount();
    container.remove();
  });

  it("renders independent multi-character Base and Subscript runs", () => {
    const runs: RichTextRun[] = [
      { text: "XU", bold: true, italic: true, script: "normal" },
      { text: "TAIL", bold: true, italic: false, script: "subscript" },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <RichLabelEditor
          reference="XU_TAIL"
          layout={{ hidden: false, offset: { x: 0, y: 0 }, richText: runs, fontSizeScale: 1.5 }}
          typography={{ family: "serif", scale: 2 }}
          onCommit={vi.fn()}
        />,
      ),
    );
    const editor = container.querySelector('[aria-label="Editable component Name"]')!;
    expect(editor.textContent).toBe("XUTAIL");
    expect(editor.querySelector("sub")?.textContent).toBe("TAIL");
    const preview = container.querySelector(".reference-parts-preview")!;
    expect(preview.getAttribute("viewBox")).toBe("0 0 660 144");
    expect(preview.querySelector("text")?.getAttribute("font-family")).toBe(DEFAULT_SERIF_FONT_STACK);
    expect(Number(preview.querySelector("text")?.getAttribute("font-size"))).toBeCloseTo(NAME_BASE_FONT_SIZE * 3);
    expect(
      container.querySelector('[aria-label="Subscript selected text"]'),
    ).not.toBeNull();
    root.unmount();
    container.remove();
  });

  it("commits formatting-only changes when focus leaves the editor", async () => {
    const onCommit = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <RichLabelEditor
          reference="Name"
          onCommit={onCommit}
        />,
      ),
    );
    const content = container.querySelector<HTMLElement>(
      '[aria-label="Editable component Name"]',
    )!;
    content.focus();
    const range = document.createRange();
    range.selectNodeContents(content);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    flushSync(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Bold selected text"]',
        )!
        .dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(content.querySelector("strong")?.textContent).toBe("Name");

    flushSync(() =>
      content.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }),
      ),
    );

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0]).toBe("Name");
    expect(onCommit.mock.calls[0]?.[1]).toEqual([
      { text: "Name", bold: true, italic: false, script: "normal" },
    ]);
    root.unmount();
    container.remove();
  });

  it("reports live changes and brackets one preview step per edit", async () => {
    const onChange = vi.fn();
    const onPreviewStart = vi.fn();
    const onPreviewEnd = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <RichLabelEditor
          reference="Name"
          onChange={onChange}
          onCommit={vi.fn()}
          onPreviewStart={onPreviewStart}
          onPreviewEnd={onPreviewEnd}
        />,
      ),
    );
    const content = container.querySelector<HTMLElement>(
      '[aria-label="Editable component Name"]',
    )!;
    content.focus();
    const range = document.createRange();
    range.selectNodeContents(content);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    flushSync(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Bold selected text"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onPreviewStart).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("Name");
    expect(onChange.mock.calls.at(-1)?.[1]).toEqual([
      { text: "Name", bold: true, italic: false, script: "normal" },
    ]);

    flushSync(() =>
      content.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }),
      ),
    );
    expect(onPreviewEnd).toHaveBeenCalledTimes(1);
    root.unmount();
    container.remove();
  });
});
