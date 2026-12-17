import { z } from "zod";
import { id, coordinate as position, pin, rotation } from "./agentFields";
import { removeWire } from "./wireDeletion";
import {
  addAnnotation,
  addShape,
  removeSelection,
  renameNet,
  replacePageContent,
  updateAnnotation,
  updateNetColorForWire,
  updateNode,
  updateNodeLabel,
  updateShape,
} from "./editor";
import { defaultDeviceValue } from "./library";
import { reflowDefaultNodeLabels } from "./labels";
import {
  DEFAULT_NET_LABEL_FONT_SIZE,
  findWire,
  pageById,
  type Annotation,
  type DrawingPage,
  type DrawicDocument,
  type SelectionRef,
  type SymbolDefinition,
} from "./model";
import { moveAttachedAnnotations, resolveWirePoints } from "./wireMotion";
import { withPaintEntry } from "./zOrder";

const coordinate = position.int();
const align = z.enum(["start", "middle", "end"]);
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/);
const note = z.string().max(4096);
const size = z.number().min(2).max(10000);
const textStyle = {
  align: align.optional(),
  rotation: rotation.optional(),
  size: z.number().min(6).max(128).optional(),
  color: color.optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
};
const shapeStyle = {
  rotation: rotation.optional(),
  dash: z.enum(["solid", "dashed", "dotted"]).optional(),
  strokeWidth: z.number().min(0.5).max(24).optional(),
  opacity: z.number().min(0).max(1).optional(),
  textAlign: align.optional(),
  textSize: z.number().min(4).max(200).optional(),
  textBold: z.boolean().optional(),
  text: note.optional(),
  fill: z.union([color, z.literal("transparent")]).optional(),
  stroke: color.optional(),
  textColor: color.optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
};
export const deviceFields = {
  reference: name.optional(),
  value: z
    .string()
    .max(512)
    .regex(/^[^\r\n]*$/)
    .optional(),
  showReference: z.boolean().optional(),
  showValue: z.boolean().optional(),
};

export const objectOperations = [
  z
    .object({ type: z.literal("delete"), id, kind: z.enum(["node", "wire", "net", "annotation", "shape"]).optional() })
    .strict(),
  z.object({ type: z.literal("set_device"), id, symbolId: id.optional(), ...deviceFields }).strict(),
  z
    .object({ type: z.literal("move_label"), id, label: z.enum(["reference", "value"]), x: coordinate, y: coordinate })
    .strict(),
  z
    .object({
      type: z.literal("set_net"),
      id,
      name: name.optional(),
      color: color.nullable().optional(),
      allowMerge: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("add_label"),
      id,
      text: name,
      x: coordinate,
      y: coordinate,
      wireId: id.optional(),
      pin: pin.optional(),
      allowMerge: z.boolean().optional(),
    })
    .strict(),
  z.object({ type: z.literal("add_text"), id, text: note, x: coordinate, y: coordinate, ...textStyle }).strict(),
  z
    .object({
      type: z.literal("edit_annotation"),
      id,
      text: note.optional(),
      x: coordinate.optional(),
      y: coordinate.optional(),
      allowMerge: z.boolean().optional(),
      ...textStyle,
    })
    .strict(),
  z
    .object({
      type: z.literal("add_shape"),
      id,
      kind: z.enum(["rectangle", "ellipse", "note"]),
      x: coordinate,
      y: coordinate,
      width: size,
      height: size,
      ...shapeStyle,
    })
    .strict(),
  z
    .object({
      type: z.literal("edit_shape"),
      id,
      x: coordinate.optional(),
      y: coordinate.optional(),
      width: size.optional(),
      height: size.optional(),
      ...shapeStyle,
    })
    .strict(),
] as const;
type Operation = z.infer<(typeof objectOperations)[number]>;

export function checkReference(page: DrawingPage, id: string, reference: string | undefined) {
  if (
    reference &&
    page.nodes.some((node) => node.id !== id && node.reference.trim().toUpperCase() === reference.toUpperCase())
  ) {
    throw new Error("duplicate_reference");
  }
}

function remove(
  document: DrawicDocument,
  page: DrawingPage,
  op: Extract<Operation, { type: "delete" }>,
  library: readonly SymbolDefinition[],
) {
  const kind = op.kind ?? "node";
  if (kind === "wire") return removeWire(document, page.id, op.id, library);
  let selection: SelectionRef[];
  if (kind === "net") {
    const net = page.nets.find((net) => net.id === op.id);
    if (!net) throw new Error("unknown_net");
    selection = net.wires.map((wire) => ({ kind: "wire", id: wire.id }));
    for (const junction of net.junctions) selection.push({ kind: "junction", id: junction.id });
  } else {
    const found =
      kind === "node"
        ? page.nodes.some((item) => item.id === op.id)
        : kind === "shape"
          ? page.shapes.some((item) => item.id === op.id)
          : page.annotations.some((item) => item.id === op.id);
    if (!found) throw new Error("unknown_" + kind);
    selection = [{ kind, id: op.id }];
  }
  // Once the pin is gone its wire can no longer resolve the old pin position.
  // Freeze the visible path first, even for drawings made with older artwork.
  if (kind === "node") {
    document = replacePageContent(document, page.id, (current) => ({
      ...current,
      nets: current.nets.map((net) => ({
        ...net,
        wires: net.wires.map((wire) =>
          [wire.start, wire.end].some((end) => end.kind === "pin" && end.deviceId === op.id)
            ? { ...wire, points: resolveWirePoints(page, library, wire) ?? wire.points }
            : wire,
        ),
      })),
    }));
  }
  return removeSelection(document, page.id, selection);
}

function checkName(page: DrawingPage, text: string, allowMerge?: boolean, netId?: string, annotationId?: string) {
  if (allowMerge) return;
  const taken =
    page.nets.some((net) => net.id !== netId && net.name?.trim() === text) ||
    page.annotations.some(
      (a) => a.kind === "net" && a.id !== annotationId && (!netId || a.netId !== netId) && a.text.trim() === text,
    );
  if (taken) throw new Error("net_name_in_use: set allowMerge only to join matching networks");
}

function setDevice(
  document: DrawicDocument,
  page: DrawingPage,
  op: Extract<Operation, { type: "set_device" }>,
  library: readonly SymbolDefinition[],
) {
  const node = page.nodes.find((n) => n.id === op.id);
  if (!node) throw new Error("unknown_node");
  checkReference(page, op.id, op.reference);
  if (
    op.symbolId === undefined &&
    op.value === undefined &&
    op.reference === undefined &&
    op.showValue === undefined &&
    op.showReference === undefined
  )
    throw new Error("empty_device_edit");
  const affected = new Set([op.id]);
  let next = document;
  let value = op.value;
  if (op.symbolId && op.symbolId !== node.symbolId) {
    const old = library.find((s) => s.id === node.symbolId);
    const symbol = library.find((s) => s.id === op.symbolId && s.palette);
    if (!symbol) throw new Error("unknown_symbol");
    const keys = new Set(symbol.pins.map((p) => p.key));
    if (!old || keys.size !== old.pins.length || old.pins.some((pin) => !keys.has(pin.key))) {
      throw new Error("incompatible_pin_keys");
    }
    value ??= defaultDeviceValue(symbol.id, symbol);
    next = replacePageContent(next, page.id, (current) => {
      const target = { ...current, nodes: current.nodes.map((n) => (n === node ? { ...n, symbolId: symbol.id } : n)) };
      target.nets = current.nets.map((net) => ({
        ...net,
        wires: net.wires.map((wire) => {
          if (![wire.start, wire.end].some((end) => end.kind === "pin" && end.deviceId === op.id)) return wire;
          const points = resolveWirePoints(target, library, wire);
          if (!points || points.length < 2) throw new Error("unresolved_wire");
          return { ...wire, points };
        }),
      }));
      return { ...target, annotations: moveAttachedAnnotations(current, target, library, affected) };
    });
  }
  next = updateNode(
    next,
    page.id,
    op.id,
    {
      ...(op.reference !== undefined && { reference: op.reference }),
      ...(value !== undefined && { value }),
    },
    library,
  );
  for (const [kind, visible] of [
    ["value", op.showValue],
    ["reference", op.showReference],
  ] as const) {
    if (visible !== undefined) next = updateNodeLabel(next, page.id, op.id, kind, { hidden: !visible }, library);
  }
  if (next === document) return next;
  return replacePageContent(next, page.id, (current) =>
    reflowDefaultNodeLabels(current, library, document.typography, affected),
  );
}

// Zod optionals may be explicitly undefined in direct session tests. Forward
// only supplied values to the same patch functions used by the inspector.
type Supplied<T> = { [K in keyof T]?: Exclude<T[K], undefined> };
export function supplied<T extends object>(fields: T): Supplied<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Supplied<T>;
}

export function applyObject(
  document: DrawicDocument,
  pageId: string,
  op: Operation,
  library: readonly SymbolDefinition[],
) {
  const page = pageById(document, pageId);
  switch (op.type) {
    case "delete":
      return remove(document, page, op, library);
    case "set_device":
      return setDevice(document, page, op, library);
    case "move_label": {
      if (!page.nodes.some((n) => n.id === op.id)) throw new Error("unknown_node");
      return updateNodeLabel(
        document,
        pageId,
        op.id,
        op.label,
        {
          position: { x: op.x, y: op.y },
          offset: { x: 0, y: 0 },
          placement: "manual",
          hidden: false,
        },
        library,
      );
    }
    case "set_net": {
      const net = page.nets.find((n) => n.id === op.id) ?? findWire(page, op.id)?.net;
      const wire = net?.wires[0];
      if (!net || !wire) throw new Error("unknown_net");
      if (!op.name && op.color === undefined) throw new Error("empty_net_edit");
      let next = document;
      if (op.name && op.name !== net.name) {
        checkName(page, op.name, op.allowMerge, net.id);
        next = renameNet(next, pageId, [wire.id], [], op.name);
      }
      return op.color === undefined ? next : updateNetColorForWire(next, pageId, wire.id, op.color);
    }
    case "add_label": {
      if (Boolean(op.pin) === Boolean(op.wireId)) throw new Error("choose_wire_or_pin");
      const located = op.wireId ? findWire(page, op.wireId) : null;
      if (op.wireId && !located) throw new Error("unknown_wire");
      checkName(page, op.text, op.allowMerge, located?.net.id);
      const anchor = op.pin;
      if (anchor) {
        const node = page.nodes.find((node) => node.id === anchor.deviceId);
        if (!node || !library.find((s) => s.id === node.symbolId)?.pins.some((pin) => pin.key === anchor.pinId)) {
          throw new Error("unknown_pin");
        }
        const label: Annotation = {
          id: op.id,
          kind: "net",
          text: op.text,
          x: op.x,
          y: op.y,
          size: DEFAULT_NET_LABEL_FONT_SIZE,
          pinAnchor: anchor,
        };
        return replacePageContent(document, pageId, (current) =>
          withPaintEntry(
            { ...current, annotations: [...current.annotations, label] },
            { kind: "annotation", id: op.id },
          ),
        );
      }
      const next = renameNet(document, pageId, [op.wireId!], [], op.text);
      return addAnnotation(next, pageId, { id: op.id, kind: "net", text: op.text, point: op, wireId: op.wireId! });
    }
    case "add_text": {
      const { type, id, x, y, text, ...style } = op;
      const next = addAnnotation(document, pageId, { id, kind: "text", text, point: { x, y } });
      return updateAnnotation(next, pageId, id, supplied(style));
    }
    case "edit_annotation": {
      const { type, id, allowMerge, ...fields } = op;
      const item = page.annotations.find((a) => a.id === id);
      if (!item) throw new Error("unknown_annotation");
      if (item.kind === "net" && fields.text !== undefined && fields.text !== item.text) {
        fields.text = name.parse(fields.text);
        checkName(page, fields.text, allowMerge, item.netId, id);
      }
      return updateAnnotation(document, pageId, id, supplied(fields));
    }
    case "add_shape": {
      const { type, id, kind, x, y, width, height, ...style } = op;
      const next = addShape(document, pageId, { id, kind, x, y, width, height });
      return updateShape(next, pageId, id, supplied(style));
    }
    case "edit_shape": {
      const { type, id, ...fields } = op;
      if (!page.shapes.some((s) => s.id === id)) throw new Error("unknown_shape");
      return updateShape(document, pageId, id, supplied(fields));
    }
  }
}
