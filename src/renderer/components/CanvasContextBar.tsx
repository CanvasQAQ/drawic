import React from "react";
import { hasCopyableSelection } from "../../core/duplicateSelection";
import type { ConnectivityResult } from "../../core/connectivity";
import type { ConnectionAnchor, DrawingPage, SelectionRef, SymbolDefinition } from "../../core/model";
import { Button, IconButton } from "../ui";
import { CommitField } from "./CommitField";
import { Icon } from "./Icons";
import type { EditorTool } from "./Toolbar";

interface ContextProps {
  tool: EditorTool;
  placement: SymbolDefinition | null;
  selection: readonly SelectionRef[];
  page: DrawingPage;
  library: readonly SymbolDefinition[];
  connectivity: ConnectivityResult;
  diagnosticPin: ConnectionAnchor | null;
  onStartWire: () => void;
  onDismiss: () => void;
  onInspect: () => void;
  onCopy?: () => void;
  onSelectNets?: () => void;
  onDuplicate: (() => void) | null;
  onValue: (id: string, value: string) => void;
  onNetName: (id: string, name: string) => void;
}

export function CanvasContextBar({
  tool, placement, selection, page, library, connectivity, diagnosticPin,
  onStartWire, onDismiss, onInspect, onCopy, onSelectNets, onDuplicate, onValue, onNetName,
}: ContextProps) {
  const single = selection.length === 1 ? selection[0] : undefined;
  const node = single?.kind === "node" ? page.nodes.find(n => n.id === single.id) : undefined;
  const wireId = single?.kind === "wire" ? single.id : undefined;
  const network = wireId ? connectivity.networkIdByWire.get(wireId) : undefined;
  const pins = network ? connectivity.pinTerminals
    .filter(pin => connectivity.networkIdByPin.get(pin.key) === network)
    .map(pin => `${pin.node.reference}.${pin.symbol.pins[pin.pinIndex]?.key}`).join(" · ") : "";
  let content;
  if (tool === "place" && placement) {
    content = <><strong>{placement.label}</strong><Button variant="soft" onClick={onDismiss}>Done</Button></>;
  } else if (diagnosticPin && node && diagnosticPin.deviceId === node.id) {
    content = <>
      <strong className="pin-warning">{node.reference} · Pin {diagnosticPin.pinId} open</strong>
      {tool === "select" && <Button variant="solid" onClick={onStartWire}><Icon name="wire" /> Wire</Button>}
    </>;
  } else if (tool !== "select" || !selection.length) {
    return null;
  } else if (node) {
    content = <>
      <strong>{node.reference}</strong>
      <span className="object-kind">{library.find(symbol => symbol.id === node.symbolId)?.label}</span>
      <CommitField label="Value" value={node.value} onCommit={value => onValue(node.id, value)} />
    </>;
  } else if (wireId && network) {
    content = <>
      <CommitField label="Net" value={connectivity.netNameByWire.get(wireId) ?? ""}
        onCommit={name => onNetName(wireId, name)} />
      {pins && <span className="net-pins" title={pins}>{pins}</span>}
    </>;
  } else if (!single) {
    content = <>
      <strong>{selection.length} selected</strong>
      {onDuplicate &&
        <Button onClick={onDuplicate}><Icon name="duplicate" /> Duplicate</Button>}
    </>;
  } else {
    content = <Button variant="ghost" onClick={onInspect}>Properties</Button>;
  }
  return (
    <div className="canvas-context" role="group" aria-label="Quick edits">
      {content}
      {tool === "select" && onSelectNets && selection.some(item => item.kind === "wire") &&
        <Button onClick={onSelectNets}>Select net</Button>}
      {tool === "select" && onCopy && hasCopyableSelection(selection) &&
        <Button onClick={onCopy} title="Copy to any page (⌘/Ctrl+C)">Copy</Button>}
      {tool === "select" && (node || wireId || !single) && !diagnosticPin &&
        <IconButton color="gray" variant="ghost" aria-label="More properties" title="More properties" onClick={onInspect}>
          <Icon name="properties" />
        </IconButton>}
      {tool !== "place" &&
        <IconButton color="gray" variant="ghost" aria-label="Dismiss quick edits" title="Dismiss" onClick={onDismiss}>
          <Icon name="close" />
        </IconButton>}
    </div>
  );
}
