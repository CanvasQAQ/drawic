import {
  SUBSCRIPT_BASELINE_DROP,
  SUBSCRIPT_HORIZONTAL_GAP,
  SUBSCRIPT_SCALE,
  parseReferenceAppearance,
} from "./labels";
import type { ComponentNode, NodeLabelKind, NodeLabelLayout, RichTextRun } from "./model";
import { richTextRunsEqual } from "./textRuns";

function standardReferenceRuns(reference: string): RichTextRun[] {
  return parseReferenceAppearance(reference).map((segment) => ({
    text: segment.text,
    bold: segment.role !== "plain",
    italic: segment.role === "base",
    script:
      segment.role === "subscript"
        ? "subscript"
        : "normal",
  }));
}

function referenceSeparator(
  base: string,
  suffix: string,
): string {
  if (!suffix) {
    return base;
  }
  if (
    (/^(?:XU|OA)$/.test(base) && /^\d+$/.test(suffix)) ||
    /^\d+$/.test(suffix) ||
    /^\p{Script=Greek}/u.test(base) ||
    base.endsWith("_") ||
    suffix.startsWith("_")
  ) {
    return `${base}${suffix}`;
  }
  return `${base}_${suffix}`;
}

export function referenceFromRichTextRuns(
  runs: readonly RichTextRun[],
): string {
  if (runs.length === 0) {
    return "";
  }
  const first = runs[0]!;
  const suffixRuns = runs.slice(1);
  if (
    first.script === "normal" &&
    suffixRuns.length > 0 &&
    suffixRuns.every((run) => run.script === "subscript")
  ) {
    return referenceSeparator(
      first.text,
      suffixRuns.map((run) => run.text).join(""),
    );
  }
  return runs.map((run) => run.text).join("");
}

export function richTextRunsForReference(
  reference: string,
  stored?: readonly RichTextRun[],
): RichTextRun[] {
  if (stored && stored.length > 0 && referenceFromRichTextRuns(stored) === reference) {
    return stored.map((run) => ({ ...run }));
  }
  const defaults = standardReferenceRuns(reference);
  if (!stored || stored.length === 0) {
    return defaults;
  }
  return applyReferenceFormatting(defaults, stored);
}

function applyReferenceFormatting(defaults: RichTextRun[], stored: readonly RichTextRun[]) {
  return defaults.map((run, index) => {
    const previous =
      stored[index] ??
      stored.find((candidate) => candidate.script === run.script);
    return previous
      ? {
          ...run,
          bold: previous.bold,
          italic: previous.italic,
          ...(previous.color ? { color: previous.color } : {}),
          ...(previous.fontSizeScale
            ? { fontSizeScale: previous.fontSizeScale }
            : {}),
        }
      : run;
  });
}

const INDEXED_REFERENCE = /^([A-Za-z]+)(\d+)$/;

// Keep the legacy parser unchanged for older documents. Store runs only if it
// would leave an indexed Name plain (GND1) or split the prefix early (VDD1).
function indexedReferenceOverride(reference: string): RichTextRun[] | undefined {
  const match = INDEXED_REFERENCE.exec(reference);
  if (!match || parseReferenceAppearance(reference)[0]?.text === match[1]) {
    return undefined;
  }
  return [
    { text: match[1]!, bold: true, italic: true, script: "normal" },
    { text: match[2]!, bold: true, italic: false, script: "subscript" },
  ];
}

function hasWholeLabelFormatting(layout?: NodeLabelLayout) {
  return layout?.fontWeight !== undefined ||
    layout?.fontStyle !== undefined || layout?.script !== undefined;
}

export function defaultReferenceLayout(layout: NodeLabelLayout, reference: string) {
  const richText = indexedReferenceOverride(reference);
  return richText ? { ...layout, richText } : layout;
}

function renamedReferenceRuns(reference: string, stored: RichTextRun[]): RichTextRun[] {
  if (stored.length === 1) return [{ ...stored[0]!, text: reference }];
  const match = INDEXED_REFERENCE.exec(reference);
  if (match && stored.length === 2 && /^\d+$/.test(stored[1]!.text)) {
    // A user may have chosen a superscript or upright digits instead.
    return [{ ...stored[0]!, text: match[1]! }, { ...stored[1]!, text: match[2]! }];
  }
  const defaults = indexedReferenceOverride(reference) ?? standardReferenceRuns(reference);
  return applyReferenceFormatting(defaults, stored);
}

/** Update the persisted text too when a plain field or a copy renumbers a Name. */
export function withComponentReference(node: ComponentNode, reference: string): ComponentNode {
  if (node.reference === reference) return node;
  const current = node.labelLayout?.reference;
  if (!current) return { ...node, reference };
  const { richText, ...base } = current;
  let layout: NodeLabelLayout = base;
  if (richText?.length && !richTextRunsEqual(richText, indexedReferenceOverride(node.reference) ?? [])) {
    if (reference) layout.richText = renamedReferenceRuns(reference, richText);
  } else if (!hasWholeLabelFormatting(base)) {
    layout = defaultReferenceLayout(base, reference);
  }
  return { ...node, reference, labelLayout: { ...node.labelLayout, reference: layout } };
}

/** Keep legacy whole-label formatting when opening a label in the run editor. */
export function componentLabelRuns(
  kind: NodeLabelKind,
  text: string,
  layout?: NodeLabelLayout,
): RichTextRun[] {
  if (kind === "reference" && (layout?.richText || !hasWholeLabelFormatting(layout))) {
    return richTextRunsForReference(text, layout?.richText);
  }
  return [{
    text,
    bold: layout?.fontWeight === 700,
    italic: layout?.fontStyle === "italic",
    script: layout?.script ?? "normal",
  }];
}

/** Match SVG's relative baseline offsets in both the canvas and file export. */
export function richTextSpans(runs: readonly RichTextRun[], baseFontSize: number) {
  let baseline = 0;
  return runs.map((run, index) => {
    const metrics = richTextRunMetrics(run, baseFontSize);
    const dy = metrics.dy - baseline;
    baseline = metrics.dy;
    return {
      text: run.text,
      role: run.script === "normal" ? (index === 0 ? "base" : "plain") : run.script,
      fontWeight: run.bold ? 700 : 400,
      fontStyle: run.italic ? "italic" : "normal",
      fontSize: metrics.fontSize,
      color: run.color,
      dx: metrics.dx,
      dy,
    } as const;
  });
}

export function richTextRunMetrics(
  run: RichTextRun,
  baseFontSize: number,
): {
  fontSize: number;
  dy: number;
  dx: number;
} {
  const fontSize = baseFontSize * (run.fontSizeScale ?? 1);
  const script =
    run.script === "subscript"
      ? "subscript"
      : run.script === "superscript"
        ? "superscript"
        : "normal";
  return {
    fontSize:
      script === "normal"
        ? fontSize
        : fontSize * SUBSCRIPT_SCALE,
    dy:
      script === "subscript"
        ? fontSize * SUBSCRIPT_BASELINE_DROP
        : script === "superscript"
          ? -fontSize * SUBSCRIPT_BASELINE_DROP
          : 0,
    dx:
      script === "normal"
        ? 0
        : fontSize * SUBSCRIPT_HORIZONTAL_GAP,
  };
}
