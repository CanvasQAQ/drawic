import { AppTheme, Button, ownsShortcut } from "./ui";
import { AgentControls } from "./components/AgentControls";
import { EditorSession } from "../core/editorSession";
import type { LibraryActions } from "./deviceWorkspace";
import { useCircuitClipboard } from "./useCircuitClipboard";
import { pasteCircuit, selectNet } from "../core/duplicateSelection";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  defaultDeviceValue,
  loadDeviceLibrary,
  parseDeviceLibrary,
  parseDeviceLibraryText,
  serializeDeviceLibraryFile,
  suggestedReference,
  type DeviceLibraryFile,
} from "../core/library";
import {
  embedReferencedDevices,
  mergeDeviceSymbols,
  sameDeviceRecord,
  missingSymbolIds,
} from "../core/deviceLibraryRegistry";
import {
  addComponent,
  duplicateSelection,
  duplicateNode,
  addAnnotation as addAnnotationOperation,
  addShape as addShapeOperation,
  addWire as addWireOperation,
  mirrorSelection,
  mirrorSelectionVertical,
  moveNodes,
  removeSelection,
  renameNet,
  reorderPageObjects,
  resetNodeLabelStyle,
  rotateSelection,
  updateAnnotation,
  updateNode,
  updateNodeLabel,
  updateShape,
  updateNetColorForWire,
  updateDocumentTypography,
  updateNodeReferenceLabel,
  updateWirePoints,
} from "../core/editor";
import { buildConnectivity } from "../core/connectivity";
import { removeWire } from "../core/wireDeletion";
import { runElectricalRules } from "../core/erc";
import { buildSchematicSvg } from "../core/export/svg";
import { symbolLabelPosition } from "../core/geometry";
import {
  commitHistory,
  redoHistory,
  undoHistory,
} from "../core/history";
import {
  allJunctions,
  allWires,
  createDocument,
  createEmptyPage,
  createIdentifier,
  defaultNetName,
  findWire,
  junctionSelectionId,
  pageById,
  parseProjectText,
  serializeProject,
  selectionOnPage,
  type Annotation,
  type Diagnostic,
  type ConnectionAnchor,
  type DrawicDocument,
  type DrawingPage,
  type Point,
  type SelectionRef,
  type ShapeKind,
  type SymbolDefinition,
} from "../core/model";
import {
  addJunction,
  addPage,
  deletePage,
  duplicatePage,
  movePageToIndex,
  renamePage,
} from "../core/project";
import { exportSpice, importSpice } from "../core/spice";
import { canonicalizeDocumentNetGraph } from "../core/netGraph";
import type { LayerDirection } from "../core/zOrder";
import type { AppCommand, OpenProjectPayload } from "../shared/bridge";
import builtInDeviceLibraryJson from "./assets/device-libraries/drawic-built-in.drawiclib.json";
import { PageBar } from "./components/PageBar";
import {
  ConsolePanel,
  type ConsoleLevel,
  type EditorLogEntry,
} from "./components/ConsolePanel";
import { ExportDialog, NameDialog, UnsavedDialog } from "./components/Dialogs";
import { DraftStatus } from "./components/CommitField";
import { CanvasContextBar } from "./components/CanvasContextBar";
import { ErcPanel } from "./components/ErcPanel";
import { Icon } from "./components/Icons";
import { LibraryPanel } from "./components/LibraryPanel";
import { PropertiesPanel } from "./components/PropertiesPanel";
import { DeviceLibraryScreen } from "./components/DeviceLibraryScreen";
import {
  SchematicCanvas,
  type CanvasInlineEditingTarget,
} from "./components/SchematicCanvas";
import { Toolbar, type EditorTool } from "./components/Toolbar";
import { TitleBar } from "./components/TitleBar";
import {
  beginHistoryPreview,
  commitHistoryPreviewMutation,
  createHistoryPreview,
  finishHistoryPreview,
  resetHistoryPreview,
} from "./historyPreview";
import {
  applyThemeToDocument,
  persistTheme,
  readThemePreference, effectiveTheme, SYSTEM_DARK_QUERY,
  type ThemePreference,
} from "./theme";

const builtInLibraryFile = parseDeviceLibrary(builtInDeviceLibraryJson);
const builtInLibrary = loadDeviceLibrary(builtInLibraryFile);

type NameDialogState =
  | { kind: "new-page"; initial: string }
  | { kind: "rename-page"; initial: string; pageId: string }
  | null;

type PendingAction = () => void | Promise<void>;
type ExportKind = "svg" | "png" | "pdf";

function projectNameFromPath(path: string | null): string {
  if (!path) {
    return "Untitled";
  }
  return (
    path
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.drawic\.json$/i, "") ?? "Untitled"
  );
}

function nextPageName(document: DrawicDocument): string {
  let index = document.pages.length + 1;
  while (document.pages.some((page) => page.name === `Page ${index}`)) {
    index += 1;
  }
  return `Page ${index}`;
}

// Canvas pointer handlers can unmount the current field before native blur.
function finishFieldEdit(target?: EventTarget | null) {
  const field = window.document.activeElement;
  if (field instanceof HTMLElement && field !== target && field.closest("[data-commit-field]")) field.blur();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function App() {
  const [initialDocument] = useState(() => createDocument());
  const [activePageId, setActivePageId] = useState(
    () => initialDocument.pages[0]?.id ?? "",
  );
  const [session] = useState(() => new EditorSession(initialDocument));
  const history = React.useSyncExternalStore(session.subscribe, session.snapshot);
  const setHistory = session.update;
  const workspace = useRef<LibraryActions | null>(null);
  const [fieldDirty, setFieldDirty] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const draftFile = useRef<DeviceLibraryFile | null>(null);
  const [savedText, setSavedText] = useState(() => serializeProject(initialDocument));
  const [filePath, setFilePath] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectionRef[]>([]);
  const [inlineEditing, setInlineEditing] =
    useState<CanvasInlineEditingTarget | null>(null);
  const [tool, setTool] = useState<EditorTool>("select");
  const [placementSymbol, setPlacementSymbol] = useState<SymbolDefinition | null>(null);
  const [libraryVisible, setLibraryVisible] = useState(true);
  const [propertiesVisible, setPropertiesVisible] = useState(false);
  const [ercOpen, setErcOpen] = useState(false);
  const [diagnosticPin, setDiagnosticPin] = useState<ConnectionAnchor | null>(null);
  const [recentDevices, setRecentDevices] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const [viewControlsHost, setViewControlsHost] = useState<HTMLDivElement | null>(null);
  const [logs, setLogs] = useState<EditorLogEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [deviceLibraryOpen, setDeviceLibraryOpen] = useState(false);
  const [userLibraryFile, setUserLibraryFile] = useState<DeviceLibraryFile | null>(
    null,
  );
  const [savedUserLibraryFile, setSavedUserLibraryFile] =
    useState<DeviceLibraryFile | null>(null);
  const [pendingTextAnnotationId, setPendingTextAnnotationId] = useState<string | null>(null);
  const [pendingNoteShapeId, setPendingNoteShapeId] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => readThemePreference());
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.(SYSTEM_DARK_QUERY).matches ?? true);
  const theme = effectiveTheme(themePreference, systemDark);
  useEffect(() => {
    if (themePreference !== "system" || !window.matchMedia) return;
    const media = window.matchMedia(SYSTEM_DARK_QUERY);
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [themePreference]);
  const [recovery, setRecovery] = useState<{
    content: string;
    savedAt: string;
  } | null>(null);
  const launchChecked = useRef(false);
  const recoveryChecked = useRef(false);
  const [libraryLoad, setLibraryLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [libraryError, setLibraryError] = useState("");
  const logSequence = useRef(0);
  const historyPreview = useRef(createHistoryPreview<DrawicDocument>());

  draftFile.current = userLibraryFile;
  const document = history.present;
  const library = useMemo(
    () =>
      mergeDeviceSymbols({
        builtIn: builtInLibrary,
        ...(document.embeddedLibrary
          ? { embedded: loadDeviceLibrary(document.embeddedLibrary) }
          : {}),
        ...(userLibraryFile
          ? { user: loadDeviceLibrary(userLibraryFile) }
          : {}),
      }),
    [document.embeddedLibrary, userLibraryFile],
  );
  const observedUserLibrary = useRef(userLibraryFile);
  React.useLayoutEffect(() => {
    if (observedUserLibrary.current !== userLibraryFile) {
      session.invalidateDeviceContext();
      observedUserLibrary.current = userLibraryFile;
    }
  }, [session, userLibraryFile]);
  const page = useMemo(
    () => document.pages.find((candidate) => candidate.id === activePageId) ?? document.pages[0]!,
    [activePageId, document],
  );
  const serialized = useMemo(() => serializeProject(document), [document]);
  const pageConnectivity = useMemo(
    () => buildConnectivity(page, library),
    [library, page],
  );
  const diagnostics = useMemo(
    () => runElectricalRules(page, library, pageConnectivity),
    [page, library, pageConnectivity],
  );
  const userLibraryText = useMemo(
    () =>
      userLibraryFile ? serializeDeviceLibraryFile(userLibraryFile) : null,
    [userLibraryFile],
  );
  const savedUserLibraryText = useMemo(
    () =>
      savedUserLibraryFile
        ? serializeDeviceLibraryFile(savedUserLibraryFile)
        : null,
    [savedUserLibraryFile],
  );
  const userLibraryDirty = userLibraryText !== savedUserLibraryText;
  const dirty = fieldDirty || serialized !== savedText;
  const exportPreview = useMemo(() => {
    if (!exportOpen) return null;
    try {
      const svg = buildSchematicSvg(page, library, document.typography ? { typography: document.typography } : {});
      return { svg, url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }, [exportOpen, page, library, document.typography]);
  const selectionKey = useMemo(
    () =>
      selection
        .map((item) => `${item.kind}:${item.id}:${item.label ?? ""}`)
        .join("|"),
    [selection],
  );
  const commitDocument = useCallback((next: DrawicDocument) => {
    setHistory((current) => commitHistory(current, next));
  }, []);

  const startHistoryPreview = useCallback(() => {
    beginHistoryPreview(historyPreview.current, history.present);
  }, [history.present]);

  const endHistoryPreview = useCallback(() => {
    const base = historyPreview.current.base;
    resetHistoryPreview(historyPreview.current);
    if (base === null) {
      return;
    }
    setHistory((current) => finishHistoryPreview(current, base));
  }, []);

  const commitMutation = useCallback((mutation: (current: DrawicDocument) => DrawicDocument) => {
    const previewing = historyPreview.current.active;
    setHistory((current) =>
      commitHistoryPreviewMutation(current, mutation, previewing),
    );
  }, []);

  const appendLog = useCallback(
    (message: string, level: ConsoleLevel = "info") => {
      logSequence.current += 1;
      const entry: EditorLogEntry = {
        id: `log_${logSequence.current}`,
        at: new Date().toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
        level,
        message,
      };
      setLogs((current) => [...current.slice(-199), entry]);
      if (level === "error" || level === "warning") {
        setConsoleOpen(true);
      }
    },
    [],
  );

  const gestureActive = useRef(false);
  const markGesture = useCallback((busy: boolean) => { gestureActive.current = busy; }, []);
  React.useLayoutEffect(() => window.drawic.agent?.onRequest((id, request) => {
    try {
      const focused = window.document.activeElement;
      const typing = focused instanceof HTMLElement && (focused.isContentEditable || focused.matches("input, textarea, select"));
      const busy = Boolean(historyPreview.current.active || gestureActive.current || inlineEditing || deviceLibraryOpen || pendingAction || nameDialog || recovery || exportOpen || typing);
      const result = session.request(request, page.id, library, busy, {
        selection, builtIn: builtInLibrary, userLibrary: userLibraryFile,
      });
      if ("committedRevision" in result && !result.replayed) {
        const { added, modified, removed } = result.changes;
        if (removed && selection.length) {
          const current = pageById(session.snapshot().present, page.id);
          setSelection(selectionOnPage(current, selection));
        }
        setDiagnosticPin(null);
        appendLog((result.undone ? "Agent undo" : "Agent edit") +
          " · " + added + " added, " + modified + " modified, " + removed + " removed", "success");
      }
      if (JSON.stringify(result).length > 240000) throw new Error("response_limit");
      window.drawic.agent?.reply(id,result);
    } catch (e) {
      const error = errorMessage(e).slice(0,300);
      appendLog("Agent: " + error, "warning");
      window.drawic.agent?.reply(id,{error, sessionId:session.sessionId, revision:session.revision});
    }
  }), [appendLog, session, page, library, inlineEditing, deviceLibraryOpen, pendingAction, nameDialog, recovery, exportOpen, selection, userLibraryFile]);

  const startPaste = useCallback(() => {
    endHistoryPreview();
    setTool("select");
    setPlacementSymbol(null);
    setSelection([]);
    setDiagnosticPin(null);
    setErcOpen(false);
  }, [endHistoryPreview]);
  const { copy, paste, preview, cancel: cancelPaste, clear: clearClipboard, canPaste, notice } =
    useCircuitClipboard(page, library, selection,
      !deviceLibraryOpen && !inlineEditing && !nameDialog && !pendingAction && !exportOpen,
      startPaste);

  const placeCircuit = useCallback((prepared: DrawingPage, delta: Point) => {
    const result = pasteCircuit(document, page.id, prepared, delta);
    commitDocument(result.document);
    setSelection(result.selection);
    setErcOpen(false);
    cancelPaste();
  }, [cancelPaste, commitDocument, document, page.id]);

  const expandNets = useCallback((items: readonly SelectionRef[]) => {
    const next = [...items];
    for (const item of items) {
      if (item.kind !== "wire") continue;
      for (const ref of selectNet(page, item.id)) {
        if (!next.some(entry => entry.kind === ref.kind && entry.id === ref.id)) next.push(ref);
      }
    }
    setSelection(next);
  }, [page]);

  const replaceDocument = useCallback(
    (next: DrawicDocument, saved: string | null, path: string | null, resetHistory = true) => {
      resetHistoryPreview(historyPreview.current);
      clearClipboard();
      if (resetHistory) {
        session.replace(next);
      } else {
        commitDocument(next);
      }
      if (saved !== null) {
        setSavedText(saved);
      }
      setFilePath(path);
      setActivePageId(next.pages[0]?.id ?? "");
      setSelection([]);
      setPlacementSymbol(null);
      setDiagnosticPin(null);
      setTool("select");
      setErcOpen(false);
    },
    [commitDocument, clearClipboard],
  );

  const saveProject = useCallback(
    async (forceDialog = false): Promise<boolean> => {
      try {
        finishFieldEdit();
        const savingSession = session.sessionId;
        const savingDocument = session.snapshot().present;
        const embedded = embedReferencedDevices(savingDocument, {
          builtIn: builtInLibrary,
          ...(draftFile.current ? { userLibrary: draftFile.current } : {}),
        });
        const content = serializeProject(embedded.document);
        const result = await window.drawic.saveProject({
          path: forceDialog ? null : filePath,
          suggestedName: projectNameFromPath(filePath),
          content,
          projectId: savingDocument.id,
        });
        if (result.canceled || !result.path || session.sessionId !== savingSession) {
          return false;
        }
        setFilePath(result.path);
        setHistory((current) =>
          current.present === savingDocument
            ? { ...current, present: embedded.document }
            : current,
        );
        setSavedText(content);
        await window.drawic.clearRecovery(savingDocument.id);
        appendLog(`Saved ${projectNameFromPath(result.path)}.drawic.json`, "success");
        if (embedded.missing.length > 0) {
          appendLog(
            `Saved without ${embedded.missing.length} device definition(s): ${embedded.missing.join(", ")}.`,
            "warning",
          );
        }
        return session.sessionId === savingSession && session.snapshot().present === embedded.document;
      } catch (error) {
        appendLog(`Save failed: ${errorMessage(error)}`, "error");
        return false;
      }
    },
    [appendLog, filePath, session],
  );

  const loadOpenPayload = useCallback(
    (payload: OpenProjectPayload) => {
      try {
        const parsed = parseProjectText(payload.content);
        const normalized = canonicalizeDocumentNetGraph(parsed);
        replaceDocument(normalized, serializeProject(parsed), payload.path);
        const embedded = parsed.embeddedLibrary
          ? loadDeviceLibrary(parsed.embeddedLibrary)
          : undefined;
        const missing = missingSymbolIds(normalized, {
          builtIn: builtInLibrary,
          ...(embedded ? { embedded } : {}),
          ...(userLibraryFile
            ? { user: loadDeviceLibrary(userLibraryFile) }
            : {}),
        });
        if (missing.length > 0) {
          appendLog(
            `Opened with ${missing.length} missing device definition(s): ${missing.join(", ")}.`,
            "warning",
          );
        }
        appendLog(`Opened ${projectNameFromPath(payload.path)}.drawic.json`, "success");
      } catch (error) {
        appendLog(`Could not open project: ${errorMessage(error)}`, "error");
      }
    },
    [appendLog, replaceDocument, userLibraryFile],
  );

  const guardUnsaved = useCallback(
    (action: PendingAction) => {
      if (dirty) {
        finishFieldEdit();
        setPendingAction(() => action);
      } else {
        void action();
      }
    },
    [dirty],
  );

  const newProject = useCallback(() => {
    guardUnsaved(() => {
      const next = createDocument();
      replaceDocument(next, serializeProject(next), null);
      appendLog("Started a new Drawic project.");
    });
  }, [appendLog, guardUnsaved, replaceDocument]);

  const openProject = useCallback(() => {
    guardUnsaved(async () => {
      try {
        const payload = await window.drawic.openProject();
        if (payload) {
          loadOpenPayload(payload);
        }
      } catch (error) {
        appendLog(`Open failed: ${errorMessage(error)}`, "error");
      }
    });
  }, [appendLog, guardUnsaved, loadOpenPayload]);

  const importSpiceFile = useCallback(async () => {
    try {
      const payload = await window.drawic.importSpice();
      if (!payload) {
        return;
      }
      const imported = importSpice(payload.content, {
        pageName:
          payload.path
            .split(/[\\/]/)
            .at(-1)
            ?.replace(/\.[^.]+$/, "") ?? "Imported SPICE",
        library,
      });
      commitMutation((current) => addPage(current, imported.page));
      setActivePageId(imported.page.id);
      setSelection([]);
      setTool("select");
      const warningText =
        imported.warnings.length > 0 ? ` ${imported.warnings.length} warning(s).` : "";
      appendLog(
        `Imported ${imported.page.nodes.length} SPICE element(s) into ${imported.page.name}.${warningText}`,
        imported.warnings.length > 0 ? "warning" : "success",
      );
    } catch (error) {
      appendLog(`SPICE import failed: ${errorMessage(error)}`, "error");
    }
  }, [appendLog, commitMutation, library]);

  const exportDiagram = useCallback(
    async (kind: ExportKind) => {
      setExportOpen(false);
      try {
        const activePage = pageById(history.present, activePageId);
        const svg = exportPreview?.svg ?? buildSchematicSvg(activePage, library, {
          ...(document.typography
            ? { typography: document.typography }
            : {}),
        });
        const result = await window.drawic.exportSchematic({
          kind,
          suggestedName: `${projectNameFromPath(filePath)}-${activePage.name}`,
          svg,
        });
        if (!result.canceled && result.path) {
          appendLog(
            `Exported ${kind.toUpperCase()} (${result.bytes?.toLocaleString() ?? "?"} bytes).`,
            "success",
          );
        }
      } catch (error) {
        appendLog(`Export failed: ${errorMessage(error)}`, "error");
      }
    },
    [activePageId, appendLog, document.typography, exportPreview, filePath, history.present, library],
  );

  const saveSpiceFile = useCallback(async () => {
    try {
      const activePage = pageById(history.present, activePageId);
      const result = exportSpice(activePage, library);
      const saved = await window.drawic.saveSpice(
        `${projectNameFromPath(filePath)}-${activePage.name}`,
        result.text,
      );
      if (!saved.canceled && saved.path) {
        const unsupported =
          result.unsupportedDevices.length > 0
            ? ` ${result.unsupportedDevices.length} device(s) were explicitly omitted.`
            : "";
        appendLog(`Exported SPICE netlist.${unsupported}`, "success");
      }
    } catch (error) {
      appendLog(`SPICE export failed: ${errorMessage(error)}`, "error");
    }
  }, [activePageId, appendLog, filePath, history.present, library]);

  const runErc = useCallback(() => setErcOpen(true), []);
  const goToDiagnostic = (item: Diagnostic) => {
    const { itemId, pinId } = item;
    if (!itemId) return;
    changeTool("select");
    if (page.nodes.some(node => node.id === itemId)) {
      setSelection([{ kind: "node", id: itemId }]);
      if (pinId) setDiagnosticPin({ deviceId: itemId, pinId });
    } else if (findWire(page, itemId)) {
      setSelection([{ kind: "wire", id: itemId }]);
    } else if (page.annotations.some(annotation => annotation.id === itemId)) {
      setSelection([{ kind: "annotation", id: itemId }]);
    }
    setErcOpen(false);
  };

  const undo = useCallback(() => {
    cancelPaste();
    endHistoryPreview();
    setHistory((current) => undoHistory(current));
    setErcOpen(false);
  }, [cancelPaste, endHistoryPreview]);

  const redo = useCallback(() => {
    cancelPaste();
    endHistoryPreview();
    setHistory((current) => redoHistory(current));
    setErcOpen(false);
  }, [cancelPaste, endHistoryPreview]);

  useEffect(() => {
    endHistoryPreview();
  }, [activePageId, endHistoryPreview, selectionKey]);

  const deleteSelection = useCallback(() => {
    if (selection.length === 0) {
      return;
    }
    const item = selection.length === 1 ? selection[0] : undefined;
    commitMutation((current) => {
      if (item?.kind === "wire") {
        return findWire(pageById(current, activePageId), item.id)
          ? removeWire(current, activePageId, item.id, library)
          : current;
      }
      return removeSelection(current, activePageId, selection);
    });
    setSelection([]);
    setErcOpen(false);
  }, [activePageId, commitMutation, selection, library]);

  const rotateSelected = useCallback(() => {
    commitMutation((current) =>
      rotateSelection(current, activePageId, selection, library),
    );
    setErcOpen(false);
  }, [activePageId, commitMutation, library, selection]);

  const reorderSelected = useCallback(
    (direction: LayerDirection) => {
      const ids = selection
        .filter(
          (item) =>
            item.kind === "node" ||
            item.kind === "wire" ||
            item.kind === "annotation" ||
            item.kind === "shape",
        )
        .map((item) => item.id);
      if (ids.length === 0) {
        return;
      }
      commitMutation((current) =>
        reorderPageObjects(current, page.id, ids, direction),
      );
      setErcOpen(false);
    },
    [commitMutation, page.id, selection],
  );

  const duplicateSelectedObjects = useCallback(() => {
    const result = duplicateSelection(document, page.id, selection, library);
    if (result.document === document) {
      return;
    }
    commitDocument(result.document);
    setSelection(result.selection);
    setErcOpen(false);
  }, [commitDocument, document, library, page.id, selection]);

  const mirrorSelected = useCallback(() => {
    commitMutation((current) =>
      mirrorSelection(current, activePageId, selection, library),
    );
    setErcOpen(false);
  }, [activePageId, commitMutation, library, selection]);

  const mirrorSelectedVertical = useCallback(() => {
    commitMutation((current) =>
      mirrorSelectionVertical(current, activePageId, selection, library),
    );
    setErcOpen(false);
  }, [activePageId, commitMutation, library, selection]);

  const placeAt = useCallback(
    (point: Point, rotation: 0 | 90 | 180 | 270 = 0) => {
      if (!placementSymbol) {
        return;
      }
      const active = pageById(history.present, activePageId);
      const reference = suggestedReference(
        placementSymbol,
        active.nodes.map((node) => node.reference),
      );
      const id = createIdentifier("node");
      commitMutation((current) => {
        const placed = addComponent(current, activePageId, {
          symbol: placementSymbol,
          reference,
          value: defaultDeviceValue(placementSymbol.id, placementSymbol),
          point,
          id,
          library,
          rotation,
        });
        // Keep edits to the library from changing pins in an unsaved drawing.
        if (builtInLibrary.byId.has(placementSymbol.id) ||
            current.embeddedLibrary?.devices.some(device => device.id === placementSymbol.id)) return placed;
        return embedReferencedDevices(placed, {
          builtIn: builtInLibrary, userLibrary: draftFile.current,
        }).document;
      });
      setSelection([{ kind: "node", id }]);
      setRecentDevices(previous => previous[0] === placementSymbol.id ? previous :
        [placementSymbol.id, ...previous.filter(id => id !== placementSymbol.id)].slice(0, 4));
      appendLog(`Placed ${reference}. Placement remains active.`);
    },
    [activePageId, appendLog, commitMutation, history.present, library, placementSymbol],
  );

  const addWire = useCallback(
    (
      points: Point[],
      anchors?: {
        startAnchor?: { deviceId: string; pinId: string };
        endAnchor?: { deviceId: string; pinId: string };
      },
      junctionPoints?: Point[],
    ) => {
      const id = createIdentifier("wire");
      commitMutation((current) =>
        addWireOperation(current, activePageId, {
          points,
          id,
          ...(junctionPoints && junctionPoints.length > 0
            ? { junctionPoints }
            : {}),
          ...anchors,
        }),
      );
      setSelection([{ kind: "wire", id }]);
      setDiagnosticPin(null);
      setErcOpen(false);
    },
    [activePageId, commitMutation],
  );

  const addJunctionPoint = useCallback(
    (point: Point) => {
      const next = addJunction(document, activePageId, point);
      if (next === document) return;
      commitDocument(next);
      appendLog("Junction added. Crossing wires now share a net at this point.");
      setErcOpen(false);
    },
    [activePageId, appendLog, commitDocument, document],
  );

  const duplicateDevice = useCallback(
    (
      nodeId: string,
      delta: Point,
      rotation: 0 | 90 | 180 | 270 = 0,
    ) => {
      const id = createIdentifier("node");
      commitMutation((current) =>
        duplicateNode(
          current,
          activePageId,
          nodeId,
          delta,
          library,
          id,
          undefined,
          rotation,
        ),
      );
      setSelection([{ kind: "node", id }]);
      setErcOpen(false);
      appendLog("Device duplicated.");
      if (tool === "duplicate") {
        setTool("select");
      }
    },
    [activePageId, appendLog, commitMutation, library, tool],
  );

  const updateWire = useCallback(
    (wireId: string, points: Point[]) => {
      commitMutation((current) =>
        updateWirePoints(current, page.id, wireId, points),
      );
      setErcOpen(false);
    },
    [commitMutation, page.id],
  );

  const addDrawingShape = useCallback(
    (
      kind: ShapeKind,
      bounds: { x: number; y: number; width: number; height: number },
    ) => {
      const id = createIdentifier("shape");
      commitMutation((current) =>
        addShapeOperation(current, page.id, { ...bounds, kind, id }),
      );
      setSelection([{ kind: "shape", id }]);
      setErcOpen(false);
      if (kind === "note") {
        setPendingNoteShapeId(id);
      } else {
        setTool("select");
      }
    },
    [commitMutation, page.id],
  );

  const addLabel = useCallback(
    (kind: Annotation["kind"], point: Point, wireId?: string) => {
      const active = pageById(history.present, activePageId);
      let text = "Text";
      if (kind === "net") {
        const wires = allWires(active);
        text =
          (wireId && pageConnectivity.netNameByWire.get(wireId)) ??
          defaultNetName(
            Math.max(
              0,
              wires.findIndex(({ wire }) => wire.id === wireId),
            ),
          );
      }
      const id = createIdentifier("annotation");
      commitMutation((current) =>
        addAnnotationOperation(current, activePageId, {
          kind,
          text,
          point,
          id,
          ...(wireId ? { wireId } : {}),
        }),
      );
      setSelection([{ kind: "annotation", id }]);
      setErcOpen(false);
      if (kind === "text") {
        setPendingTextAnnotationId(id);
      }
      appendLog(
        kind === "net"
          ? "Net label added to the wire. Edit its name in Properties."
          : "Text added. Type directly on the canvas.",
      );
    },
    [activePageId, appendLog, commitMutation, history.present, pageConnectivity],
  );

  const updateNetName = useCallback(
    (wireId: string, name: string) => {
      const active = pageById(history.present, activePageId);
      const located = findWire(active, wireId);
      if (!located) {
        return;
      }
      const wireIds = located.net.wires.map((wire) => wire.id);
      const annotationIds = active.annotations
        .filter(
          (annotation) =>
            annotation.netId === located.net.id,
        )
        .map((annotation) => annotation.id);
      commitMutation((current) =>
        renameNet(
          current,
          activePageId,
          wireIds,
          annotationIds,
          name,
        ),
      );
      setErcOpen(false);
    },
    [
      activePageId,
      commitMutation,
      history.present,
      pageConnectivity,
    ],
  );

  const updateNetColor = useCallback(
    (wireId: string, color: string | null) => {
      commitMutation((current) =>
        updateNetColorForWire(current, activePageId, wireId, color),
      );
      setErcOpen(false);
    },
    [activePageId, commitMutation],
  );

  const updateTypography = useCallback(
    (patch: Parameters<typeof updateDocumentTypography>[1]) => {
      commitMutation((current) =>
        updateDocumentTypography(current, patch, library),
      );
    },
    [commitMutation, library],
  );

  const resetNodeLabelAppearance = useCallback(
    (nodeId: string, label: "reference" | "value") => {
      commitMutation((current) =>
        resetNodeLabelStyle(
          current,
          page.id,
          nodeId,
          label,
          library,
        ),
      );
    },
    [commitMutation, library, page.id],
  );

  const updateReferenceLabel = useCallback(
    (
      nodeId: string,
      reference: string,
      runs: Parameters<typeof updateNodeReferenceLabel>[4],
    ) => {
      commitMutation((current) =>
        updateNodeReferenceLabel(
          current,
          page.id,
          nodeId,
          reference,
          runs,
        ),
      );
    },
    [commitMutation, page.id],
  );

  const moveSelected = useCallback(
    (delta: Point) => {
      const ids = selection.filter((item) => item.kind === "node").map((item) => item.id);
      if (ids.length > 0) {
        commitMutation((current) =>
          moveNodes(current, activePageId, ids, delta, library),
        );
        setErcOpen(false);
      }
    },
    [activePageId, commitMutation, library, selection],
  );

  const changeTool = useCallback((nextTool: EditorTool) => {
    cancelPaste();
    setDiagnosticPin(null);
    setTool(nextTool);
    if (nextTool !== "place") {
      setPlacementSymbol(null);
    }
    if (nextTool === "net-label") {
      appendLog("Net Label: click a wire to attach a visible network name.");
    } else if (nextTool === "junction") {
      appendLog("Junction: click where wires should become one network.");
    } else if (nextTool === "duplicate") {
      appendLog("Duplicate: click a device to copy it.");
    }
  }, [cancelPaste, appendLog]);

  const canDuplicateGroup = selection.length > 1 && selection.some(item =>
    item.kind === "node" || item.kind === "shape" || (item.kind === "annotation" &&
      page.annotations.some(label => label.id === item.id && label.kind === "text")));
  const activateTool = useCallback((next: EditorTool) => {
    if (next === "duplicate" && canDuplicateGroup) {
      changeTool("select");
      duplicateSelectedObjects();
    } else {
      changeTool(next);
    }
  }, [canDuplicateGroup, changeTool, duplicateSelectedObjects]);

  const chooseSymbol = useCallback((symbol: SymbolDefinition) => {
    cancelPaste();
    setDiagnosticPin(null);
    setPlacementSymbol(symbol);
    setTool("place");
    appendLog(`Placement mode: ${symbol.label}. Escape finishes continuous placement.`);
  }, [cancelPaste, appendLog]);

  React.useLayoutEffect(() => {
    changeTool("select");
    setErcOpen(false);
  }, [page.id, document.id, changeTool]);

  useEffect(() => {
    if (diagnosticPin && !diagnostics.some(item =>
      item.itemId === diagnosticPin.deviceId && item.pinId === diagnosticPin.pinId
    )) setDiagnosticPin(null);
  }, [diagnosticPin, diagnostics]);

  const createPageWithName = useCallback(
    (name: string) => {
      const nextPage = createEmptyPage(name, createIdentifier("page"));
      commitMutation((current) => addPage(current, nextPage));
      setActivePageId(nextPage.id);
      setSelection([]);
      setTool("select");
      setNameDialog(null);
      appendLog(`Created page ${name}.`);
    },
    [appendLog, commitMutation],
  );

  const renamePageById = useCallback(
    (pageId: string, name: string) => {
      commitMutation((current) => renamePage(current, pageId, name));
      setNameDialog(null);
    },
    [commitMutation],
  );

  const duplicatePageById = useCallback(
    (pageId: string) => {
      const newPageId = createIdentifier("page");
      commitMutation((current) =>
        duplicatePage(current, pageId, { idFactory: createIdentifier, pageId: newPageId }),
      );
      setActivePageId(newPageId);
      setSelection([]);
      setErcOpen(false);
      appendLog("Page duplicated.");
    },
    [appendLog, commitMutation],
  );

  const deletePageById = useCallback(
    (pageId: string) => {
      if (document.pages.length <= 1) {
        return;
      }
      const index = document.pages.findIndex((candidate) => candidate.id === pageId);
      const fallback = document.pages[index - 1] ?? document.pages[index + 1];
      commitMutation((current) => deletePage(current, pageId));
      if (pageId === activePageId && fallback) {
        setActivePageId(fallback.id);
      }
      setSelection([]);
      setErcOpen(false);
    },
    [activePageId, commitMutation, document.pages],
  );

  const movePageTo = useCallback(
    (pageId: string, index: number) => {
      commitMutation((current) => movePageToIndex(current, pageId, index));
    },
    [commitMutation],
  );

  const exportOpenHandler = useCallback(() => setExportOpen(true), []);

  const savePinAudit = useCallback(async (content: string) => {
    return window.drawic.savePinAudit({
      suggestedName: "drawic-pin-direction-audit",
      content,
    });
  }, []);

  const openDeviceLibrary = useCallback(() => {
    cancelPaste();
    setDeviceLibraryOpen(true);
  }, [cancelPaste]);

  const saveUserLibrary = useCallback(async (file?: DeviceLibraryFile): Promise<boolean> => {
    const next = file ?? draftFile.current;
    if (libraryLoad !== "ready" || !next) return false;
    const content = serializeDeviceLibraryFile(next);
    if (savedUserLibraryText === content) return true;
    try {
      await window.drawic.saveUserDeviceLibrary({ content });
      setSavedUserLibraryFile(next);
      appendLog("Saved the custom device library.", "success");
      return true;
    } catch (error) {
      appendLog(`Device library save failed: ${errorMessage(error)}`, "error");
      return false;
    }
  }, [appendLog, libraryLoad, savedUserLibraryText]);

  const importUserLibrary = useCallback(
    () => window.drawic.importDeviceLibrary(),
    [],
  );

  const exportUserLibrary = useCallback(
    (library: DeviceLibraryFile) =>
      window.drawic.exportDeviceLibrary({
        suggestedName: "drawic-user-devices",
        content: serializeDeviceLibraryFile(library),
      }),
    [],
  );

  const refreshEmbeddedDevices = useCallback((apply = false) => {
    const result = embedReferencedDevices(history.present, {
      builtIn: builtInLibrary,
      ...(userLibraryFile ? { userLibrary: userLibraryFile } : {}),
      refreshExisting: true,
    });
    if (result.incompatiblePins.length) {
      const details = result.incompatiblePins.slice(0, 3).map(issue =>
        `${issue.page}: ${issue.device} pin ${issue.pin} (attachment ${issue.wire})`);
      return { kind: "error" as const, message: `Refresh blocked. ${result.incompatiblePins.length} connected endpoint(s) reference missing pins. ${details.join("; ")}. Project devices were kept.` };
    }
    const previous = new Map(history.present.embeddedLibrary?.devices.map(record => [record.id, record]));
    const changed = new Set(result.document.embeddedLibrary?.devices.flatMap(record => {
      const old = previous.get(record.id);
      return old && sameDeviceRecord(old, record) ? [] : [record.id];
    }));
    const counts = history.present.pages.map(page =>
      page.nodes.filter(node => changed.has(node.symbolId)).length).filter(Boolean);
    const instances = counts.reduce((sum, count) => sum + count, 0);
    const missing = result.missing.length ? ` Missing devices: ${result.missing.join(", ")}.` : "";
    if (!changed.size) return { kind: "info" as const, message: "No device updates available." + missing };
    const scope = `${instances} instance${instances === 1 ? "" : "s"} on ${counts.length} page${counts.length === 1 ? "" : "s"}`;
    if (!apply) return { kind: "confirm" as const,
      message: `Update ${scope} from the current library? This includes pending library edits. You can undo the update.` + missing };
    commitDocument(result.document);
    return { kind: "success" as const, message: `Updated ${scope}.` + missing };
  }, [commitDocument, history.present, userLibraryFile]);

  useEffect(() => {
    window.drawic.setDocumentDirty(dirty || userLibraryDirty || editorDirty);
  }, [dirty, userLibraryDirty, editorDirty]);

  useEffect(() => {
    if (libraryLoad !== "loading") return;
    let cancelled = false;
    void window.drawic.loadUserDeviceLibrary().then(content => {
      if (cancelled) return;
      const parsed = content === null ? null : parseDeviceLibraryText(content, { sanitize: true });
      setUserLibraryFile(parsed);
      setSavedUserLibraryFile(parsed);
      setLibraryLoad("ready");
      setLibraryError("");
    }).catch(error => {
      if (cancelled) return;
      setLibraryLoad("failed");
      setLibraryError(errorMessage(error));
      appendLog(`Could not load custom devices: ${errorMessage(error)}`, "warning");
    });
    return () => { cancelled = true; };
  }, [appendLog, libraryLoad]);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);
  useEffect(() => {
    persistTheme(themePreference);
    window.drawic.setAppearance?.(themePreference);
  }, [themePreference]);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const timer = window.setTimeout(() => {
      void window.drawic
        .checkpoint({ projectId: document.id, content: serialized })
        .catch((error) =>
          appendLog(`Recovery checkpoint failed: ${errorMessage(error)}`, "error"),
        );
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [appendLog, dirty, document.id, serialized]);

  useEffect(() => {
    if (launchChecked.current) {
      return;
    }
    launchChecked.current = true;
    void window.drawic
      .getLaunchProject()
      .then((payload) => {
        if (payload) {
          loadOpenPayload(payload);
        }
      })
      .catch((error) =>
        appendLog(`Launch file failed: ${errorMessage(error)}`, "error"),
      );
  }, [appendLog, loadOpenPayload]);

  useEffect(() => {
    if (recoveryChecked.current) {
      return;
    }
    recoveryChecked.current = true;
    void window.drawic
      .getRecovery()
      .then((payload) => {
        if (payload) {
          setRecovery({ content: payload.content, savedAt: payload.savedAt });
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!document.pages.some((candidate) => candidate.id === activePageId)) {
      setActivePageId(document.pages[0]?.id ?? "");
      return;
    }
    const active = pageById(document, activePageId);
    setSelection((current) => {
      const next = current.filter((item) => {
        if (item.kind === "node") {
          return active.nodes.some((node) => node.id === item.id);
        }
        if (item.kind === "node-label") {
          return active.nodes.some((node) => node.id === item.id);
        }
        if (item.kind === "wire") {
          return allWires(active).some(({ wire }) => wire.id === item.id);
        }
        if (item.kind === "junction") {
          return allJunctions(active).some(
            ({ junction }) => junctionSelectionId(junction) === item.id,
          );
        }
        if (item.kind === "annotation") {
          return active.annotations.some((annotation) => annotation.id === item.id);
        }
        return active.shapes.some((shape) => shape.id === item.id);
      });
      return next.length === current.length ? current : next;
    });
  }, [activePageId, document]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (ownsShortcut(event)) return;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (event.key === "Escape") {
        if (deviceLibraryOpen) {
          return;
        }
        changeTool("select");
        setErcOpen(false);
        setExportOpen(false);
        setNameDialog(null);
        return;
      }
      if (deviceLibraryOpen) {
        return;
      }
      if (isTyping) {
        return;
      }
      if (event.key === "/" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        setLibraryVisible(true);
        window.requestAnimationFrame(() => {
          searchRef.current?.focus();
          searchRef.current?.select();
        });
      } else if (event.key === "`") {
        event.preventDefault();
        setConsoleOpen((open) => !open);
      } else if (
        (event.key === "Backspace" || event.key === "Delete") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        deleteSelection();
      } else if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === "u"
      ) {
        event.preventDefault();
        undo();
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "v") {
        event.preventDefault();
        changeTool("select");
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "w") {
        event.preventDefault();
        changeTool("wire");
      } else if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === "c"
      ) {
        event.preventDefault();
        activateTool("duplicate");
      } else if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === "n"
      ) {
        event.preventDefault();
        changeTool("note");
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [activateTool, changeTool, deleteSelection, deviceLibraryOpen, undo]);

  const handleCommand = useCallback(
    (command: AppCommand) => {
      if (workspace.current) {
        if (command === "save-project-before-close") {
          void (async () => {
            if ((editorDirty || userLibraryDirty) && !await workspace.current?.saveAll(editorDirty)) return;
            if (!dirty || await saveProject(false)) window.drawic.finishClose();
          })();
        } else workspace.current.command(command);
        return;
      }
      switch (command) {
        case "new-project":
          newProject();
          break;
        case "open-project":
          openProject();
          break;
        case "save-project":
          void saveProject(false);
          break;
        case "save-project-as":
          void saveProject(true);
          break;
        case "save-project-before-close":
          void (async () => {
            if (userLibraryDirty && !await saveUserLibrary()) {
              openDeviceLibrary();
              return;
            }
            if (!dirty || await saveProject(false)) window.drawic.finishClose();
          })();
          break;
        case "undo":
          undo();
          break;
        case "redo":
          redo();
          break;
        case "delete-selection":
          deleteSelection();
          break;
        case "rotate-selection":
          rotateSelected();
          break;
        case "mirror-selection":
          mirrorSelected();
          break;
        case "export-svg":
          void exportDiagram("svg");
          break;
        case "export-png":
          void exportDiagram("png");
          break;
        case "export-pdf":
          void exportDiagram("pdf");
          break;
        case "import-spice":
          void importSpiceFile();
          break;
        case "export-spice":
          void saveSpiceFile();
          break;
        case "run-erc":
          runErc();
          break;
        case "manage-devices":
          openDeviceLibrary();
          break;
        case "toggle-library":
          setLibraryVisible((visible) => !visible);
          break;
        case "toggle-properties":
          setPropertiesVisible((visible) => !visible);
          break;
      }
    },
    [
      dirty, editorDirty, userLibraryDirty, deleteSelection, saveUserLibrary,
      exportDiagram,
      importSpiceFile,
      mirrorSelected,
      newProject,
      openDeviceLibrary,
      openProject,
      redo,
      rotateSelected,
      runErc,
      saveProject,
      saveSpiceFile,
      undo,
    ],
  );

  useEffect(() => window.drawic.onCommand(handleCommand), [handleCommand]);

  useEffect(
    () =>
      window.drawic.onProjectOpen((payload) => {
        guardUnsaved(() => loadOpenPayload(payload));
      }),
    [guardUnsaved, loadOpenPayload],
  );

  const restoreRecovery = useCallback(() => {
    if (!recovery) {
      return;
    }
    try {
      const parsed = parseProjectText(recovery.content);
      replaceDocument(parsed, "", null);
      setRecovery(null);
      appendLog("Recovered unsaved work. Save it to a project file when ready.", "success");
    } catch (error) {
      appendLog(`Recovery data is invalid: ${errorMessage(error)}`, "error");
    }
  }, [appendLog, recovery, replaceDocument]);

  const dismissRecovery = useCallback(async () => {
    if (!recovery) {
      return;
    }
    try {
      const parsed = parseProjectText(recovery.content);
      await window.drawic.clearRecovery(parsed.id);
    } catch {
      // An unreadable recovery file cannot yield a safe project identifier.
    }
    setRecovery(null);
  }, [recovery]);

  const runPendingSave = useCallback(async () => {
    const action = pendingAction;
    const saved = await saveProject(false);
    if (saved && action) {
      setPendingAction(null);
      await action();
    }
  }, [pendingAction, saveProject]);

  const runPendingDiscard = useCallback(async () => {
    const action = pendingAction;
    setPendingAction(null);
    if (action) {
      await action();
    }
  }, [pendingAction]);

  return (
    <DraftStatus.Provider value={setFieldDirty}>
    <AppTheme appearance={theme}>
    <div className="app-shell" onPointerDownCapture={event => finishFieldEdit(event.target)}>
      <TitleBar
        documentTitle={projectNameFromPath(filePath)}
        dirty={dirty}
        platform={window.drawic.platform}
        theme={theme}
        actions={<AgentControls />}
        onToggleTheme={() => setThemePreference(theme === "dark" ? "light" : "dark")}
      >
        {!deviceLibraryOpen && <Toolbar
          tool={tool}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onNew={newProject}
          onOpen={openProject}
          onSave={() => void saveProject(false)}
          onSaveAs={() => void saveProject(true)}
          onImport={() => void importSpiceFile()}
          onTool={activateTool}
          onUndo={undo}
          onRedo={redo}
          onExport={exportOpenHandler}
          libraryVisible={libraryVisible}
          propertiesVisible={propertiesVisible}
          onToggleLibrary={() => setLibraryVisible(open => !open)}
          onToggleProperties={() => setPropertiesVisible(open => !open)}
        />}
      </TitleBar>

      {recovery ? (
        <div className="recovery-banner" role="status">
          <span>
            <strong>Recovery available.</strong> Drawic found unsaved work from{" "}
            {new Date(recovery.savedAt).toLocaleString()}.
          </span>
          <div>
            <Button variant="ghost" type="button" className="text-button" onClick={() => void dismissRecovery()}>
              Dismiss
            </Button>
            <Button variant="solid" type="button" className="primary-button small" onClick={restoreRecovery}>
              Restore
            </Button>
          </div>
        </div>
      ) : null}

      <div className="workspace">
        <LibraryPanel
          collapsed={!libraryVisible}
          searchRef={searchRef}
          recent={recentDevices}
          symbols={library}
          selectedSymbolId={placementSymbol?.id ?? null}
          onSelect={chooseSymbol}
          onCollapse={() => setLibraryVisible(false)}
          onManageDevices={openDeviceLibrary}
        />

        <main className="editor-column">
          <SchematicCanvas
            pastePreview={preview}
            canPaste={canPaste}
            onCopyCircuit={copy}
            onSelectNets={expandNets}
            onStartPaste={paste}
            onCommitCircuit={placeCircuit}
            onCancelPaste={cancelPaste}
            pageConnectivity={pageConnectivity}
            viewControlsHost={viewControlsHost}
            diagnosticPin={diagnosticPin}
            shortcutsEnabled={!deviceLibraryOpen}
            onGestureChange={markGesture}
            page={page}
            typography={document.typography}
            library={library}
            tool={tool}
            placementSymbol={placementSymbol}
            selection={selection}
            onSelectionChange={items => {
              setDiagnosticPin(null);
              setSelection(items);
            }}
            onPlace={placeAt}
            onDuplicateNode={duplicateDevice}
            onAddWire={addWire}
            onUpdateWire={updateWire}
            onUpdateNode={(nodeId, patch) =>
              commitMutation((current) =>
                updateNode(current, page.id, nodeId, patch, library),
              )
            }
            onMoveNodeLabel={(nodeId, label, delta) =>
              commitMutation((current) => {
                const activePage = pageById(current, page.id);
                const node = activePage.nodes.find(
                  (candidate) => candidate.id === nodeId,
                );
                const symbol = node
                  ? library.find((candidate) => candidate.id === node.symbolId)
                  : undefined;
                if (!node || !symbol) {
                  return current;
                }
                const position = symbolLabelPosition(node, symbol, label);
                return updateNodeLabel(
                  current,
                  page.id,
                  nodeId,
                  label,
                  {
                    position: {
                      x: position.point.x + delta.x,
                      y: position.point.y + delta.y,
                    },
                    anchor: position.anchor,
                    placement: "manual",
                  },
                  library,
                );
              })
            }
            onAddJunction={addJunctionPoint}
            onAddAnnotation={addLabel}
            onUpdateAnnotation={(annotationId, patch) =>
              commitMutation((current) =>
                updateAnnotation(current, page.id, annotationId, patch),
              )
            }
            onAddShape={addDrawingShape}
            onUpdateShape={(shapeId, patch) =>
              commitMutation((current) => updateShape(current, page.id, shapeId, patch))
            }
            onMoveSelected={moveSelected}
            onReorderObjects={reorderSelected}
            onDuplicateSelection={duplicateSelectedObjects}
            onDeleteSelection={deleteSelection}
            onUpdateNodeReferenceLabel={updateReferenceLabel}
            initialEditAnnotationId={pendingTextAnnotationId}
            onInitialEditConsumed={() => setPendingTextAnnotationId(null)}
            initialEditShapeId={pendingNoteShapeId}
            onInitialEditShapeConsumed={() => setPendingNoteShapeId(null)}
            onNoteEditingFinished={() =>
              setTool((current) => (current === "note" ? "select" : current))
            }
            onTextEditingFinished={() =>
              setTool((current) => (current === "text" ? "select" : current))
            }
            onInlineEditingChange={setInlineEditing}
          />
          {!preview && !inlineEditing && !ercOpen && (!propertiesVisible || diagnosticPin || tool === "place") && (
            <CanvasContextBar
              key={selectionKey}
              tool={tool}
              placement={placementSymbol}
              selection={selection}
              page={page}
              library={library}
              connectivity={pageConnectivity}
              diagnosticPin={diagnosticPin}
              onStartWire={() => setTool("wire")}
              onInspect={() => setPropertiesVisible(true)}
              onDismiss={() => {
                if (tool === "select") setSelection([]);
                changeTool("select");
              }}
              onCopy={() => copy(selection)}
              onSelectNets={() => expandNets(selection)}
              onDuplicate={canDuplicateGroup ? duplicateSelectedObjects : null}
              onValue={(id, value) => commitMutation(current =>
                updateNode(current, page.id, id, { value }, library))}
              onNetName={updateNetName}
            />
          )}
        </main>

        {propertiesVisible && (
          <PropertiesPanel
            page={page}
            typography={document.typography}
            selection={selection}
            netNameByWire={pageConnectivity.netNameByWire}
            onUpdateNode={(nodeId, patch) =>
              commitMutation((current) =>
                updateNode(current, page.id, nodeId, patch, library),
              )
            }
            onUpdateNodeLabel={(nodeId, label, patch) =>
              commitMutation((current) =>
                updateNodeLabel(
                  current,
                  page.id,
                  nodeId,
                  label,
                  patch,
                  library,
                ),
              )
            }
            onUpdateReferenceLabel={updateReferenceLabel}
            onResetNodeLabelStyle={resetNodeLabelAppearance}
            onUpdateTypography={updateTypography}
            onUpdateAnnotation={(annotationId, patch) =>
              commitMutation((current) =>
                updateAnnotation(current, page.id, annotationId, patch),
              )
            }
            onUpdateShape={(shapeId, patch) =>
              commitMutation((current) => updateShape(current, page.id, shapeId, patch))
            }
            onUpdateNetName={updateNetName}
            onUpdateNetColor={updateNetColor}
            inlineEditingAnnotationId={
              inlineEditing?.kind === "annotation" ? inlineEditing.id : null
            }
            inlineEditingShapeId={
              inlineEditing?.kind === "shape" ? inlineEditing.id : null
            }
            onPreviewStart={startHistoryPreview}
            onPreviewEnd={endHistoryPreview}
            onRotate={rotateSelected}
            onMirror={mirrorSelected}
            onMirrorVertical={mirrorSelectedVertical}
            onDelete={deleteSelection}
            onCollapse={() => setPropertiesVisible(false)}
          />
        )}
      </div>

      {consoleOpen ? (
        <ConsolePanel
          entries={logs}
          onClear={() => setLogs([])}
          onClose={() => setConsoleOpen(false)}
        />
      ) : null}

      <footer className="status-bar">
        <PageBar
          pages={document.pages}
          activePageId={page.id}
          onSelect={(pageId) => {
            changeTool("select");
            setActivePageId(pageId);
            setSelection([]);
            setErcOpen(false);
          }}
          onAdd={() =>
            setNameDialog({ kind: "new-page", initial: nextPageName(document) })
          }
          onRenamePage={(pageId) =>
            setNameDialog({
              kind: "rename-page",
              initial: pageById(document, pageId)?.name ?? page.name,
              pageId,
            })
          }
          onDuplicatePage={duplicatePageById}
          onDeletePage={deletePageById}
          onMoveTo={movePageTo}
        />
        <span className="toolbar-separator" />
        <Button variant="ghost" className={diagnostics.length ? "erc-trigger" : "erc-trigger is-clear"} aria-label="Run ERC"
          aria-expanded={ercOpen} title="Electrical rules check" onClick={() => setErcOpen(!ercOpen)}>
          <Icon name={diagnostics.length ? "warning" : "check"} />
          ERC{diagnostics.length ? ` · ${diagnostics.length}` : ""}
        </Button>
        <span className="tool-state" aria-live="polite">
          {preview ? "Paste" : notice || tool !== "select" && (placementSymbol ? `Place ${placementSymbol.label}` :
            tool === "net-label" ? "Net Label" : tool)}
        </span>
        <Button variant={consoleOpen ? "soft" : "ghost"}
          className="console-toggle" aria-pressed={consoleOpen} aria-label="Toggle console"
          title="Toggle session console (`)" onClick={() => setConsoleOpen(open => !open)}>
          <Icon name="log" /> Log
        </Button>
        <span className="toolbar-separator" />
        <div ref={setViewControlsHost} />
      </footer>

      {deviceLibraryOpen ? (
        <DeviceLibraryScreen
          builtInFile={builtInLibraryFile}
          userFile={userLibraryFile}
          embeddedFile={document.embeddedLibrary}
          savedUserFile={savedUserLibraryFile}
          loadState={libraryLoad}
          loadError={libraryError}
          onRetry={() => setLibraryLoad("loading")}
          onPlace={id => {
            const symbol = library.find(device => device.id === id);
            if (symbol) {
              setDeviceLibraryOpen(false);
              setSelection([]);
              chooseSymbol(symbol);
            }
          }}
          userDirty={userLibraryDirty}
          onClose={() => setDeviceLibraryOpen(false)}
          actions={workspace}
          onEditorDirty={setEditorDirty}
          onChangeUserLibrary={file => { draftFile.current = file; setUserLibraryFile(file); }}
          onDiscardUserLibrary={() => setUserLibraryFile(savedUserLibraryFile)}
          onSaveUserLibrary={saveUserLibrary}
          onImportLibrary={importUserLibrary}
          onExportLibrary={exportUserLibrary}
          onExportAudit={savePinAudit}
          onRefreshEmbedded={refreshEmbeddedDevices}
        />
      ) : null}

      {ercOpen && !deviceLibraryOpen ? (
        <ErcPanel
          diagnostics={diagnostics}
          onClose={() => setErcOpen(false)}
          onSelectItem={goToDiagnostic}
        />
      ) : null}

      {nameDialog ? (
        <NameDialog
          key={`${nameDialog.kind}-${nameDialog.initial}`}
          title={nameDialog.kind === "new-page" ? "Create page" : "Rename page"}
          label="Page name"
          initialValue={nameDialog.initial}
          confirmLabel={nameDialog.kind === "new-page" ? "Create" : "Rename"}
          onCancel={() => setNameDialog(null)}
          onConfirm={
            nameDialog.kind === "new-page"
              ? createPageWithName
              : (name) => renamePageById(nameDialog.pageId, name)
          }
        />
      ) : null}

      {pendingAction ? (
        <UnsavedDialog
          onSave={() => void runPendingSave()}
          onDiscard={() => void runPendingDiscard()}
          onCancel={() => setPendingAction(null)}
        />
      ) : null}

      {exportPreview && (
        <ExportDialog title={`Export · ${page.name}`} onClose={() => setExportOpen(false)}>
          {exportPreview.url
            ? <img className="export-preview" src={exportPreview.url} alt={`Preview of ${page.name}`} />
            : <p role="alert">Preview unavailable. {exportPreview.error}</p>}
          <div className="export-formats">
            {(["svg", "png", "pdf"] as const).map(kind => (
              <Button key={kind} onClick={() => void exportDiagram(kind)}>{kind.toUpperCase()}</Button>
            ))}
            <Button onClick={() => { setExportOpen(false); void saveSpiceFile(); }}>SPICE</Button>
          </div>
        </ExportDialog>
      )}
    </div>
    </AppTheme>
    </DraftStatus.Provider>
  );
}
