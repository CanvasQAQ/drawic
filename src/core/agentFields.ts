import { z } from "zod";
import { GRID_SIZE } from "./geometry";
import type { DrawingPage } from "./model";

export const id = z.string().min(1).max(120);
export const coordinate = z.number().finite().min(-100000).max(100000);
export const grid = coordinate.int().multipleOf(GRID_SIZE);
export const rotation = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export const pin = z.object({ deviceId: id, pinId: id }).strict();
export const pageLimit = 2000;

export function objectCount(page: DrawingPage) {
  return (
    page.nodes.length +
    page.annotations.length +
    page.shapes.length +
    page.nets.reduce((count, net) => count + net.wires.length, 0)
  );
}
