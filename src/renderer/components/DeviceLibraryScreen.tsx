import { AlertDialog, Button, Flex, IconButton, TextField, ownsShortcut } from "../ui";
import { FilterSelect } from "./FilterSelect";
import { CustomLibrary } from "./CustomLibrary";
import { catalogFilter } from "../../core/deviceCatalog";
import { DeviceCatalog, type BrowseEntry, type DeviceSource } from "./DeviceCatalog";
import type { DeviceActions, LibraryActions } from "../deviceWorkspace";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  loadDeviceLibrary,
  parseDeviceLibraryText,
  type DeviceLibraryFile,
  type DeviceLibraryRecord,
} from "../../core/library";
import {
  buildDeviceLibraryFile,
  copyDeviceRecord,
  deviceLibraryConflicts,
  emptyUserDeviceLibrary,
  mergeImportedDeviceLibrary,
  sameDeviceRecord,
  uniqueDeviceId,
  type DeviceImportPolicy,
  type DeviceLibraryConflict,
} from "../../core/deviceLibraryRegistry";
import type { DeviceLibraryImportResult, ExportResult } from "../../shared/bridge";
import { DeviceEditor } from "./DeviceEditor";
import { PinAuditScreen } from "./PinAuditScreen";
import { Icon } from "./Icons";

type DeviceLibraryTab = "browse" | "audit" | "custom";
interface EditorState {
  record: DeviceLibraryRecord;
  mode: "create" | "edit" | "clone";
  artworkLocked: boolean;
}

interface ImportState {
  incoming: DeviceLibraryFile;
  conflicts: DeviceLibraryConflict[];
}

interface Status {
  kind: "info" | "success" | "error";
  message: string;
}

export interface DeviceLibraryScreenProps {
  actions?: React.RefObject<LibraryActions | null>;
  onEditorDirty?: (dirty: boolean) => void;
  builtInFile: DeviceLibraryFile;
  userFile: DeviceLibraryFile | null;
  embeddedFile?: DeviceLibraryFile | undefined;
  savedUserFile?: DeviceLibraryFile | null;
  userDirty: boolean;
  onClose: () => void;
  onChangeUserLibrary: (library: DeviceLibraryFile | null) => void;
  onDiscardUserLibrary: () => void;
  onSaveUserLibrary: (file?: DeviceLibraryFile) => Promise<boolean>;
  loadState?: "loading" | "ready" | "failed";
  loadError?: string;
  onRetry?: () => void;
  onPlace?: (id: string) => void;
  onImportLibrary: () => Promise<DeviceLibraryImportResult>;
  onExportLibrary: (library: DeviceLibraryFile) => Promise<ExportResult>;
  onExportAudit: (content: string) => Promise<ExportResult>;
  onRefreshEmbedded: (apply?: boolean) => Status | { kind: "confirm"; message: string };
}

export function createStarterDevice(id: string): DeviceLibraryRecord {
  const size = 40;
  const frame = { x: -size / 2, y: -size / 2, width: size, height: size };
  return {
    id,
    title: "Untitled device",
    category: "custom",
    keywords: [],
    electrical: true,
    palette: true,
    frame,
    selectionBox: { ...frame },
    labelBounds: { ...frame },
    artwork: {
      type: "svg",
      viewBox: `${frame.x} ${frame.y} ${frame.width} ${frame.height}`,
      body: "",
      source: "custom.svg",
      sourceSha256: "",
    },
    pins: [],
    labelAnchors: {
      reference: { x: size / 2 + 6, y: -4, anchor: "start" },
      value: { x: size / 2 + 6, y: 10, anchor: "start" },
    },
    spice: { prefix: "X", defaultValue: "", supported: false },
    metadata: { sourceCollection: "user", sourceRevision: null },
  };
}

function cloneRecord(
  record: DeviceLibraryRecord,
  id: string,
  title: string,
): DeviceLibraryRecord {
  const copy = copyDeviceRecord(record, id, title);
  delete copy.variantOf;
  delete copy.variantId;
  return {
    ...copy,
    metadata: { ...copy.metadata, sourceCollection: "user" },
  };
}

export function DeviceLibraryScreen({
  builtInFile,
  userFile,
  embeddedFile,
  userDirty, savedUserFile,
  onClose,
  onChangeUserLibrary,
  onDiscardUserLibrary,
  onSaveUserLibrary,
  onImportLibrary,
  onExportLibrary,
  onExportAudit,
  onRefreshEmbedded, actions, onEditorDirty, onPlace,
  loadState = "ready", loadError, onRetry,
}: DeviceLibraryScreenProps) {
  const [tab, setTab] = useState<DeviceLibraryTab>("browse");
  const [query, setQuery] = useState("");
  const [customQuery, setCustomQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const failedDevice = React.useRef<DeviceLibraryRecord | null>(null);
  const pendingSave = React.useRef<Promise<boolean> | null>(null);
  const scroll = React.useRef({ browse: 0, custom: 0 });
  const screen = React.useRef<HTMLElement>(null);
  const [category, setCategory] = useState("all");
  const [source, setSource] = useState<"all" | DeviceSource>("all");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [refreshMessage, setRefreshMessage] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>({
    kind: "info",
    message: "",
  });

  const builtInSymbols = useMemo(
    () => loadDeviceLibrary(builtInFile).symbols,
    [builtInFile],
  );
  const userDevices = useMemo(
    () =>
      [...(userFile?.devices ?? [])].sort(
        (left, right) =>
          left.title.localeCompare(right.title) ||
          left.id.localeCompare(right.id),
      ),
    [userFile],
  );
  const browseEntries = useMemo(() => {
    const entries = new Map<string, BrowseEntry>();
    for (const record of userFile?.devices ?? []) {
      entries.set(record.id, { record, source: "custom" });
    }
    for (const record of embeddedFile?.devices ?? []) {
      entries.set(record.id, { record, source: "project" });
    }
    for (const record of builtInFile.devices) {
      entries.set(record.id, { record, source: "built-in" });
    }
    return [...entries.values()].sort(
      (left, right) =>
        left.record.title.localeCompare(right.record.title) ||
        left.record.id.localeCompare(right.record.id),
    );
  }, [builtInFile, embeddedFile, userFile]);
  const categories = useMemo(
    () =>
      [...new Set(browseEntries.map((entry) => entry.record.category))].sort(),
    [browseEntries],
  );
  const filteredEntries = useMemo(() => {
    const matches = catalogFilter(query, category, source);
    return browseEntries.filter(entry => matches(entry.record, entry.source));
  }, [browseEntries, category, query, source]);
  const selectedDevices = useMemo(
    () => userDevices.filter((device) => selectedIds.has(device.id)),
    [selectedIds, userDevices],
  );
  const selectedExistingIds = useMemo(() => {
    // A pending deletion is still present on disk until the library is saved.
    const ids = new Set(savedUserFile?.devices.map(device => device.id));
    for (const entry of browseEntries) {
      ids.add(entry.record.id);
    }
    return ids;
  }, [browseEntries, savedUserFile]);

  useEffect(() => {
    const available = new Set(userDevices.map((device) => device.id));
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => available.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [userDevices]);

  React.useLayoutEffect(() => {
    if (editor || tab === "audit") return;
    const list = screen.current?.querySelector<HTMLElement>(".custom-records, .device-catalog");
    if (!list) return;
    list.scrollTop = scroll.current[tab];
    list.querySelector<HTMLElement>(".custom-record.is-current")?.scrollIntoView?.({ block: "nearest" });
  }, [editor, tab, activeId]);

  const requestClose = useCallback(() => {
    if (pendingSave.current) return;
    if (userDirty) {
      setConfirmClose(true);
    } else {
      onClose();
    }
  }, [onClose, userDirty]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (ownsShortcut(event) || event.key !== "Escape") {
        return;
      }
      if (editor) {
        return;
      }
      if (importState) {
        setImportState(null);
        return;
      }
      if (pendingDeleteId) {
        setPendingDeleteId(null);
        return;
      }
      if (confirmClose) {
        setConfirmClose(false);
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [confirmClose, editor, importState, pendingDeleteId, requestClose]);

  const openNewDevice = () => {
    setSaveError("");
    const existing = new Set([
      ...selectedExistingIds,
      ...userDevices.map((device) => device.id),
    ]);
    const id = uniqueDeviceId("device", existing);
    setEditor({
      record: createStarterDevice(id),
      mode: "create",
      artworkLocked: false,
    });
  };

  const openEditDevice = (record: DeviceLibraryRecord) => {
    setSaveError("");
    setActiveId(record.id);
    setEditor({
      record,
      mode: "edit",
      artworkLocked: record.artwork.baseBody !== undefined || !record.artwork.shapes,
    });
  };

  const openCloneDevice = (record: DeviceLibraryRecord) => {
    setSaveError("");
    const existing = new Set([
      ...selectedExistingIds,
      ...userDevices.map((device) => device.id),
    ]);
    const id = uniqueDeviceId(record.id, existing);
    setEditor({
      record: cloneRecord(record, id, `${record.title} (custom)`),
      mode: "clone",
      artworkLocked: record.artwork.baseBody !== undefined || !record.artwork.shapes,
    });
  };

  // Saving a device writes only that record. Unrelated pending deletes and
  // imports stay in the draft until the user explicitly saves the library.
  const persist = (file?: DeviceLibraryFile) => {
    if (loadState !== "ready") return Promise.resolve(false);
    if (pendingSave.current) return pendingSave.current;
    setSaving(true);
    setSaveError("");
    const request = onSaveUserLibrary(file).catch(() => false).then(saved => {
      if (!saved) {
        const message = "Could not save the library. Your edits are still here. Retry or export a copy.";
        setSaveError(message);
        setStatus({ kind: "error", message });
      } else {
        setStatus({ kind: "info", message: "" });
      }
      return saved;
    }).finally(() => {
      pendingSave.current = null;
      setSaving(false);
    });
    pendingSave.current = request;
    return request;
  };

  const saveEditorRecord = (record: DeviceLibraryRecord) => {
    if (pendingSave.current || loadState !== "ready") return;
    const update = (file?: DeviceLibraryFile | null) => {
      const base = file ?? emptyUserDeviceLibrary();
      return buildDeviceLibraryFile({
        id: base.id, title: base.title, collection: base.source.collection,
        devices: [...base.devices.filter(device => device.id !== record.id), record],
      });
    };
    const next = update(userFile);
    // Until disk confirms the write, the original stays in the library.
    // Back > Discard can then cleanly abandon even a failed save.
    void persist(userDirty ? update(savedUserFile) : next).then(saved => {
      failedDevice.current = saved ? null : record;
      if (!saved) return;
      onChangeUserLibrary(next);
      setEditor(current => current ? { ...current, record, mode: "edit" } : null);
      if (!catalogFilter(customQuery, "all", "custom")(record, "custom")) setCustomQuery("");
      setActiveId(record.id);
      setTab("custom");
    });
  };

  const exportFailedDevice = async () => {
    if (!failedDevice.current) return;
    const file = buildDeviceLibraryFile({
      id: "drawic-user", title: "Custom devices", collection: "user",
      devices: [failedDevice.current],
    });
    try {
      const result = await onExportLibrary(file);
      if (!result.canceled) setSaveError("Exported the last save attempt. The local library has not changed.");
    } catch {
      setSaveError("Could not export this device. Your edits are still here.");
    }
  };

  const duplicateDevice = (record: DeviceLibraryRecord) => {
    const existing = new Set(selectedExistingIds);
    const id = uniqueDeviceId(record.id, existing);
    const copy = cloneRecord(record, id, `${record.title} (copy)`);
    const base = userFile ?? emptyUserDeviceLibrary();
    onChangeUserLibrary(
      buildDeviceLibraryFile({
        id: base.id,
        title: base.title,
        collection: base.source.collection,
        devices: [...base.devices, copy],
      }),
    );
    setActiveId(id);
    setStatus({ kind: "success", message: `Duplicated ${record.title}.` });
  };

  const deleteDevice = (record: DeviceLibraryRecord) => {
    const base = userFile ?? emptyUserDeviceLibrary();
    onChangeUserLibrary(
      buildDeviceLibraryFile({
        id: base.id,
        title: base.title,
        collection: base.source.collection,
        devices: base.devices.filter((device) => device.id !== record.id),
      }),
    );
    setPendingDeleteId(null);
    setStatus({ kind: "success", message: `Removed ${record.title} from the draft.` });
  };

  const saveUserLibrary = async () => {
    if (!userDirty || pendingSave.current) return;
    if (await persist() && confirmClose) {
      setConfirmClose(false);
      onClose();
    }
  };

  const exportLibrary = async () => {
    const devices = selectedDevices.length > 0 ? selectedDevices : userDevices;
    if (devices.length === 0) {
      setStatus({ kind: "error", message: "There are no custom devices to export." });
      return;
    }
    const library = buildDeviceLibraryFile({
      id: userFile?.id ?? "drawic-user",
      title: userFile?.title ?? "Custom devices",
      collection: userFile?.source.collection ?? "user",
      devices,
    });
    try {
      const result = await onExportLibrary(library);
      setStatus(
        result.canceled
          ? { kind: "info", message: "Library export canceled." }
          : {
              kind: "success",
              message: `Exported ${devices.length} device${devices.length === 1 ? "" : "s"}.`,
            },
      );
    } catch {
      setStatus({ kind: "error", message: "Could not export the device library." });
    }
  };

  const mergeLibrary = (incoming: DeviceLibraryFile, policy: DeviceImportPolicy) => {
    const { library, added, replaced, skipped } = mergeImportedDeviceLibrary(userFile, incoming, policy);
    if (added) onChangeUserLibrary(library);
    setImportState(null);
    setStatus({ kind: "success", message: `${added - replaced} added · ${replaced} replaced · ${skipped} skipped` });
  };

  const importLibrary = async () => {
    try {
      const result = await onImportLibrary();
      if (result.canceled || !result.content) {
        setStatus({ kind: "info", message: "Library import canceled." });
        return;
      }
      const incoming = parseDeviceLibraryText(result.content, {
        sanitize: true,
      });
      const builtInIds = new Set(builtInFile.devices.map((device) => device.id));
      const reservedId = incoming.devices.find((device) => builtInIds.has(device.id))?.id;
      if (reservedId) {
        throw new Error(`The built-in device ID ${reservedId} cannot be imported.`);
      }
      const conflicts = deviceLibraryConflicts(userFile, incoming);
      const realConflicts = conflicts.filter((conflict) => !conflict.identical);
      if (realConflicts.length === 0) {
        mergeLibrary(incoming, "keep-local");
      } else {
        setImportState({ incoming, conflicts });
      }
    } catch (error) {
      setStatus({
        kind: "error",
        message: `Could not import the device library: ${
          error instanceof Error ? error.message : "invalid file"
        }`,
      });
    }
  };

  const refreshEmbedded = (apply = false) => {
    const result = onRefreshEmbedded(apply);
    if (result.kind === "confirm") setRefreshMessage(result.message);
    else {
      setRefreshMessage("");
      setStatus(result);
    }
  };

  const deviceActions = React.useRef<DeviceActions | null>(null);
  React.useLayoutEffect(() => {
    if (!actions) return;
    actions.current = {
      saveAll: async editorDirty => {
        if (loadState !== "ready") return false;
        if (!pendingSave.current && editorDirty && !deviceActions.current?.save()) return false;
        if (pendingSave.current && !await pendingSave.current) return false;
        return !userDirty || persist();
      },
      command: command => {
        if (loadState !== "ready" || pendingSave.current) return;
        const device = deviceActions.current;
        if (command === "save-project" || command === "save-project-as") {
          if (device) device.save();
          else void saveUserLibrary();
        } else if (command === "undo") device?.undo();
        else if (command === "redo") device?.redo();
        else if (command === "delete-selection") device?.remove();
      },
    };
    return () => { actions.current = null; };
  });

  if (loadState !== "ready") {
    return <section className="device-library-screen" role="dialog" aria-modal="true" aria-label="Device library">
      <div className="library-unavailable">
        <h2>{loadState === "loading" ? "Opening device library…" : "Could not load your device library"}</h2>
        {loadState === "failed" && <p role="alert">{loadError} Saving is disabled to protect the original library.</p>}
        <Flex gap="2"><Button onClick={onClose}>Close</Button>
          {loadState === "failed" && <Button variant="solid" onClick={onRetry}>Retry</Button>}</Flex>
      </div>
    </section>;
  }

  function place(id: string) {
    const local = userDevices.find(record => record.id === id);
    const embedded = embeddedFile?.devices.find(record => record.id === id);
    if (embedded && local && !sameDeviceRecord(local, embedded)) {
      setEditor(null);
      setTab("custom");
      setStatus({ kind: "info", message: "This project uses an earlier version. Refresh project devices before placing the new version." });
      return;
    }
    const saved = savedUserFile?.devices.find(record => record.id === id);
    if (userDirty && !(saved && local && sameDeviceRecord(local, saved))) {
      setEditor(null);
      setTab("custom");
      setStatus({ kind: "info", message: "Save this device before placing it." });
      return;
    }
    onPlace?.(id);
  }

  if (editor) {
    return (
      <DeviceEditor
        savedRecord={savedUserFile?.devices.find(record => record.id === editor.record.id)}
        actions={deviceActions}
        onDirty={onEditorDirty}
        initial={editor.record}
        mode={editor.mode}
        artworkLocked={editor.artworkLocked}
        onSave={saveEditorRecord}
        saving={saving}
        saveError={saveError}
        onExportFailed={() => void exportFailedDevice()}
        onPlace={onPlace ? () => place(editor.record.id) : undefined}
        onCancel={() => {
          if (pendingSave.current) return;
          if (saveError) {
            failedDevice.current = null;
            setStatus({ kind: "info", message: "" });
          }
          setEditor(null);
        }}
      />
    );
  }

  const pendingDelete = userDevices.find(device => device.id === pendingDeleteId);

  return (
    <section
      className="device-library-screen"
      ref={screen}
      onScrollCapture={event => {
        const el = event.target as HTMLElement;
        if (el.matches(".custom-records")) scroll.current.custom = el.scrollTop;
        if (el.matches(".device-catalog")) scroll.current.browse = el.scrollTop;
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-library-title"
    >
      <header className="device-library-header">
        <div>
          <h2 id="device-library-title">Device library</h2>
        </div>
        <div className="device-library-tabs" role="tablist" aria-label="Device library sections">
          <Button variant={tab === "browse" ? "soft" : "ghost"} color={tab === "browse" ? "violet" : "gray"}
            type="button"
            role="tab"
            aria-selected={tab === "browse"}
            className={tab === "browse" ? "is-active" : ""}
            onClick={() => setTab("browse")}
          >
            Browse <span>{browseEntries.length}</span>
          </Button>
          <Button variant={tab === "custom" ? "soft" : "ghost"} color={tab === "custom" ? "violet" : "gray"}
            type="button"
            role="tab"
            aria-selected={tab === "custom"}
            className={tab === "custom" ? "is-active" : ""}
            onClick={() => setTab("custom")}
          >
            Custom <span>{userDevices.length}</span>
          </Button>
        </div>
        <IconButton variant="ghost" color="gray"
          type="button"
          className="icon-button"
          onClick={requestClose}
          aria-label="Close device library"
        >
          <Icon name="close" />
        </IconButton>
      </header>

      {status.message ? (
        <div className={`device-library-status is-${status.kind}`} role="status">
          {status.message}
        </div>
      ) : null}

      {tab === "browse" ? (
        <>
          <div className="device-library-controls">
            <label className="search-field">
              <span className="sr-only">Search devices</span>
              <TextField.Root
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search device, pin, keyword"
                type="search"
              />
            </label>
      <div className="category-field"><span>Category</span>
        <FilterSelect label="Category" value={category} onChange={setCategory}
          options={[{ value: "all", label: "All categories" }, ...categories.map(value => ({ value, label: value }))]} />
      </div>
      <div className="category-field"><span>Source</span>
        <FilterSelect label="Source" value={source} onChange={value => setSource(value as typeof source)}
          options={[{ value: "all", label: "All sources" }, { value: "built-in", label: "Built-in" },
            { value: "custom", label: "Custom" }, { value: "project", label: "This project" }]} />
      </div>
            <span className="device-library-count">
              {filteredEntries.length} of {browseEntries.length} devices
            </span>
          </div>
          <DeviceCatalog entries={filteredEntries} onClone={openCloneDevice} onEdit={openEditDevice} />
          <details className="device-maintenance"><summary>Maintenance tools</summary>
            <Button type="button" onClick={() => setTab("audit")}>Audit built-in pins</Button>
          </details>
        </>
      ) : null}

      {tab === "audit" ? (
        <div className="device-library-audit">
          <PinAuditScreen
            embedded
            symbols={builtInSymbols}
            libraryId={builtInFile.id}
            libraryRevision={builtInFile.revision}
            onExport={onExportAudit}
          />
        </div>
      ) : null}

      {tab === "custom" && <CustomLibrary devices={userDevices} selectedIds={selectedIds}
        query={customQuery} onQuery={setCustomQuery} currentId={activeId}
        onPlace={id => place(id)}
        dirty={userDirty} saving={saving} persisted={Boolean(savedUserFile)}
        onNew={openNewDevice} onBrowse={() => setTab("browse")}
        onEdit={openEditDevice} onDuplicate={duplicateDevice} onDelete={setPendingDeleteId}
        onSelect={(id, checked) => setSelectedIds(current => {
          const next = new Set(current);
          if (checked) next.add(id); else next.delete(id);
          return next;
        })}
        onImport={() => void importLibrary()} onExport={() => void exportLibrary()}
        onSave={() => void saveUserLibrary()} onRefresh={() => refreshEmbedded()}
      />}

      {refreshMessage && (
        <AlertDialog.Root open onOpenChange={open => { if (!open) setRefreshMessage(""); }}>
          <AlertDialog.Content maxWidth="420px">
            <AlertDialog.Title>Refresh project devices?</AlertDialog.Title>
            <AlertDialog.Description>{refreshMessage}</AlertDialog.Description>
            <Flex gap="2" mt="4" justify="end">
              <AlertDialog.Cancel><Button>Cancel</Button></AlertDialog.Cancel>
              <Button variant="solid" onClick={() => refreshEmbedded(true)}>Update devices</Button>
            </Flex>
          </AlertDialog.Content>
        </AlertDialog.Root>
      )}

      {importState ? (
        <AlertDialog.Root open onOpenChange={open => { if (!open) setImportState(null); }}>
          <AlertDialog.Content className="modal-card device-import-dialog">
            <span className="modal-kicker">Library import</span>
            <AlertDialog.Title>{importState.conflicts.filter((conflict) => !conflict.identical).length} conflicting devices</AlertDialog.Title>
            <AlertDialog.Description>
              The imported library defines device IDs that already exist locally.
              Choose how to resolve them. Identical devices are always skipped.
            </AlertDialog.Description>
            <ul>
              {importState.conflicts
                .filter((conflict) => !conflict.identical)
                .slice(0, 12)
                .map((conflict) => (
                  <li key={conflict.id}>
                    <code>{conflict.id}</code>
                  </li>
                ))}
            </ul>
            <div className="modal-actions">
              <AlertDialog.Cancel><Button type="button">Cancel</Button></AlertDialog.Cancel>
              <Button type="button" onClick={() => mergeLibrary(importState.incoming, "keep-local")}>
                Keep local
              </Button>
              <Button type="button" onClick={() => mergeLibrary(importState.incoming, "copy")}>
                Import as copies
              </Button>
              <Button variant="solid" type="button" className="primary-button" onClick={() => mergeLibrary(importState.incoming, "replace")}>
                Replace
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Root>
      ) : null}

      {pendingDelete && (
        <AlertDialog.Root open onOpenChange={open => { if (!open) setPendingDeleteId(null); }}>
          <AlertDialog.Content maxWidth="420px">
            <AlertDialog.Title>Remove {pendingDelete.title}?</AlertDialog.Title>
            <AlertDialog.Description>
              Existing project files that embed this device keep their snapshot.
            </AlertDialog.Description>
            <Flex gap="2" mt="4" justify="end">
              <AlertDialog.Cancel><Button color="gray">Cancel</Button></AlertDialog.Cancel>
              <AlertDialog.Action>
                <Button color="red" onClick={() => deleteDevice(pendingDelete)}>Delete</Button>
              </AlertDialog.Action>
            </Flex>
          </AlertDialog.Content>
        </AlertDialog.Root>
      )}

      {confirmClose ? (
        <AlertDialog.Root open onOpenChange={open => { if (!open) setConfirmClose(false); }}>
          <AlertDialog.Content className="modal-card">
            <span className="modal-kicker">Unsaved library change</span>
            <AlertDialog.Title>Save the custom device library?</AlertDialog.Title>
            <AlertDialog.Description>
              Save all pending library changes before closing? Previously saved devices will be kept either way.
            </AlertDialog.Description>
            <div className="modal-actions">
              <AlertDialog.Cancel><Button type="button">Cancel</Button></AlertDialog.Cancel>
              <Button
                type="button"
                onClick={() => {
                  onDiscardUserLibrary();
                  setConfirmClose(false);
                  onClose();
                }}
              >
                Discard
              </Button>
              <Button variant="solid"
                type="button"
                className="primary-button"
                disabled={saving}
                onClick={() => void saveUserLibrary()}
              >
                <Icon name="save" /> Save
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Root>
      ) : null}
    </section>
  );
}
