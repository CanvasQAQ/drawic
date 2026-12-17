import React from "react";
import { Button, DropdownMenu } from "../ui";
import { Icon, type IconName } from "./Icons";

export type EditorTool =
  | "select"
  | "duplicate"
  | "wire"
  | "junction"
  | "net-label"
  | "text"
  | "rectangle"
  | "ellipse"
  | "note"
  | "place";

interface ToolbarProps {
  tool: EditorTool;
  canUndo: boolean;
  canRedo: boolean;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onImport: () => void;
  onTool: (tool: EditorTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
  libraryVisible: boolean;
  propertiesVisible: boolean;
  onToggleLibrary: () => void;
  onToggleProperties: () => void;
}

function ToolButton({ label, icon, active, disabled, onClick, title, caption }: {
  label: string;
  icon: IconName;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  title?: string;
  caption?: string;
}) {
  return (
    <Button type="button" className="tool-button" variant={active ? "soft" : "ghost"}
      color={active ? "violet" : "gray"} aria-pressed={active} aria-label={label}
      title={title ?? label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      {caption && <span>{caption}</span>}
    </Button>
  );
}

const shapes = [
  ["rectangle", "Rectangle"],
  ["ellipse", "Ellipse"],
  ["note", "Note"],
] as const;

export function Toolbar({
  tool, canUndo, canRedo, onNew, onOpen, onSave, onSaveAs, onImport, onTool,
  onUndo, onRedo, onExport, libraryVisible, propertiesVisible,
  onToggleLibrary, onToggleProperties,
}: ToolbarProps) {
  const shape = shapes.find(([kind]) => kind === tool);
  const propertiesLabel = propertiesVisible ? "Close inspector" : "Show properties";
  return (
    <nav className="app-toolbar" aria-label="Editor toolbar">
      <div className="tool-group" role="group" aria-label="Project">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button type="button" variant="ghost" className="tool-button file-menu">
              File <DropdownMenu.TriggerIcon />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start">
            <DropdownMenu.Item onSelect={onNew}><Icon name="new" />New</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={onOpen}><Icon name="open" />Open</DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={onSave}><Icon name="save" />Save</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={onSaveAs}>Save As…</DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={onImport}>Import SPICE…</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={onExport}>Export…</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <ToolButton label="Save" icon="save" onClick={onSave} />
        <span className="toolbar-separator" />
        <ToolButton label="Undo" icon="undo" disabled={!canUndo} onClick={onUndo} />
        <ToolButton label="Redo" icon="redo" disabled={!canRedo} onClick={onRedo} />
      </div>
      <div className="tool-group" role="group" aria-label="Schematic tools">
        <ToolButton label={libraryVisible ? "Toggle device library" : "Show device library"}
          icon="devices" caption="Devices" title="Devices · Search (/)" onClick={onToggleLibrary} />
        <ToolButton label="Select" icon="select" caption="Select" title="Select (V)"
          active={tool === "select"} onClick={() => onTool("select")} />
        <ToolButton label="Wire" icon="wire" caption="Wire" title="Wire (W)"
          active={tool === "wire"} onClick={() => onTool("wire")} />
        <ToolButton label="Junction" icon="junction" title="Junction — Join crossing wires"
          active={tool === "junction"} onClick={() => onTool("junction")} />
        <ToolButton label="Net Label" icon="net" title="Net Label — Attach a name to a wire"
          active={tool === "net-label"} onClick={() => onTool("net-label")} />
        <ToolButton label="Duplicate" icon="duplicate" title="Duplicate selection or device (C)"
          active={tool === "duplicate"} onClick={() => onTool("duplicate")} />
        <span className="toolbar-separator" />
        <ToolButton label="Text" icon="text" active={tool === "text"} onClick={() => onTool("text")} />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button type="button" className="tool-button" variant={shape ? "soft" : "ghost"}
              aria-label="Shapes" aria-pressed={!!shape} title={shape?.[1] ?? "Shapes and notes"}
              color={shape ? "violet" : "gray"}>
              <Icon name={shape?.[0] ?? "rectangle"} /><DropdownMenu.TriggerIcon />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start">
            {shapes.map(([kind, name]) => (
              <DropdownMenu.Item key={kind} onSelect={() => onTool(kind)}
                {...(kind === "note" ? {shortcut: "N"} : {})}>
                <Icon name={kind} />{name}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
      <div className="tool-group" role="group" aria-label="Inspector and export">
        <ToolButton label={propertiesLabel} icon="properties" active={propertiesVisible}
          onClick={onToggleProperties} />
        <Button type="button" variant="outline" aria-label="Export" title="Export"
          className="tool-button export-button" onClick={onExport}>
          <Icon name="export" /><span>Export</span>
        </Button>
      </div>
    </nav>
  );
}
