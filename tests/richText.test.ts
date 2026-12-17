import { describe, expect, it } from "vitest";
import {
  componentLabelRuns,
  referenceFromRichTextRuns,
  richTextSpans,
  richTextRunsForReference,
} from "../src/core/richText";
import type { RichTextRun } from "../src/core/model";

describe("Reference rich text", () => {
  it("keeps explicit whole-label styling until rich formatting is supplied", () => {
    const layout = {
      offset: { x: 0, y: 0 }, hidden: false, fontWeight: 400, fontStyle: "italic",
    } as const;
    expect(componentLabelRuns("reference", "R1", layout)).toEqual([
      { text: "R1", script: "normal", bold: false, italic: true },
    ]);
    const richText = richTextRunsForReference("R1");
    expect(componentLabelRuns("reference", "R1", { ...layout, richText })).toEqual(richText);
  });

  it("resets the baseline across superscripts, subscripts and scaled plain text", () => {
    const spans = richTextSpans([
      { text: "A", script: "superscript", bold: false, italic: true },
      { text: "2", script: "subscript", bold: false, italic: false },
      { text: "V", script: "normal", bold: true, italic: false, fontSizeScale: 1.5 },
    ], 20);
    expect(spans.map(s => s.dy)).toEqual([-8.8, 17.6, -8.8]);
    expect(spans[0]?.fontSize).toBeCloseTo(15.2);
    expect(spans[2]).toMatchObject({ fontSize: 30, fontWeight: 700, fontStyle: "normal" });
  });

  it("keeps a multi-character Base independent from its Subscript", () => {
    const runs: RichTextRun[] = [
      { text: "XU", bold: true, italic: true, script: "normal" },
      { text: "TAIL", bold: true, italic: false, script: "subscript" },
    ];
    expect(referenceFromRichTextRuns(runs)).toBe("XU_TAIL");
    expect(richTextRunsForReference("XU_TAIL", runs)).toEqual(runs);
  });

  it("resolves rich runs from an unmatched ordinary Reference", () => {
    expect(richTextRunsForReference("NOTE")).toEqual([
      { text: "NOTE", bold: false, italic: false, script: "normal" },
    ]);
  });

  it("preserves run styling when the Reference text changes", () => {
    const runs = richTextRunsForReference("M1");
    const changed = richTextRunsForReference("M22", runs);
    expect(changed[0]).toMatchObject({
      text: "M",
      bold: true,
      italic: true,
      script: "normal",
    });
    expect(changed[1]).toMatchObject({
      text: "22",
      bold: true,
      italic: false,
      script: "subscript",
    });
  });
});
