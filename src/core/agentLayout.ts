import { z } from "zod";
import {
  circuitOrigin,
  copyCircuit,
  pasteCircuit,
  pasteCircuitConflict,
  prepareCircuitPaste,
  selectNet,
} from "./duplicateSelection";
import { id, grid as coordinate, objectCount, pageLimit } from "./agentFields";
import { moveNodes } from "./editor";
import { nodeBounds, roundToGrid } from "./geometry";
import {
  allWires,
  createEmptyPage,
  type DrawicDocument,
  type DrawingPage,
  type Point,
  type SelectionRef,
  type SymbolDefinition,
} from "./model";
import { addPage, duplicatePage, renamePage } from "./project";

const name = z.string().trim().min(1).max(120);
const ids = z.array(id).max(pageLimit).optional();

export const layoutOperations = [
  z
    .object({
      type: z.literal("move_group"),
      id,
      nodeIds: z.array(id).max(127).optional(),
      dx: coordinate,
      dy: coordinate,
    })
    .strict(),
  z
    .object({
      type: z.literal("align"),
      id,
      nodeIds: z.array(id).min(1).max(127),
      mode: z.enum(["left", "right", "top", "bottom", "center_x", "center_y", "distribute_x", "distribute_y"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("copy_circuit"),
      id: id.describe("Receipt identifier. If no selection lists are supplied, copy this source object."),
      sourcePageId: id.optional(),
      nodeIds: ids,
      wireIds: ids,
      netIds: ids,
      annotationIds: ids,
      shapeIds: ids,
      x: coordinate,
      y: coordinate,
    })
    .strict(),
  z.object({ type: z.literal("add_page"), id, name }).strict(),
  z.object({ type: z.literal("rename_page"), id, name }).strict(),
  z.object({ type: z.literal("duplicate_page"), id, sourcePageId: id.optional(), name: name.optional() }).strict(),
] as const;

export type LayoutOperation = z.infer<(typeof layoutOperations)[number]>;
type CopyOperation = Extract<LayoutOperation, { type: "copy_circuit" }>;

function getPage(document: DrawicDocument, pageId: string) {
  const page = document.pages.find((candidate) => candidate.id === pageId);
  if (!page) throw new Error("unknown_page");
  return page;
}

function checkPoint(point: Point, delta: Point) {
  if (Math.abs(point.x + delta.x) > 100000 || Math.abs(point.y + delta.y) > 100000) {
    throw new Error("coordinate_out_of_range");
  }
}

function arrange(
  document: DrawicDocument,
  page: DrawingPage,
  op: Extract<LayoutOperation, { type: "move_group" | "align" }>,
  library: readonly SymbolDefinition[],
) {
  const byId = new Map(page.nodes.map((node) => [node.id, node]));
  const nodes = [...new Set([op.id, ...(op.nodeIds ?? [])])].map((id) => {
    const node = byId.get(id);
    if (!node) throw new Error("unknown_node");
    const symbol = library.find((item) => item.id === node.symbolId);
    if (!symbol) throw new Error("unknown_symbol");
    return { node, frame: nodeBounds(node, symbol) };
  });
  if (op.type === "move_group") {
    const delta = { x: op.dx, y: op.dy };
    nodes.forEach(({ node }) => checkPoint(node, delta));
    return moveNodes(
      document,
      page.id,
      nodes.map(({ node }) => node.id),
      delta,
      library,
    );
  }

  const distribute = op.mode === "distribute_x" || op.mode === "distribute_y";
  if (nodes.length < (distribute ? 3 : 2)) throw new Error("insufficient_nodes");
  const horizontal = ["left", "right", "center_x", "distribute_x"].includes(op.mode);
  const axis = horizontal ? "x" : "y";
  const position = ({ node, frame }: (typeof nodes)[number]) => {
    switch (op.mode) {
      case "left":
        return frame.minX;
      case "right":
        return frame.maxX;
      case "top":
        return frame.minY;
      case "bottom":
        return frame.maxY;
      default:
        return node[axis];
    }
  };
  if (distribute) nodes.sort((a, b) => position(a) - position(b));
  const first = position(nodes[0]!);
  const step = distribute ? (position(nodes.at(-1)!) - first) / (nodes.length - 1) : 0;
  const delta = (distance: number) => (horizontal ? { x: distance, y: 0 } : { x: 0, y: distance });
  // Compute against the original page. Move equal deltas together so internal
  // bends and manual label offsets follow the same rules as a canvas drag.
  const groups = new Map<number, string[]>();
  nodes.forEach((item, index) => {
    const distance = roundToGrid(first + index * step - position(item));
    if (!distance) return;
    const group = groups.get(distance) ?? [];
    group.push(item.node.id);
    groups.set(distance, group);
    checkPoint(item.node, delta(distance));
  });
  let result = document;
  for (const [distance, group] of groups) {
    result = moveNodes(result, page.id, group, delta(distance), library);
  }
  return result;
}

function copySelection(source: DrawingPage, op: CopyOperation): SelectionRef[] {
  const collections = [
    ["node", source.nodes, op.nodeIds],
    ["wire", allWires(source).map(({ wire }) => wire), op.wireIds],
    ["annotation", source.annotations, op.annotationIds],
    ["shape", source.shapes, op.shapeIds],
    ["net", source.nets, op.netIds],
  ] as const;
  const explicit = collections.some(([, , supplied]) => supplied !== undefined);
  const selection: SelectionRef[] = [];
  for (const [kind, items, supplied] of collections) {
    const available = new Set(items.map((item) => item.id));
    const wanted = explicit ? (supplied ?? []) : available.has(op.id) ? [op.id] : [];
    for (const id of new Set(wanted)) {
      if (!available.has(id)) throw new Error("unknown_" + kind);
      if (kind === "net") {
        const first = source.nets.find((net) => net.id === id)?.wires[0];
        if (!first) throw new Error("empty_net");
        selection.push(...selectNet(source, first.id));
      } else selection.push({ kind, id });
    }
  }
  if (!selection.length) throw new Error(explicit ? "empty_selection" : "unknown_object");
  return selection;
}

function copyToPage(
  document: DrawicDocument,
  target: DrawingPage,
  op: CopyOperation,
  library: readonly SymbolDefinition[],
) {
  const source = getPage(document, op.sourcePageId ?? target.id);
  if (objectCount(source) > pageLimit) throw new Error("page_limit");
  const selection = copySelection(source, op);
  const fragment = copyCircuit(source, selection, library);
  if ((fragment?.nodes.length ?? 0) !== selection.filter((item) => item.kind === "node").length) {
    throw new Error("unknown_symbol");
  }
  if (!fragment) throw new Error("empty_selection");
  if (objectCount(target) + objectCount(fragment) > pageLimit) throw new Error("page_limit");
  const prepared = prepareCircuitPaste(target, fragment, library);
  const origin = circuitOrigin(prepared);
  const delta = { x: op.x - origin.x, y: op.y - origin.y };
  const occupied = new Set(target.nodes.map((node) => [node.x, node.y].join(",")));
  for (const node of prepared.nodes) {
    checkPoint(node, delta);
    if (occupied.has([node.x + delta.x, node.y + delta.y].join(","))) throw new Error("paste_conflict");
  }
  for (const item of [...prepared.annotations, ...prepared.shapes]) checkPoint(item, delta);
  for (const { wire } of allWires(prepared)) wire.points.forEach((point) => checkPoint(point, delta));
  if (pasteCircuitConflict(target, prepared, delta, library)) throw new Error("paste_conflict");
  return pasteCircuit(document, target.id, prepared, delta).document;
}

/** pageId is the caller's authorized batch target. A sourcePageId only
 * selects an immutable source and never changes the destination. */
export function applyLayout(
  document: DrawicDocument,
  pageId: string,
  op: LayoutOperation,
  library: readonly SymbolDefinition[],
): DrawicDocument {
  const target = getPage(document, pageId);
  switch (op.type) {
    case "move_group":
    case "align":
      return arrange(document, target, op, library);
    case "copy_circuit":
      return copyToPage(document, target, op, library);
    case "rename_page":
      if (op.id !== pageId) throw new Error("workspace_busy_or_inactive_page");
      return renamePage(document, pageId, op.name);
    case "add_page":
    case "duplicate_page": {
      if (document.pages.some((page) => page.id === op.id)) throw new Error("duplicate_id");
      if (op.type === "add_page") return addPage(document, createEmptyPage(op.name, op.id));
      const source = getPage(document, op.sourcePageId ?? target.id);
      if (objectCount(source) > pageLimit) throw new Error("page_limit");
      return duplicatePage(document, source.id, { pageId: op.id, ...(op.name ? { name: op.name } : {}) });
    }
  }
}
