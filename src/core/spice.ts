import { buildConnectivity } from "./connectivity";
import { nodePinPosition } from "./geometry";
import {
  createEmptyPage,
  createIdentifier,
  type Annotation,
  type ComponentNode,
  type DrawingPage,
  type SymbolDefinition,
} from "./model";

const simpleElements = new Map(Object.entries({
  resistor: "R",
  "variable-resistor": "R",
  capacitor: "C",
  "variable-capacitor": "C",
  inductor: "L",
  "variable-inductor": "L",
  "voltage-source": "V",
  "ac-voltage-source": "V",
  "pulse-voltage-source": "V",
  "current-source": "I",
  diode: "D",
  "zener-diode": "D",
  nmos: "M",
  pmos: "M",
  npn: "Q",
  pnp: "Q",
}));

function deviceFamily(symbol: SymbolDefinition): string {
  return symbol.templateId ?? symbol.variantOf ?? symbol.id;
}

function isGround(symbol: SymbolDefinition): boolean {
  return symbol.spice?.supported !== false && deviceFamily(symbol) === "ground" && symbol.pins.length === 1;
}

export interface SpiceExportResult {
  text: string;
  unsupportedDevices: string[];
}

function cleanToken(value: string, fallback: string): string {
  const clean = value.trim().replace(/\s+/g, "_");
  return clean || fallback;
}

// Explicit source clauses already carry their own meaning. Only unqualified
// values inherit the symbol's default, including clones of the AC symbol.
function sourceValue(value: string, family: string): string {
  const expression = value.replace(/^dc\s+(?=ac\b|sin\s*\()/i, "");
  if (/(?:^|\s)(?:(?:ac|dc)\b|[a-z]+\s*\()/i.test(expression)) return expression;
  return `${family === "ac-voltage-source" ? "AC" : "DC"} ${expression}`;
}

function uniqueNetNames(
  connectivity: ReturnType<typeof buildConnectivity>,
): Map<string, string> {
  const names = new Map<string, string>();
  let counter = 1;
  const groundNetworks = new Set<string>();
  for (const pin of connectivity.pinTerminals) {
    if (isGround(pin.symbol)) {
      const network = connectivity.networkIdByPin.get(pin.key);
      if (network) {
        groundNetworks.add(network);
      }
    }
  }

  for (const group of connectivity.groups) {
    const networkId = connectivity.networkIdByKey.get(group[0]!)!;
    const canonicalName = connectivity.netNameByGroup.get(networkId);
    if (groundNetworks.has(networkId)) {
      names.set(networkId, "0");
      continue;
    }
    if (canonicalName) {
      names.set(networkId, cleanToken(canonicalName, `N${counter++}`));
      continue;
    }
    let candidate = `N${counter++}`;
    while ([...names.values()].includes(candidate)) {
      candidate = `N${counter++}`;
    }
    names.set(networkId, candidate);
  }
  return names;
}

function terminalKeys(prefix: string, symbol: SymbolDefinition): string[] {
  switch (prefix) {
    case "R":
    case "C":
    case "L":
      return symbol.pins.some(pin => pin.key.toUpperCase() === "P1") ? ["P1", "P2"] : ["1", "2"];
    case "V":
    case "I":
      return ["+", "-"];
    case "D":
      return ["A", "K"];
    case "M":
      return symbol.pins.length === 3 ? ["D", "G", "S"] : ["D", "G", "S", "B"];
    case "Q":
      return ["C", "B", "E"];
    default:
      return [];
  }
}

function elementNets(
  node: ComponentNode,
  symbol: SymbolDefinition,
  prefix: string,
  connectivity: ReturnType<typeof buildConnectivity>,
  names: Map<string, string>,
): string[] | undefined {
  // Edited clones may no longer match the template. Never substitute ground for a missing terminal.
  const keys = terminalKeys(prefix, symbol);
  if (symbol.pins.length !== keys.length) return undefined;
  const nets: string[] = [];
  for (const key of keys) {
    const index = symbol.pins.findIndex(pin => pin.key.toUpperCase() === key);
    if (index < 0) return undefined;
    const networkId = connectivity.networkIdByPin.get(`pin:${node.id}:${index}`);
    const name = networkId && names.get(networkId);
    if (!name) return undefined;
    nets.push(name);
  }
  if (prefix === "M" && nets.length === 3) nets.push(nets[2]!);
  return nets;
}

export function exportSpice(
  page: DrawingPage,
  library: readonly SymbolDefinition[],
): SpiceExportResult {
  const connectivity = buildConnectivity(page, library);
  const nets = uniqueNetNames(connectivity);
  const symbols = new Map(library.map((symbol) => [symbol.id, symbol]));
  const unsupportedDevices: string[] = [];
  const lines = [
    "* Drawic SPICE netlist",
    `* Page: ${page.name.replace(/[\r\n]/g, " ")}`,
    "* Generated locally; values are normalized only by trimming whitespace.",
  ];

  for (const node of page.nodes) {
    const symbol = symbols.get(node.symbolId);
    if (!symbol) {
      unsupportedDevices.push(`${node.reference || node.id}: missing symbol ${node.symbolId}`);
      continue;
    }
    if (isGround(symbol)) continue;
    const family = deviceFamily(symbol);
    const prefix = symbol.spice?.supported === false ? undefined : simpleElements.get(family);
    const terminals = prefix && elementNets(node, symbol, prefix, connectivity, nets);
    if (!prefix || !terminals) {
      unsupportedDevices.push(`${node.reference || node.id}: ${symbol.label}`);
      continue;
    }
    const ref = cleanToken(node.reference, `${prefix}?`);
    const reference = ref[0]?.toUpperCase() === prefix ? prefix + ref.slice(1) : prefix + ref;
    const fallback = prefix === "Q" || prefix === "M" ? family.toUpperCase() : "1";
    const value = node.value.trim() || fallback;
    const source = prefix === "I" || prefix === "V";
    lines.push([reference, ...terminals, source ? sourceValue(value, family) : value].join(" "));
  }

  if (unsupportedDevices.length > 0) {
    lines.push("* Not exported by Drawic 0.2:");
    for (const device of unsupportedDevices) {
      lines.push(`* ${device.replace(/[\r\n]/g, " ")}`);
    }
  }
  lines.push(".end");
  return { text: `${lines.join("\n")}\n`, unsupportedDevices };
}

export interface SpiceImportResult {
  page: DrawingPage;
  title?: string;
  warnings: string[];
}

interface ImportedElement {
  reference: string;
  symbolId: string;
  nets: string[];
  value: string;
}

function classifyElement(tokens: string[], warnings: string[]): ImportedElement | null {
  const reference = tokens[0]!;
  const prefix = reference[0]?.toUpperCase();
  if (!prefix) {
    return null;
  }
  if (prefix === "R" && tokens.length >= 4) {
    return { reference, symbolId: "resistor", nets: tokens.slice(1, 3), value: tokens[3]! };
  }
  if (prefix === "C" && tokens.length >= 4) {
    return { reference, symbolId: "capacitor", nets: tokens.slice(1, 3), value: tokens[3]! };
  }
  if (prefix === "L" && tokens.length >= 4) {
    return { reference, symbolId: "inductor", nets: tokens.slice(1, 3), value: tokens[3]! };
  }
  if ((prefix === "V" || prefix === "I") && tokens.length >= 3) {
    const expression = tokens.slice(3).join(" ");
    // Keep the old, compact display of a simple DC value. Composite source
    // specifications stay intact and retain the general-purpose symbol.
    const dc = /^dc(?:\s+(\S+))?$/i.exec(expression);
    const value = (dc ? dc[1] : expression) || (prefix === "V" ? "5" : "1m");
    const ac = /^(?:ac(?:\s+[^\s()]+){0,2}|sin\s*\([^()]*\))$/i.test(value);
    const symbolId = prefix === "I" ? "current-source" : ac ? "ac-voltage-source" : "voltage-source";
    return { reference, symbolId, nets: tokens.slice(1, 3), value };
  }
  if (prefix === "D" && tokens.length >= 3) {
    return { reference, symbolId: "diode", nets: tokens.slice(1, 3), value: tokens[3] ?? "D" };
  }
  if (prefix === "M" && tokens.length >= 6) {
    const model = tokens[5]!.toUpperCase();
    return {
      reference,
      symbolId: model.includes("PMOS") ? "pmos" : "nmos",
      nets: tokens.slice(1, 5),
      value: tokens[5]!,
    };
  }
  if (prefix === "Q" && tokens.length >= 4) {
    const model = tokens[4]?.toUpperCase() ?? "";
    return {
      reference,
      symbolId: model.includes("PNP") ? "pnp" : "npn",
      nets: tokens.slice(1, 4),
      value: tokens[4] ?? "NPN",
    };
  }
  warnings.push(`Skipped unsupported SPICE element: ${tokens.join(" ")}`);
  return null;
}

export function importSpice(
  source: string,
  options?: {
    pageName?: string;
    idFactory?: (prefix: string) => string;
    library?: readonly SymbolDefinition[];
  },
): SpiceImportResult {
  const idFactory = options?.idFactory ?? createIdentifier;
  const page = createEmptyPage(options?.pageName ?? "Imported SPICE", idFactory("page"));
  const warnings: string[] = [];
  let title: string | undefined;
  const logicalLines: string[] = [];
  for (const physical of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = physical.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("+") && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] += ` ${line.slice(1).trim()}`;
    } else {
      logicalLines.push(line);
    }
  }

  const elements: ImportedElement[] = [];
  for (const line of logicalLines) {
    if (line.startsWith("*")) {
      continue;
    }
    if (/^\.title\b/i.test(line)) {
      title = line.replace(/^\.title\s*/i, "");
      continue;
    }
    if (/^\.end\b/i.test(line) || /^\.model\b/i.test(line) || /^\.param\b/i.test(line)) {
      continue;
    }
    if (line.startsWith(".")) {
      warnings.push(`Ignored unsupported directive: ${line}`);
      continue;
    }
    const tokens = line.split(/\s+/);
    const element = classifyElement(tokens, warnings);
    if (element) {
      elements.push(element);
    }
  }

  const rows = Math.max(1, Math.ceil(Math.sqrt(elements.length)));
  elements.forEach((element, index) => {
    let symbolId = element.symbolId;
    if (symbolId === "ac-voltage-source" && options?.library &&
        !options.library.some(candidate => candidate.id === symbolId)) {
      symbolId = "voltage-source";
    }
    let symbol =
      options?.library?.find((candidate) => candidate.id === symbolId) ??
      syntheticSymbolForImport(symbolId);
    if (
      (symbolId === "nmos" || symbolId === "pmos") &&
      element.nets.length > symbol.pins.length
    ) {
      const bulkVariant = options?.library?.find(
        (candidate) =>
          candidate.variantOf === symbolId &&
          candidate.pins.some(
            (pin) =>
              pin.role.toLowerCase() === "bulk" ||
              pin.key.toUpperCase() === "B",
          ),
      );
      if (bulkVariant) {
        symbolId = bulkVariant.id;
        symbol = bulkVariant;
      }
    }
    const node: ComponentNode = {
      id: idFactory("node"),
      symbolId,
      reference: element.reference,
      value: element.value,
      x: 180 + (index % rows) * 150,
      y: 140 + Math.floor(index / rows) * 140,
      rotation: 0,
      mirrored: false,
    };
    page.nodes.push(node);
    const representableNets = element.nets.slice(0, symbol.pins.length);
    const omittedNets = element.nets.slice(symbol.pins.length);
    if (omittedNets.length > 0) {
      warnings.push(
        `${element.reference}: ${omittedNets.length} terminal net(s) omitted because ${element.symbolId} is three-terminal.`,
      );
    }
    representableNets.forEach((netName, pinIndex) => {
      const point = nodePinPosition(node, symbol, pinIndex);
      const annotation: Annotation = {
        id: idFactory("label"),
        kind: "net",
        pinAnchor: { deviceId: node.id, pinId: symbol.pins[pinIndex]!.key },
        text: netName,
        x: point.x,
        y: point.y,
        size: 14,
      };
      page.annotations.push(annotation);
    });
  });

  return { page, ...(title ? { title } : {}), warnings };
}

function syntheticSymbolForImport(symbolId: string): SymbolDefinition {
  const pins: Record<string, string[]> = {
    resistor: ["1", "2"],
    capacitor: ["1", "2"],
    inductor: ["1", "2"],
    "voltage-source": ["+", "-"],
    "ac-voltage-source": ["+", "-"],
    "current-source": ["+", "-"],
    diode: ["A", "K"],
    nmos: ["D", "G", "S", "B"],
    pmos: ["D", "G", "S", "B"],
    npn: ["C", "B", "E"],
    pnp: ["C", "B", "E"],
  };
  const keys = pins[symbolId] ?? ["1", "2"];
  return {
    id: symbolId,
    label: symbolId,
    category: "import",
    electrical: true,
    palette: false,
    frame: { x: -24, y: -24, width: 48, height: 48 },
    pins: keys.map((key, index) => ({
      key,
      role: "passive",
      side: index === 0 ? "north" : index === 1 ? "south" : index === 2 ? "west" : "east",
    })),
    file: "",
    svgBody: "",
  };
}
