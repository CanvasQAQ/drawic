import { z } from "zod";
import { id } from "./agentFields";
import { buildConnectivity, netGraphKey, pinGraphKey } from "./connectivity";
import { runElectricalRules } from "./erc";
import { GRID_SIZE, nodeLabelVisible, nodePinPosition, symbolLabelPosition } from "./geometry";
import {
  allJunctions,
  allWires,
  defaultNetName,
  junctionSelectionId,
  selectionOnPage,
  type DrawicDocument,
  type DrawingPage,
  type SelectionRef,
  type SymbolDefinition,
  type SymbolPin,
} from "./model";
import { resolveWirePoints } from "./wireMotion";

const PAGE_SIZE = 50;
export const readFields = {
  pageId: id.optional().describe("Read a specific page without switching the active page."),
  offset: z.number().int().nonnegative().optional().describe("Continue with the previous nextOffset."),
  limit: z.number().int().min(1).max(PAGE_SIZE).optional().describe("Maximum items per list, default 50."),
  symbolId: id.optional().describe("Inspect one symbol's local pins and frame."),
  symbolQuery: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("Search by name, keyword or pin. Use an empty string to list the catalog."),
  objectId: id.optional().describe("Find one object or expand a physical net by its persistent ID."),
  reference: z.string().trim().min(1).max(120).optional().describe("Exact device reference, ignoring case."),
  includeErc: z.boolean().optional().describe("Include page-wide electrical rule diagnostics."),
};
type ReadRequest = z.infer<z.ZodObject<typeof readFields>> & { tool?: "read_page" };

function summary(text: string, max = 256) {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function pinName(pin: SymbolPin) {
  return "name" in pin && typeof pin.name === "string" ? pin.name : pin.key;
}

function symbolMatches(symbol: SymbolDefinition, query: string) {
  const keywords = "keywords" in symbol && Array.isArray(symbol.keywords) ? symbol.keywords : [];
  return [
    symbol.id,
    symbol.label,
    symbol.category,
    ...keywords,
    ...symbol.pins.flatMap((pin) => [pin.key, pinName(pin), pin.role]),
  ].some((value) => typeof value === "string" && value.toLowerCase().includes(query));
}

function describeSymbol(symbol: SymbolDefinition) {
  return {
    id: symbol.id,
    label: summary(symbol.label),
    category: symbol.category,
    placeable: symbol.palette,
    electrical: symbol.electrical,
    pinCount: symbol.pins.length,
  };
}

export function readPage(
  page: DrawingPage,
  library: readonly SymbolDefinition[],
  request: ReadRequest,
  document: DrawicDocument,
  selection: readonly SelectionRef[],
) {
  const offset = request.offset ?? 0;
  const definitions = new Map(library.map((symbol) => [symbol.id, symbol]));
  const symbol = request.symbolId ? definitions.get(request.symbolId) : undefined;
  if (request.symbolId && !symbol) throw new Error("unknown_symbol");
  const query = request.symbolQuery?.trim().toLowerCase();
  const symbols = query ? library.filter((item) => symbolMatches(item, query)) : library;
  const allEdges = allWires(page);
  const allPoints = allJunctions(page);
  // An Agent edit may remove an object before React has pruned the selection.
  const selected = selectionOnPage(page, selection);
  const graph = buildConnectivity(page, library);
  const diagnostics = request.includeErc ? runElectricalRules(page, library, graph) : undefined;

  // A persisted Net can share an electrical group with several other Nets,
  // or a label can bind to a pin without a drawn wire at all.
  const networks = new Map(
    graph.groups.flatMap((group, index) => {
      const networkId = group[0] && graph.networkIdByKey.get(group[0]);
      if (!networkId) return [];
      const netIds = group.filter((key) => key.startsWith("net:")).map((key) => key.slice(4));
      const count = (prefix: string) => group.filter((key) => key.startsWith(prefix)).length;
      return [
        [
          networkId,
          {
            networkId,
            name: summary(graph.netNameByGroup.get(networkId) ?? defaultNetName(index)),
            netCount: netIds.length,
            netIds: netIds.slice(0, 16),
            pinCount: count("pin:"),
            wireCount: count("wire:"),
            junctionCount: count("junction:"),
            labelCount: count("label:"),
          },
        ] as const,
      ];
    }),
  );
  function networkInfo(networkId: string | undefined) {
    return { networkId, netName: networkId ? networks.get(networkId)?.name : undefined };
  }

  // Resolve connectivity against the whole drawing before filtering. A lookup
  // for one component must still see the wires and names outside that lookup.
  const { objectId } = request;
  const reference = request.reference?.trim().toUpperCase();
  const focused = Boolean(objectId || reference);
  const matches = (id: string, owner?: string) => !reference && (!objectId || objectId === id || objectId === owner);
  const nodes = focused
    ? page.nodes.filter(
        (node) =>
          (!objectId || node.id === objectId) && (!reference || node.reference.trim().toUpperCase() === reference),
      )
    : page.nodes;
  const wires = focused ? allEdges.filter(({ wire, net }) => matches(wire.id, net.id)) : allEdges;
  const junctions = focused
    ? allPoints.filter(({ junction, net }) => matches(junction.id, net.id) || matches(junctionSelectionId(junction)))
    : allPoints;
  const wireIds = focused ? new Set(wires.map(({ wire }) => wire.id)) : undefined;
  const annotations = focused
    ? page.annotations.filter((a) => matches(a.id, a.netId) || (a.wireId && wireIds?.has(a.wireId)))
    : page.annotations;
  const shapes = focused ? page.shapes.filter((shape) => matches(shape.id)) : page.shapes;
  const nets = focused ? page.nets.filter((net) => matches(net.id)) : page.nets;
  const relevant = new Set<string | undefined>();
  if (focused) {
    for (const node of nodes)
      definitions
        .get(node.symbolId)
        ?.pins.forEach((_, index) => relevant.add(graph.networkIdByPin.get(pinGraphKey(node.id, index))));
    for (const net of nets) relevant.add(graph.networkIdByKey.get(netGraphKey(net.id)));
    for (const { wire } of wires) relevant.add(graph.networkIdByWire.get(wire.id));
    for (const { junction } of junctions) relevant.add(graph.networkIdByJunction.get(junction.id));
    for (const annotation of annotations) relevant.add(graph.networkIdByAnnotation.get(annotation.id));
  }
  const groups = [...networks.values()].filter((group) => !focused || relevant.has(group.networkId));

  function result(limit: number) {
    let more = false;
    function slice<T>(items: readonly T[]) {
      if (items.length > offset + limit) more = true;
      return items.slice(offset, offset + limit);
    }
    const catalog = slice(symbols);
    const data = {
      pageId: page.id,
      pageName: page.name,
      grid: GRID_SIZE,
      orientation: { rotations: [0, 90, 180, 270], mirrored: "horizontal", mirroredVertically: "vertical" },
      pageCount: document.pages.length,
      pages: slice(document.pages).map(({ id, name }) => ({ id, name: summary(name) })),
      selectionCount: selected.length,
      selection: slice(selected),
      nodeCount: page.nodes.length,
      wireCount: allEdges.length,
      symbolCount: library.length,
      netCount: page.nets.length,
      networkCount: networks.size,
      junctionCount: allPoints.length,
      annotationCount: page.annotations.length,
      shapeCount: page.shapes.length,
      nodes: slice(nodes).map((node) => {
        const definition = definitions.get(node.symbolId);
        function label(kind: "reference" | "value") {
          if (!definition) return undefined;
          const { point, anchor } = symbolLabelPosition(node, definition, kind);
          const visible = nodeLabelVisible(node, kind) && (kind === "value" || definition.referenceLabel !== false);
          return { ...point, anchor, visible, placement: node.labelLayout?.[kind]?.placement };
        }
        return {
          id: node.id,
          symbolId: node.symbolId,
          x: node.x,
          y: node.y,
          ...(!definition ? { missingSymbol: true } : {}),
          reference: node.reference,
          value: node.value,
          rotation: node.rotation,
          labels: { reference: label("reference"), value: label("value") },
          mirrored: node.mirrored,
          mirroredVertically: node.mirroredVertically ?? false,
          pins:
            definition?.pins.map((pin, index) => {
              const networkId = graph.networkIdByPin.get(pinGraphKey(node.id, index));
              const network = networkId ? networks.get(networkId) : undefined;
              return {
                key: pin.key,
                ...nodePinPosition(node, definition, index),
                ...networkInfo(networkId),
                connected: Boolean(network?.wireCount || network?.labelCount),
                netIds: network?.netIds ?? [],
                netCount: network?.netCount ?? 0,
              };
            }) ?? [],
        };
      }),
      wires: slice(wires).map(({ wire, net }) => {
        const points = resolveWirePoints(page, library, wire);
        return {
          id: wire.id,
          netId: net.id,
          color: net.color,
          ...networkInfo(graph.networkIdByWire.get(wire.id)),
          start: wire.start,
          end: wire.end,
          points: points ?? wire.points,
          ...(!points ? { unresolved: true } : {}),
        };
      }),
      nets: slice(nets).map((net) => ({
        id: net.id,
        ...networkInfo(graph.networkIdByKey.get(netGraphKey(net.id))),
        name: net.name,
        color: net.color,
        wireCount: net.wires.length,
        junctionCount: net.junctions.length,
      })),
      networks: slice(groups),
      junctions: slice(junctions).map(({ junction, net }) => ({
        id: junction.id,
        netId: net.id,
        ...junction.point,
        ...networkInfo(graph.networkIdByJunction.get(junction.id)),
      })),
      annotations: slice(annotations).map(({ text, richText, ...annotation }) => ({
        ...annotation,
        text: summary(text, objectId === annotation.id ? 4096 : 256),
        ...networkInfo(graph.networkIdByAnnotation.get(annotation.id)),
      })),
      shapes: slice(shapes).map(({ text, richText, ...shape }) => ({
        ...shape,
        text: text && summary(text, objectId === shape.id ? 4096 : 256),
      })),
      symbols: catalog.map((item) => item.id),
      ...(query !== undefined ? { symbolMatchCount: symbols.length, symbolMatches: catalog.map(describeSymbol) } : {}),
      ...(symbol
        ? {
            symbol: describeSymbol(symbol),
            frame: symbol.frame,
            pins: symbol.pins.map((pin) => ({
              key: pin.key,
              name: pinName(pin),
              x: pin.x,
              y: pin.y,
              side: pin.side,
              role: pin.role,
            })),
          }
        : {}),
      ...(diagnostics
        ? {
            ercCount: diagnostics.length,
            erc: slice(diagnostics).map((issue) => ({ ...issue, message: summary(issue.message) })),
          }
        : {}),
    };
    return { ...data, offset, limit, nextOffset: more ? offset + limit : null };
  }

  // Leave space for the session envelope under AgentHost's 240 kB reply cap.
  let limit = request.limit ?? PAGE_SIZE;
  let response = result(limit);
  while (new TextEncoder().encode(JSON.stringify(response)).byteLength > 230_000) {
    if (limit === 1) throw new Error("read_result_too_large");
    limit = Math.floor(limit / 2);
    response = result(limit);
  }
  return response;
}
