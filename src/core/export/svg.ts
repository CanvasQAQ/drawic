import {
  nodeBounds,
  nodeLabelVisible,
  symbolLabelPosition,
  symbolTransform,
} from "../geometry";
import {
  allJunctions,
  allWires,
  DEFAULT_ANNOTATION_TEXT_COLOR,
  DEFAULT_NET_LABEL_COLOR,
  DEFAULT_NOTE_FILL,
  DEFAULT_NOTE_FILL_OPACITY,
  DEFAULT_NOTE_STROKE,
  DEFAULT_NOTE_STROKE_WIDTH,
  DEFAULT_NOTE_TEXT_COLOR,
  DEFAULT_SHAPE_FILL,
  DEFAULT_SHAPE_STROKE,
  DEFAULT_SHAPE_STROKE_WIDTH,
  DEFAULT_SHAPE_TEXT_ALIGN,
  DEFAULT_SHAPE_TEXT_COLOR,
  DEFAULT_SHAPE_TEXT_SIZE,
  type DocumentTypography,
  type DrawingPage,
  type NodeLabelKind,
  type RichTextRun,
  type SymbolDefinition,
} from "../model";
import { buildConnectivity } from "../connectivity";
import { resolveWirePoints } from "../wireMotion";
import { wireHops, wireOverlaps, wirePathData } from "../wireHops";
import {
  NOTE_PADDING,
  NOTE_TEXT_TOP,
  clampNoteTextOffset,
  layoutNoteRichText,
} from "../noteText";
import {
  annotationTextRuns,
  shapeTextRuns,
  splitRichTextRunsByLine,
} from "../textRuns";
import { resolvePaintOrder } from "../zOrder";
import { componentLabelStyle, DEFAULT_TYPOGRAPHY, fontStack } from "../labels";
import { componentLabelRuns, richTextSpans } from "../richText";

export interface SvgExportOptions {
  includeBackground?: boolean;
  typography?: DocumentTypography;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function numberOf(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function richTextTspansMarkup(
  runs: readonly RichTextRun[],
  baseFontSize: number,
): string {
  return richTextSpans(runs, baseFontSize)
    .map((span) => {
      const dx = span.dx ? ` dx="${numberOf(span.dx)}"` : "";
      const dy = span.dy ? ` dy="${numberOf(span.dy)}"` : "";
      const color = span.color ? ` fill="${xmlEscape(span.color)}"` : "";
      return `<tspan data-rich-role="${span.role}" font-weight="${span.fontWeight}" font-style="${span.fontStyle}" font-size="${numberOf(span.fontSize)}"${dx}${dy}${color}>${xmlEscape(span.text)}</tspan>`;
    })
    .join("");
}

function rotatePointAround(
  point: { x: number; y: number },
  origin: { x: number; y: number },
  rotation: number,
): { x: number; y: number } {
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  switch (rotation) {
    case 90:
      return { x: origin.x - y, y: origin.y + x };
    case 180:
      return { x: origin.x - x, y: origin.y - y };
    case 270:
      return { x: origin.x + y, y: origin.y - x };
    default:
      return point;
  }
}

function componentLabelMarkup(
  kind: NodeLabelKind,
  node: DrawingPage["nodes"][number],
  symbol: SymbolDefinition,
  typography: DocumentTypography,
): string {
  if (
    (kind === "reference" && symbol.referenceLabel === false) ||
    !node[kind].trim() ||
    !nodeLabelVisible(node, kind)
  ) {
    return "";
  }
  const label = symbolLabelPosition(node, symbol, kind);
  const layout = node.labelLayout?.[kind];
  const { fontSize, fontFamily, color } = componentLabelStyle(kind, layout, typography);
  const tspans = richTextTspansMarkup(componentLabelRuns(kind, node[kind], layout), fontSize);
  return `    <text class="component-${kind}" data-label-kind="${kind}" data-label-placement="${layout?.placement ?? "legacy"}" x="${numberOf(label.point.x)}" y="${numberOf(label.point.y)}" text-anchor="${label.anchor}" fill="${xmlEscape(color)}" font-family="${xmlEscape(fontFamily)}" font-size="${numberOf(fontSize)}" style="font-synthesis:style weight">${tspans}</text>`;
}

export function buildSchematicSvg(
  page: DrawingPage,
  library: readonly SymbolDefinition[],
  options: SvgExportOptions = {},
): string {
  return buildSchematicImage(page, library, options).svg;
}

export function buildSchematicImage(
  page: DrawingPage,
  library: readonly SymbolDefinition[],
  options: SvgExportOptions = {},
) {
  const symbols = new Map(library.map((symbol) => [symbol.id, symbol]));
  const typography = options.typography ?? DEFAULT_TYPOGRAPHY;
  const fontFamily = xmlEscape(fontStack(typography));
  const connectivity = buildConnectivity(page, library);
  const hopPositions = wireHops(connectivity);
  const overlapRanges = wireOverlaps(connectivity);
  const netColorById = new Map(
    page.nets.map((net) => [net.id, net.color] as const),
  );
  const bounds = page.nodes
    .map((node) => {
      const symbol = symbols.get(node.symbolId);
      return symbol ? nodeBounds(node, symbol) : null;
    })
    .filter((value): value is { minX: number; minY: number; maxX: number; maxY: number } => value !== null);

  const allPoints = [
    ...allWires(page).flatMap(
      ({ wire }) => resolveWirePoints(page, library, wire) ?? [],
    ),
    ...allJunctions(page).map(({ junction }) => junction.point),
    ...page.annotations.flatMap((annotation) => {
      const lines = annotation.text.split(/\r?\n/);
      const width =
        Math.max(1, ...lines.map((line) => line.length)) * annotation.size * 0.62;
      const height = Math.max(1, lines.length) * annotation.size * 1.2;
      const origin = { x: annotation.x, y: annotation.y };
      const corners = [
        { x: annotation.x, y: annotation.y },
        { x: annotation.x + width, y: annotation.y },
        { x: annotation.x + width, y: annotation.y - height },
        { x: annotation.x, y: annotation.y - height },
      ];
      return corners.map((corner) =>
        rotatePointAround(corner, origin, annotation.rotation ?? 0),
      );
    }),
    ...page.shapes.flatMap((shape) => [
      { x: shape.x, y: shape.y },
      { x: shape.x + shape.width, y: shape.y + shape.height },
    ]),
  ];
  const minX = Math.min(
    0,
    ...bounds.map((box) => box.minX),
    ...allPoints.map((point) => point.x),
  ) - 48;
  const minY = Math.min(
    0,
    ...bounds.map((box) => box.minY),
    ...allPoints.map((point) => point.y),
  ) - 48;
  const maxX = Math.max(
    800,
    ...bounds.map((box) => box.maxX),
    ...allPoints.map((point) => point.x),
  ) + 48;
  const maxY = Math.max(
    500,
    ...bounds.map((box) => box.maxY),
    ...allPoints.map((point) => point.y),
  ) + 48;
  const width = maxX - minX;
  const height = maxY - minY;

  const wireMarkupById = new Map<string, string>();
  for (const { net, wire } of allWires(page)) {
    const points = resolveWirePoints(page, library, wire);
    if (!points) {
      continue;
    }
    wireMarkupById.set(
      wire.id,
      `    <path class="wire" d="${wirePathData(points, hopPositions.get(wire.id), overlapRanges.get(wire.id))}" fill="none" stroke="${xmlEscape(net.color ?? "#1a2833")}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  const nodeMarkupById = new Map<string, string>(
    page.nodes.flatMap((node) => {
      const symbol = symbols.get(node.symbolId);
      if (!symbol) {
        return [];
      }
      return [
        [
          node.id,
          [
            `    <g class="component" data-symbol="${xmlEscape(symbol.id)}" font-family="${fontFamily}" transform="${symbolTransform(node, symbol)}">`,
            `      ${symbol.svgBody.trim()}`,
            `    </g>`,
            componentLabelMarkup("reference", node, symbol, typography),
            componentLabelMarkup("value", node, symbol, typography),
          ]
            .filter(Boolean)
            .join("\n"),
        ] as const,
      ];
    }),
  );

  const annotationMarkupById = new Map<string, string>(
    page.annotations.map((annotation) => {
      const isNet = annotation.kind === "net";
      const color = isNet
        ? (annotation.netId ? netColorById.get(annotation.netId) : undefined) ??
          annotation.color ??
          DEFAULT_NET_LABEL_COLOR
        : annotation.color ?? DEFAULT_ANNOTATION_TEXT_COLOR;
      const weight = isNet || annotation.bold ? 700 : 400;
      const italic = annotation.italic ? ' font-style="italic"' : "";
      const align = annotation.align ?? "start";
      const rotation = annotation.rotation ?? 0;
      const transform =
        rotation === 0
          ? ""
          : ` transform="rotate(${rotation} ${numberOf(annotation.x)} ${numberOf(annotation.y)})"`;
      const halo = isNet
        ? ' paint-order="stroke" stroke="#ffffff" stroke-width="4" stroke-linejoin="round"'
        : "";
      const lines = splitRichTextRunsByLine(
        annotationTextRuns(annotation),
      );
      const lineHeight = annotation.size * 1.2;
      const spans = lines
        .map(
          (lineRuns, index) =>
            `<tspan x="${numberOf(annotation.x)}" y="${numberOf(annotation.y + index * lineHeight)}">${richTextTspansMarkup(lineRuns, annotation.size)}</tspan>`,
        )
        .join("");
      return [
        annotation.id,
        `    <text class="annotation annotation-${annotation.kind}" x="${numberOf(annotation.x)}" y="${numberOf(annotation.y)}" text-anchor="${align}"${transform}${halo} fill="${xmlEscape(color)}" font-family="${fontFamily}" font-size="${numberOf(annotation.size)}" font-weight="${weight}"${italic}>${spans}</text>`,
      ] as const;
    }),
  );

  const junctionMarkup = allJunctions(page)
    .map(
      ({ net, junction }) =>
        `    <circle class="junction" cx="${numberOf(junction.point.x)}" cy="${numberOf(junction.point.y)}" r="4" fill="${xmlEscape(net.color ?? "#1a2833")}"/>`,
    )
    .join("\n");

  const shapeMarkupParts = page.shapes.map((shape) => {
      const centerX = shape.x + shape.width / 2;
      const centerY = shape.y + shape.height / 2;
      const transform =
        shape.rotation === 0
          ? ""
          : ` transform="rotate(${shape.rotation} ${numberOf(centerX)} ${numberOf(centerY)})"`;
      const strokeWidth =
        shape.strokeWidth ??
        (shape.kind === "note" ? DEFAULT_NOTE_STROKE_WIDTH : DEFAULT_SHAPE_STROKE_WIDTH);
      const dash =
        shape.dash === "dashed"
          ? ' stroke-dasharray="7 5"'
          : shape.dash === "dotted"
            ? ' stroke-dasharray="2 4"'
            : "";
      const opacity = shape.opacity ?? 1;
      const fillOpacity =
        shape.fillOpacity ??
        (shape.kind === "note" ? DEFAULT_NOTE_FILL_OPACITY : 1);
      const fill =
        shape.fill ||
        (shape.kind === "note" ? DEFAULT_NOTE_FILL : DEFAULT_SHAPE_FILL);
      const stroke =
        shape.stroke ||
        (shape.kind === "note" ? DEFAULT_NOTE_STROKE : DEFAULT_SHAPE_STROKE);
      const textSize = shape.textSize ?? DEFAULT_SHAPE_TEXT_SIZE;
      const textColor =
        shape.textColor ??
        (shape.kind === "note" ? DEFAULT_NOTE_TEXT_COLOR : DEFAULT_SHAPE_TEXT_COLOR);
      const textAlign = shape.textAlign ?? (shape.kind === "note" ? "start" : DEFAULT_SHAPE_TEXT_ALIGN);
      const textX =
        textAlign === "middle"
          ? centerX
          : textAlign === "end"
            ? shape.x + shape.width - 14
            : shape.x + 14;

      if (shape.kind === "note") {
        const layout = layoutNoteRichText(
          shapeTextRuns(shape),
          shape.width,
          textSize,
        );
        const offset = clampNoteTextOffset(
          shape.textOffset ?? { x: 0, y: 0 },
          shape.text ?? "",
          shape.width,
          shape.height,
          textSize,
        );
        const noteTextX =
          textAlign === "middle"
            ? shape.x + shape.width / 2 + offset.x
            : textAlign === "end"
              ? shape.x + shape.width - NOTE_PADDING + offset.x
              : shape.x + NOTE_PADDING + offset.x;
        const noteTextTop = shape.y + NOTE_TEXT_TOP + offset.y;
        let lineOffset = 0;
        const spans = layout
          .map((line) => {
            const y = noteTextTop + lineOffset;
            lineOffset += line.lineHeight;
            return `<tspan x="${numberOf(noteTextX)}" y="${numberOf(y)}" font-size="${numberOf(line.fontSize)}">${richTextTspansMarkup(line.runs, line.fontSize)}</tspan>`;
          })
          .join("");
        const text =
          layout.length > 0
            ? `<text class="note-text" x="${numberOf(noteTextX)}" text-anchor="${textAlign}" fill="${xmlEscape(textColor)}" font-family="${fontFamily}">${spans}</text>`
            : "";
        const body = `<rect x="${numberOf(shape.x)}" y="${numberOf(shape.y)}" width="${numberOf(shape.width)}" height="${numberOf(shape.height)}" rx="${numberOf(Math.min(10, shape.width / 2, shape.height / 2))}" fill="${xmlEscape(fill)}" fill-opacity="${numberOf(fillOpacity)}" stroke="${xmlEscape(stroke)}" stroke-width="${numberOf(strokeWidth)}"${opacity === 1 ? "" : ` opacity="${numberOf(opacity)}"`}/>`;
        return {
          id: shape.id,
          note: true,
          markup: `    <g${transform}>${body}${text}</g>`,
        };
      }

      const shapeRuns = shapeTextRuns(shape);
      const lines =
        shapeRuns.length > 0 ? splitRichTextRunsByLine(shapeRuns) : [];
      const paint = `fill="${xmlEscape(fill)}" fill-opacity="${numberOf(fillOpacity)}" stroke="${xmlEscape(stroke)}" stroke-width="${numberOf(strokeWidth)}"${dash}${opacity === 1 ? "" : ` opacity="${numberOf(opacity)}"`}`;
      const shapeElement =
        shape.kind === "ellipse"
          ? `<ellipse cx="${numberOf(centerX)}" cy="${numberOf(centerY)}" rx="${numberOf(shape.width / 2)}" ry="${numberOf(shape.height / 2)}" ${paint}/>`
          : `<rect x="${numberOf(shape.x)}" y="${numberOf(shape.y)}" width="${numberOf(shape.width)}" height="${numberOf(shape.height)}" ${paint}/>`;
      const textBold = shape.textBold ?? true;
      const lineHeight = textSize * 1.25;
      const firstY = centerY - ((lines.length - 1) * lineHeight) / 2;
      const spans = lines
        .map(
          (lineRuns, index) =>
            `<tspan x="${numberOf(textX)}" y="${numberOf(firstY + index * lineHeight)}">${richTextTspansMarkup(lineRuns, textSize)}</tspan>`,
        )
        .join("");
      const text =
        lines.length > 0
          ? `<text x="${numberOf(textX)}" y="${numberOf(firstY)}" text-anchor="${textAlign}" dominant-baseline="central" fill="${xmlEscape(textColor)}" font-family="${fontFamily}" font-size="${numberOf(textSize)}" font-weight="${textBold ? 700 : 400}">${spans}</text>`
          : "";
      return {
        id: shape.id,
        note: false,
        markup: `    <g${transform}>${shapeElement}${text}</g>`,
      };
    })
  const markupById = new Map<string, string>([
    ...wireMarkupById,
    ...nodeMarkupById,
    ...annotationMarkupById,
  ]);
  for (const part of shapeMarkupParts) {
    markupById.set(part.id, part.markup);
  }
  const orderedMarkup = resolvePaintOrder(page)
    .map((entry) => markupById.get(entry.id))
    .filter((markup): markup is string => markup !== undefined);

  const background = options.includeBackground === false
    ? ""
    : `  <rect x="${numberOf(minX)}" y="${numberOf(minY)}" width="${numberOf(width)}" height="${numberOf(height)}" fill="#ffffff"/>\n`;

  const svg = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${numberOf(minX)} ${numberOf(minY)} ${numberOf(width)} ${numberOf(height)}" width="${numberOf(width)}" height="${numberOf(height)}" role="img" aria-label="${xmlEscape(page.name)}">`,
    `  <title>${xmlEscape(page.name)} — Drawic schematic</title>`,
    background.trimEnd(),
    '  <g id="objects">',
    ...orderedMarkup,
    "  </g>",
    '  <g id="junctions">',
    junctionMarkup,
    "  </g>",
    "</svg>",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
  return { svg, x: minX, y: minY, width, height };
}
