import { summarizeChanges } from "./agentChanges";
import { objectCount, pageLimit } from "./agentFields";
import { applyLayout } from "./agentLayout";
import { applyObject, checkReference, supplied } from "./agentObjects";
import { readPage } from "./agentRead";
import { applyWiring } from "./agentWiring";
import { embedReferencedDevices } from "./deviceLibraryRegistry";
import type { DeviceLibraryFile, LoadedDeviceLibrary } from "./library";
import { agentRequest, type AgentRequest } from "./agentCommands";
import { addComponent, addWire, mirrorSelection, mirrorSelectionVertical, rotateSelection, updateNode } from "./editor";
import { nodePinPosition, pointsEqual } from "./geometry";
import { commitHistory, createHistory, undoHistory, type HistoryState } from "./history";
import {
  allWires,
  createIdentifier,
  documentIdentifiers,
  pageById,
  parseProjectText,
  serializeProject,
  type SelectionRef,
  type ConnectionAnchor,
  type DrawicDocument,
  type DrawingPage,
  type SymbolDefinition,
} from "./model";
import { findNetGraphViolations } from "./netGraph";
import { routeWireGeometry } from "./routing";

type EditRequest = Extract<AgentRequest, { tool: "edit_page" }>;
type DocumentHistory = HistoryState<DrawicDocument>;

interface Context {
  selection?: readonly SelectionRef[];
  builtIn?: LoadedDeviceLibrary;
  userLibrary?: DeviceLibraryFile | null;
}
type Receipt = {
  fingerprint: string;
  revision: number;
  ids: string[];
  changes: ReturnType<typeof summarizeChanges>;
  undone?: string;
};
const RECEIPT_LIMIT = 128;
const HISTORY_BYTE_LIMIT = 64 * 1024 * 1024;

function pinPosition(page: DrawingPage, library: readonly SymbolDefinition[], anchor: ConnectionAnchor) {
  const node = page.nodes.find((item) => item.id === anchor.deviceId);
  const symbol = library.find((item) => item.id === node?.symbolId);
  const index = symbol?.pins.findIndex((pin) => pin.key === anchor.pinId) ?? -1;
  if (!node || !symbol || index < 0) throw new Error("unknown_pin");
  return nodePinPosition(node, symbol, index);
}

const creates = new Set([
  "place",
  "connect",
  "draw_wire",
  "branch_wire",
  "add_text",
  "add_label",
  "add_shape",
  "add_page",
  "duplicate_page",
]);

function applyBatch(
  document: DrawicDocument,
  library: readonly SymbolDefinition[],
  request: EditRequest,
  context: Context,
) {
  let candidate = document;
  let pageId = request.pageId;
  const used = new Set(documentIdentifiers(document));
  const embedded = new Set(document.embeddedLibrary?.devices.map((item) => item.id));
  let needsSnapshot = false;
  for (const [index, op] of request.operations.entries()) {
    try {
      const page = pageById(candidate, pageId);
      if (creates.has(op.type)) {
        if (used.has(op.id)) throw new Error("duplicate_id");
        used.add(op.id);
      }
      if (
        (op.type === "place" || op.type === "set_device") &&
        op.symbolId &&
        context.builtIn &&
        !context.builtIn.byId.has(op.symbolId) &&
        !embedded.has(op.symbolId)
      )
        needsSnapshot = true;
      if (op.type === "place") {
        const symbol = library.find((item) => item.id === op.symbolId && item.palette);
        if (!symbol) throw new Error("unknown_symbol");
        checkReference(page, op.id, op.reference);
        const { type, symbolId, id, x, y, ...options } = op;
        candidate = addComponent(candidate, page.id, {
          id,
          symbol,
          library,
          point: { x, y },
          placementMode: "agent",
          ...supplied(options),
        });
      } else if (op.type === "transform") {
        if (
          op.x === undefined &&
          op.y === undefined &&
          op.rotation === undefined &&
          op.mirrored === undefined &&
          op.mirroredVertically === undefined
        )
          throw new Error("empty_transform");
        const node = page.nodes.find((item) => item.id === op.id);
        if (!node) throw new Error("unknown_node");
        candidate = updateNode(candidate, page.id, op.id, { x: op.x ?? node.x, y: op.y ?? node.y }, library);
        const selection = [{ kind: "node" as const, id: op.id }];
        for (let turn = 0; turn < (((op.rotation ?? node.rotation) - node.rotation + 360) % 360) / 90; turn++) {
          candidate = rotateSelection(candidate, page.id, selection, library);
        }
        if (op.mirrored !== undefined && op.mirrored !== node.mirrored) {
          candidate = mirrorSelection(candidate, page.id, selection, library);
        }
        if (op.mirroredVertically !== undefined && op.mirroredVertically !== (node.mirroredVertically ?? false)) {
          candidate = mirrorSelectionVertical(candidate, page.id, selection, library);
        }
      } else if (op.type === "connect") {
        const start = pinPosition(page, library, op.start);
        const end = pinPosition(page, library, op.end);
        if (pointsEqual(start, end)) throw new Error("coincident_pins");
        candidate = addWire(candidate, page.id, {
          id: op.id,
          startAnchor: op.start,
          endAnchor: op.end,
          points: routeWireGeometry(page, library, start, end, op.start, op.end),
        });
        if (!allWires(pageById(candidate, page.id)).some(({ wire }) => wire.id === op.id))
          throw new Error("wire_not_created");
      } else if (
        op.type === "edit_wire" ||
        op.type === "draw_wire" ||
        op.type === "branch_wire" ||
        op.type === "move_segment" ||
        op.type === "move_junction"
      ) {
        candidate = applyWiring(candidate, pageId, op, library);
      } else if (
        op.type === "add_page" ||
        op.type === "duplicate_page" ||
        op.type === "rename_page" ||
        op.type === "move_group" ||
        op.type === "align" ||
        op.type === "copy_circuit"
      ) {
        candidate = applyLayout(candidate, pageId, op, library);
        if (op.type === "add_page" || op.type === "duplicate_page") pageId = op.id;
      } else {
        candidate = applyObject(candidate, pageId, op, library);
      }
      const changed = pageById(candidate, pageId);
      if (objectCount(changed) > Math.max(pageLimit, page.id === pageId ? objectCount(page) : 0))
        throw new Error("page_limit");
    } catch (error) {
      throw new Error(
        "operation " +
          (index + 1) +
          " (" +
          op.type +
          "): " +
          (error instanceof Error ? error.message : "invalid_operation"),
      );
    }
  }
  if (candidate === document) throw new Error("no_effect");
  for (const changed of candidate.pages) {
    const previous = document.pages.find((page) => page.id === changed.id);
    if (changed === previous) continue;
    const existing = new Set(previous ? findNetGraphViolations(previous).map((issue) => JSON.stringify(issue)) : []);
    if (findNetGraphViolations(changed).some((issue) => !existing.has(JSON.stringify(issue))))
      throw new Error("invalid_net_graph");
  }
  if (needsSnapshot && context.builtIn) {
    candidate = embedReferencedDevices(candidate, {
      builtIn: context.builtIn,
      userLibrary: context.userLibrary ?? null,
    }).document;
  }
  // Also validate generated IDs, cross-page references and persistence limits.
  parseProjectText(serializeProject(candidate));
  return candidate;
}

export class EditorSession {
  private history: DocumentHistory;
  private readonly listeners = new Set<() => void>();
  private readonly receipts = new Map<string, Receipt>();
  private lastEdit: { requestId: string; pageId: string; revision: number } | null = null;
  private readonly sizes = new WeakMap<DrawicDocument, number>();
  sessionId = createIdentifier("session");
  revision = 0;

  constructor(initial: DrawicDocument) {
    this.history = createHistory(initial);
  }

  snapshot = () => this.history;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // Count a snapshot once when it enters history. Store the estimate, not another copy.
  private size(document: DrawicDocument) {
    const cached = this.sizes.get(document);
    if (cached !== undefined) return cached;
    const size = JSON.stringify(document).length * 2;
    this.sizes.set(document, size);
    return size;
  }

  update = (mutate: (value: DocumentHistory) => DocumentHistory) => {
    const next = mutate(this.history);
    if (next === this.history) return;
    let remaining = HISTORY_BYTE_LIMIT;
    let start = next.past.length;
    while (start > 0 && (remaining -= this.size(next.past[start - 1]!)) >= 0) start--;
    this.history = start ? { ...next, past: next.past.slice(start) } : next;
    this.revision++;
    this.listeners.forEach((listener) => listener());
  };

  replace(document: DrawicDocument) {
    this.sessionId = createIdentifier("session");
    this.revision = 0;
    this.receipts.clear();
    this.lastEdit = null;
    this.history = createHistory(document);
    this.listeners.forEach((listener) => listener());
  }

  // Changes in locally resolved device definitions affect electrical editing even
  // if the project file itself did not change.
  invalidateDeviceContext() {
    this.revision++;
  }

  request(
    raw: unknown,
    activePage: string,
    library: readonly SymbolDefinition[],
    busy: boolean,
    context: Context = {},
  ) {
    const request = agentRequest.parse(raw);
    const version = { sessionId: this.sessionId, revision: this.revision };
    const current = this.history.present;
    if (request.tool === "read_page") {
      const page = pageById(current, request.pageId ?? activePage);
      const selection = page.id === activePage ? (context.selection ?? []) : [];
      return { ...version, busy, activePageId: activePage, ...readPage(page, library, request, current, selection) };
    }
    if (request.sessionId !== this.sessionId) throw new Error("stale_session");
    const fingerprint = JSON.stringify(request);
    const receipt = this.receipts.get(request.requestId);
    if (receipt) {
      if (fingerprint !== receipt.fingerprint) throw new Error("request_id_reused");
      return {
        ...version,
        committedRevision: receipt.revision,
        ids: receipt.ids,
        changes: receipt.changes,
        undone: receipt.undone,
        replayed: true,
      };
    }
    if (request.expectedRevision !== this.revision) throw new Error("revision_conflict");
    if (busy || request.pageId !== activePage) throw new Error("workspace_busy_or_inactive_page");
    let ids: string[];
    let changes: Receipt["changes"];
    const undone = request.tool === "undo_edit" ? request.targetRequestId : undefined;
    if (request.tool === "undo_edit") {
      const previous = this.history.past.at(-1);
      if (
        !previous ||
        this.lastEdit?.requestId !== request.targetRequestId ||
        this.lastEdit.pageId !== activePage ||
        this.lastEdit.revision !== this.revision
      ) {
        throw new Error("undo_not_available");
      }
      ids = this.receipts.get(request.targetRequestId)!.ids;
      changes = summarizeChanges(current, previous, library);
      this.update(undoHistory);
      this.lastEdit = null;
    } else {
      if (this.size(current) > HISTORY_BYTE_LIMIT) throw new Error("undo_limit");
      const candidate = applyBatch(current, library, request, context);
      ids = request.operations.map((op) => op.id);
      changes = summarizeChanges(current, candidate, library);
      if (!(changes.added || changes.modified || changes.removed)) throw new Error("no_effect");
      if (request.dryRun) return { ...version, dryRun: true, ids, changes };
      this.update((history) => commitHistory(history, candidate));
      this.lastEdit = { requestId: request.requestId, pageId: activePage, revision: this.revision };
    }
    this.receipts.set(request.requestId, {
      fingerprint,
      revision: this.revision,
      ids,
      changes,
      ...(undone && { undone }),
    });
    if (this.receipts.size > RECEIPT_LIMIT) this.receipts.delete(this.receipts.keys().next().value!);
    return {
      sessionId: this.sessionId,
      revision: this.revision,
      committedRevision: this.revision,
      ids,
      changes,
      undone,
      replayed: false,
    };
  }
}
