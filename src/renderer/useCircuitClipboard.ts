import { useCallback, useEffect, useMemo, useState } from "react";
import { copyCircuit, prepareCircuitPaste } from "../core/duplicateSelection";
import type { DrawingPage, SelectionRef, SymbolDefinition } from "../core/model";

interface Snapshot {
  fragment: DrawingPage;
  symbols: Map<string, string>;
}

// Embedding the same custom device on project save changes its owning
// library. Only a change to the definition itself invalidates the snapshot.
function symbolContent(symbol?: SymbolDefinition) {
  return JSON.stringify(symbol, (key, value) => key === "libraryId" ? undefined : value);
}

/** The snapshot belongs to this open document. Native text fields retain
 * their OS clipboard, including when Edit > Copy/Paste dispatches an event. */
export function useCircuitClipboard(
  page: DrawingPage,
  library: readonly SymbolDefinition[],
  selection: readonly SelectionRef[],
  enabled: boolean,
  start: () => void,
) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [active, setActive] = useState(false);
  const [notice, setNotice] = useState("");
  const cancel = useCallback(() => setActive(false), []);
  const clear = useCallback(() => {
    setSnapshot(null);
    setActive(false);
    setNotice("");
  }, []);
  const compatible = useMemo(() => snapshot && [...snapshot.symbols].every(
    ([id, content]) => symbolContent(library.find(symbol => symbol.id === id)) === content,
  ), [snapshot, library]);

  const preview = useMemo(() => active && compatible && snapshot
    ? prepareCircuitPaste(page, snapshot.fragment, library) : null,
    [active, compatible, page, snapshot, library]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const copy = useCallback((items: readonly SelectionRef[]) => {
    const fragment = copyCircuit(page, items, library);
    if (!fragment) {
      clear();
      setNotice("Select devices, wires or drawings to copy");
      return;
    }
    const ids = new Set(fragment.nodes.map(node => node.symbolId));
    const symbols = new Map(library.filter(symbol => ids.has(symbol.id))
      .map(symbol => [symbol.id, symbolContent(symbol)] as const));
    setSnapshot({ fragment, symbols });
    setNotice("Copied · Paste on any page");
    cancel();
  }, [page, library, cancel, clear]);

  const paste = useCallback(() => {
    if (!snapshot || !compatible) {
      setNotice(snapshot ? "Device definitions changed · Copy again" : "Copy a selection first");
      return;
    }
    start();
    setNotice("");
    setActive(true);
  }, [snapshot, compatible, start]);

  useEffect(() => {
    if (!enabled) return;
    function handle(event: KeyboardEvent | ClipboardEvent) {
      if (event.defaultPrevented || (event.target instanceof Element && event.target.closest(
        'input,textarea,select,[contenteditable], [role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
      ))) return;
      let action = event.type;
      if (event instanceof KeyboardEvent) {
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return;
        const key = event.key.toLowerCase();
        if (key !== "c" && key !== "v") return;
        action = key === "c" ? "copy" : "paste";
      }
      if (action === "copy" && (!selection.length || active)) return;
      if (action === "paste" && !snapshot) return;
      event.preventDefault();
      if (action === "copy") copy(selection);
      else paste();
    }
    window.addEventListener("keydown", handle);
    window.addEventListener("copy", handle);
    window.addEventListener("paste", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      window.removeEventListener("copy", handle);
      window.removeEventListener("paste", handle);
    };
  }, [enabled, copy, paste, selection, active, snapshot]);
  return { copy, paste, preview, cancel, clear, notice, canPaste: Boolean(snapshot) };
}
