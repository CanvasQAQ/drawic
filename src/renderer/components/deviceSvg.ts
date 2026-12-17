import type { DeviceBox } from "../../core/deviceArtwork";
import type { Point } from "../../core/model";

// Operate only on drawable parts. Definitions are referenced by the original
// artwork and must not be selected, transformed, or deleted as separate parts.
export function readSvg(body: string) {
  const root = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, "image/svg+xml",
  ).documentElement;
  const parts = [...root.querySelectorAll("path,line,polyline,polygon,rect,circle,ellipse,text")]
    .filter(part => !part.closest("defs,clipPath,mask,pattern,marker,symbol"));
  return { root, parts };
}

export function svgArtworkPreview(body: string, selected: readonly number[]): string {
  if (!body) return "";
  const { root, parts } = readSvg(body);
  parts.forEach((part, index) => {
    part.setAttribute("data-svg-element", String(index));
    if (selected.includes(index)) part.setAttribute("data-svg-selected", "true");
  });
  return root.innerHTML;
}

export function removeSvgParts(body: string, indexes: readonly number[]): string {
  const { root, parts } = readSvg(body);
  for (const index of indexes) parts[index]?.remove();
  return parts.length === indexes.length ? "" : root.innerHTML;
}

export interface SvgPart {
  bounds: DeviceBox;
  parentMatrix?: DOMMatrix;
}

// Electron exposes the legacy SVGMatrix interface on getCTM(). Copy the
// six affine coefficients so transformPoint and multiply use one API.
function ctm(element: SVGGraphicsElement): DOMMatrix | undefined {
  const m = element.getCTM?.();
  return m && typeof DOMMatrix !== "undefined"
    ? new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f])
    : undefined;
}

// The rendered browser knows the exact bounds of authored paths and glyphs.
// Map these back into the artboard coordinate system, including ancestor groups.
export function measureSvgParts(canvas: SVGSVGElement): SvgPart[] {
  const canvasInverse = ctm(canvas)?.inverse();
  if (!canvasInverse || !Number.isFinite(canvasInverse.a)) return [];
  return [...canvas.querySelectorAll<SVGGraphicsElement>(".device-editor-art [data-svg-element]")].map(part => {
    const {x, y, width, height} = part.getBBox();
    const element = ctm(part);
    const parent = ctm(part.parentNode as SVGGraphicsElement);
    const matrix = element ? canvasInverse.multiply(element) : new DOMMatrix();
    const parentMatrix = parent ? canvasInverse.multiply(parent) : new DOMMatrix();
    const corners = [[x, y], [x+width, y], [x, y+height], [x+width, y+height]]
      .map(([cx, cy]) => matrix.transformPoint({ x: cx!, y: cy! }));
    const left = Math.min(...corners.map(p => p.x));
    const top = Math.min(...corners.map(p => p.y));
    return {
      parentMatrix,
      bounds: { x: left, y: top, width: Math.max(...corners.map(p => p.x)) - left,
        height: Math.max(...corners.map(p => p.y)) - top },
    };
  });
}

export interface ArtworkTransform {
  offset: Point;
  scale?: Point;
}

function localTransform({offset, scale}: ArtworkTransform, parent?: DOMMatrix) {
  if (!parent || parent.isIdentity) {
    return `translate(${offset.x} ${offset.y})` + (scale ? ` scale(${scale.x} ${scale.y})` : "");
  }
  const world = new DOMMatrix().translate(offset.x, offset.y).scale(scale?.x ?? 1, scale?.y ?? 1);
  const m = parent.inverse().multiply(world).multiply(parent);
  const values = [m.a, m.b, m.c, m.d, m.e, m.f];
  return values.every(Number.isFinite) ? `matrix(${values.join(" ")})` : "";
}

const positionFields: Record<string, [string, keyof Point][]> = {
  line: [["x1", "x"], ["y1", "y"], ["x2", "x"], ["y2", "y"]],
  rect: [["x", "x"], ["y", "y"]],
  ellipse: [["cx", "x"], ["cy", "y"]],
  circle: [["cx", "x"], ["cy", "y"]],
};

// An integer grid step should never round an authored decimal coordinate.
// Work with the original decimal places and leave units or exponents intact
// by falling back to the non-destructive SVG transform in those cases.
function shiftDecimal(value: string, delta: number) {
  if (!Number.isSafeInteger(delta) || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) return;
  const decimals = value.split(".")[1]?.length ?? 0;
  const shifted = BigInt(value.replace(".", "")) + BigInt(delta) * 10n ** BigInt(decimals);
  if (!decimals) return shifted.toString();
  const digits = shifted.toString().replace("-", "").padStart(decimals + 1, "0");
  return (shifted < 0 ? "-" : "") + digits.slice(0, -decimals) + "." + digits.slice(-decimals);
}

function translatePosition(part: Element, offset: Point) {
  const fields = positionFields[part.tagName];
  if (!fields || part.closest("[transform]")) return false;
  const updates = new Map<string, string>();
  for (const [field, axis] of fields) {
    const delta = offset[axis];
    if (!delta) continue;
    const shifted = shiftDecimal(part.getAttribute(field)?.trim() ?? "0", delta);
    if (shifted === undefined) return false;
    updates.set(field, shifted);
  }
  for (const [field, value] of updates) part.setAttribute(field, value);
  return true;
}

// Preserve exact path data and any authored transforms. A preview is always
// derived from the pointer-down snapshot, so dragging never accumulates errors.
export function transformSvgParts(body: string, indexes: readonly number[], measured: SvgPart[], transform: ArtworkTransform) {
  if (!body || !indexes.length) return body;
  const { root, parts } = readSvg(body);
  for (const index of indexes) {
    const part = parts[index];
    if (!part) continue;
    if (!transform.scale && translatePosition(part, transform.offset)) continue;
    const matrix = localTransform(transform, measured[index]?.parentMatrix);
    if (!matrix) continue;
    const current = part.getAttribute("transform");
    part.setAttribute("transform", current ? matrix + " " + current : matrix);
  }
  return root.innerHTML;
}
