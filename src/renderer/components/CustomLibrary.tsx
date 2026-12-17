import { Button, Checkbox, ContextMenu, TextField } from "../ui";
import React, { useMemo } from "react";
import { catalogFilter } from "../../core/deviceCatalog";
import type { DeviceLibraryRecord } from "../../core/library";
import { Icon } from "./Icons";

interface Props {
  devices: DeviceLibraryRecord[];
  query: string;
  onQuery: (value: string) => void;
  currentId: string | null;
  onPlace: (id: string) => void;
  selectedIds: ReadonlySet<string>;
  dirty: boolean;
  saving: boolean;
  persisted: boolean;
  onSelect: (id: string, checked: boolean) => void;
  onNew: () => void;
  onBrowse: () => void;
  onImport: () => void;
  onExport: () => void;
  onRefresh: () => void;
  onEdit: (record: DeviceLibraryRecord) => void;
  onDuplicate: (record: DeviceLibraryRecord) => void;
  onDelete: (id: string) => void;
  onSave: () => void;
}

export function CustomLibrary(props: Props) {
  const { query, onQuery: setQuery } = props;
  const filtered = useMemo(() => {
    const matches = catalogFilter(query, "all", "custom");
    return props.devices.filter(record => matches(record, "custom"));
  }, [props.devices, query]);

  return <section className="custom-workspace" aria-label="Custom library">
    <header className="custom-heading">
      <div className="custom-filter">
        <TextField.Root type="search" placeholder="Search name, pin or keyword" aria-label="Find a custom device"
          value={query} onChange={event => setQuery(event.target.value)} />
        {query && <span>{filtered.length} of {props.devices.length}</span>}
      </div>
      <div className="custom-buttons">
        <Button variant="ghost" onClick={props.onImport}>Import library…</Button>
        <Button variant="ghost" disabled={!props.devices.length} onClick={props.onExport}>
          <Icon name="export"/> Export {props.selectedIds.size ? props.selectedIds.size+" selected" : "all"}
        </Button>
        <Button variant="solid" className="custom-primary" onClick={props.onNew}><Icon name="new"/> New device</Button>
      </div>
    </header>
    <div className="custom-records">
      {filtered.map(record => <ContextMenu.Root key={record.id}>
        <ContextMenu.Trigger>
          <article className={`custom-record${props.currentId === record.id ? " is-current" : ""}`}
            tabIndex={0} aria-label={record.title} title={record.id}
            onKeyDown={event => {
              if (event.target === event.currentTarget && event.key === "Enter") props.onEdit(record);
            }}
            onDoubleClick={event => {
              if (!(event.target as Element).closest("button")) props.onEdit(record);
            }}>
            <Checkbox aria-label={"Select "+record.title+" for export"} checked={props.selectedIds.has(record.id)}
              onCheckedChange={checked => props.onSelect(record.id, checked === true)}/>
            <svg viewBox={record.artwork.viewBox} aria-hidden="true">
              <g dangerouslySetInnerHTML={{__html:record.artwork.body}}/>
            </svg>
            <div><strong>{record.title}</strong>
              <small>{record.category} · {record.pins.length} {record.pins.length === 1 ? "pin" : "pins"}</small>
            </div>
            <div className="custom-buttons">
              <Button onClick={()=>props.onEdit(record)}>Edit</Button>
              <Button variant="ghost" onClick={()=>props.onPlace(record.id)}>Place</Button>
              <Button variant="ghost" onClick={()=>props.onDuplicate(record)}>Duplicate</Button>
              <Button variant="ghost" color="red" onClick={()=>props.onDelete(record.id)}>Delete</Button>
            </div>
          </article>
        </ContextMenu.Trigger>
        <ContextMenu.Content aria-label={record.title + " actions"}>
          <ContextMenu.Item onSelect={() => props.onPlace(record.id)}>Place on canvas</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => props.onEdit(record)}>Edit</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => props.onDuplicate(record)}>Duplicate</ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item color="red" onSelect={() => props.onDelete(record.id)}>Delete</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Root>)}
      {!props.devices.length ? <div className="custom-empty">
        <h3>No custom devices yet</h3><p>Create a device, import a library, or clone a symbol from Browse.</p>
        <Button onClick={props.onBrowse}>Browse devices to clone</Button>
      </div> : !filtered.length && <div className="custom-empty"><p>No devices match this search.</p><Button onClick={()=>setQuery("")}>Clear search</Button></div>}
    </div>
    <footer className="custom-save">
      <span role="status">{props.dirty ? "Unsaved library changes" : props.persisted ? "Saved locally" : "Local library"}</span>
      <div className="custom-buttons">
        <Button variant="ghost" onClick={props.onRefresh} title="Update the project's embedded devices from this library draft">Refresh project devices</Button>
        <Button variant="solid" className="custom-primary" disabled={!props.dirty || props.saving} onClick={props.onSave}>
          <Icon name="save"/> {props.saving ? "Saving…" : "Save library to disk"}
        </Button>
      </div>
    </footer>
  </section>;
}
