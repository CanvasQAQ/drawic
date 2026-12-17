import { distance, nodePinPosition, pointOnSegment, snapPoint } from "./geometry";
import { allWires, type DrawingPage, type Point, type SymbolDefinition } from "./model";
import { resolveWirePoints } from "./wireMotion";

/** The pointer drives one snapped origin. Individual points keep their exact
 * relative positions, including off-grid bends and manually placed labels. */
export function circuitOrigin(fragment: DrawingPage): Point {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function include({ x, y }: Point) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  fragment.nodes.forEach(include);
  fragment.annotations.forEach(include);
  for (const { wire } of allWires(fragment)) wire.points.forEach(include);
  for (const { x, y, width, height, rotation } of fragment.shapes) {
    const inset = rotation % 180 === 0 ? 0 : (width - height) / 2;
    include({ x: x + inset, y: y - inset });
    include({ x: x + width - inset, y: y + height + inset });
  }
  return minX === Infinity ? { x: 0, y: 0 } : snapPoint({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
}

function contacts(page: DrawingPage, library: readonly SymbolDefinition[]) {
  const symbols = new Map(library.map((symbol) => [symbol.id, symbol]));
  const pins = page.nodes.flatMap((node) => {
    const symbol = symbols.get(node.symbolId);
    return symbol ? symbol.pins.map((_, index) => nodePinPosition(node, symbol, index)) : [];
  });
  const paths = allWires(page).flatMap(({ wire }) => {
    const points = resolveWirePoints(page, library, wire);
    return points ? [points] : [];
  });
  const labels = page.annotations.filter((label) => label.kind === "net" && !label.pinAnchor && !label.wireId);
  return { pins, paths, labels };
}

/** Resolve terminals and wire geometry once per preview. Moving the pointer
 * changes only the translation between the two sets of contact points. */
export function createPasteConflictCheck(
  page: DrawingPage,
  prepared: DrawingPage,
  library: readonly SymbolDefinition[],
): (delta: Point) => boolean {
  const target = contacts(page, library);
  const incoming = contacts(prepared, library);
  // Match buildConnectivity's geometry rules. Plain wire crossings don't
  // make a junction, and anchored labels can be positioned freely.
  function touches(a: typeof target, b: typeof target, offset: Point) {
    const shift = (point: Point) => ({ x: point.x + offset.x, y: point.y + offset.y });
    function onWire(point: Point, tolerance: number) {
      for (const path of b.paths) {
        for (let i = 1; i < path.length; i++) {
          if (pointOnSegment(point, path[i - 1]!, path[i]!, tolerance)) return true;
        }
      }
      return false;
    }
    if (b.paths.length && a.pins.some((pin) => onWire(shift(pin), 0.7))) return true;
    return a.labels.some((label) => {
      const point = shift(label);
      return onWire(point, 7) || b.pins.some((pin) => distance(point, pin) <= 8);
    });
  }
  return (delta) => touches(incoming, target, delta) || touches(target, incoming, { x: -delta.x, y: -delta.y });
}

export function pasteCircuitConflict(
  page: DrawingPage,
  prepared: DrawingPage,
  delta: Point,
  library: readonly SymbolDefinition[],
): boolean {
  return createPasteConflictCheck(page, prepared, library)(delta);
}
