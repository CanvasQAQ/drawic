import { Button, IconButton, TextField } from "../ui";
import { FilterSelect } from "./FilterSelect";
import { catalogFilter, type CatalogSource } from "../../core/deviceCatalog";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DeviceSymbol } from "../../core/library";
import {
  BUILT_IN_DEVICE_LIBRARY_ID,
  EMBEDDED_DEVICE_LIBRARY_ID,
  USER_DEVICE_LIBRARY_ID,
} from "../../core/deviceLibraryRegistry";
import { Icon } from "./Icons";

type LibrarySource = "all" | CatalogSource;
const origins: Partial<Record<string, CatalogSource>> = {
  [BUILT_IN_DEVICE_LIBRARY_ID]: "built-in",
  [USER_DEVICE_LIBRARY_ID]: "custom",
  [EMBEDDED_DEVICE_LIBRARY_ID]: "project",
};
const common = ["resistor", "capacitor", "ground", "voltage-source", "ac-voltage-source", "nmos", "pmos"];

interface LibraryPanelProps {
  symbols: readonly DeviceSymbol[];
  selectedSymbolId: string | null;
  onSelect: (symbol: DeviceSymbol) => void;
  onCollapse: () => void;
  onManageDevices?: () => void;
  recent?: readonly string[];
  collapsed?: boolean;
  searchRef?: React.RefObject<HTMLInputElement | null>;
}

function SymbolPreview({ symbol }: { symbol: DeviceSymbol }) {
  const frame = symbol.frame;
  return (
    <svg className="symbol-preview" aria-hidden="true"
      viewBox={symbol.viewBox || `${frame.x} ${frame.y} ${frame.width} ${frame.height}`}>
      <g dangerouslySetInnerHTML={{ __html: symbol.svgBody }} />
    </svg>
  );
}

export function LibraryPanel({
  symbols, selectedSymbolId, onSelect, onCollapse, onManageDevices, recent,
  collapsed, searchRef,
}: LibraryPanelProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [source, setSource] = useState<LibrarySource>("all");
  const [filters, setFilters] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [searching, setSearching] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const categories = useMemo(
    () => [...new Set(symbols.map((symbol) => symbol.category))].sort(),
    [symbols],
  );
  const filtering = source !== "all" || category !== "all";
  const { items, headings } = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matches = catalogFilter(term, category, source);
    const rank = (symbol: DeviceSymbol) => {
      const label = symbol.label.toLowerCase();
      if (label === term || symbol.id === term) return 0;
      if (symbol.spice?.prefix?.toLowerCase() === term) return 1;
      return label.startsWith(term) ? 2 : 3;
    };
    const filtered = symbols
      .filter(symbol => symbol.palette && matches(symbol, origins[symbol.libraryId]))
      .sort((a, b) => (term ? rank(a) - rank(b) : 0) || a.label.localeCompare(b.label));
    const headings = new Map<number, string>();
    if (term || filtering) return { items: filtered, headings };

    const remaining = new Map(filtered.map(symbol => [symbol.id, symbol]));
    const items: DeviceSymbol[] = [];
    function append(title: string, ids: readonly string[]) {
      const start = items.length;
      for (const id of ids) {
        const symbol = remaining.get(id);
        if (!symbol) continue;
        items.push(symbol);
        remaining.delete(id);
      }
      if (items.length > start) headings.set(start, title);
    }
    append("Recent", recent ?? []);
    append("Common", common);
    append("More devices", [...remaining.keys()]);
    return { items, headings };
  }, [symbols, query, category, source, recent, filtering]);
  const active = Math.max(0, Math.min(cursor, items.length - 1));
  useEffect(() => {
    if (searching) list.current?.querySelector(".is-candidate")?.scrollIntoView?.({ block: "nearest" });
  }, [active, searching, items]);

  return (
    <aside className="library-panel" aria-label="Device library" hidden={collapsed}>
      <div className="library-heading">
        <h2>Devices</h2>
        <IconButton variant={filters || filtering ? "soft" : "ghost"} color={filtering ? "violet" : "gray"}
          aria-label="Device filters" aria-expanded={filters} title="Category and source"
          onClick={() => setFilters(!filters)}>
          <Icon name="filter" />
        </IconButton>
        <IconButton variant="ghost" color="gray" title="Hide device library" aria-label="Hide device library"
          onClick={onCollapse}>
          <Icon name="collapse" />
        </IconButton>
      </div>
      <TextField.Root ref={searchRef} className="device-search" value={query} type="search"
        aria-label="Search devices" placeholder="Search devices" title="Search devices (/)"
        onChange={event => { setQuery(event.target.value); setCursor(0); }}
        onFocus={() => setSearching(true)} onBlur={() => setSearching(false)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            setCursor(Math.max(0, Math.min(items.length - 1, active + (event.key === "ArrowDown" ? 1 : -1))));
          } else if (event.key === "Enter" && items[active]) {
            event.preventDefault();
            event.currentTarget.blur();
            onSelect(items[active]);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setQuery("");
            setCursor(0);
            event.currentTarget.blur();
          }
        }}>
        <TextField.Slot>
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="10" cy="10" r="6" /><path d="M15 15l5 5" />
          </svg>
        </TextField.Slot>
      </TextField.Root>
      {(filters || filtering) && (
        <div className="device-filters">
          {(filters || category !== "all") && <FilterSelect label="Category" value={category}
            onChange={value => { setCategory(value); setCursor(0); }}
            options={[{ value: "all", label: "All categories" }, ...categories.map(value => ({ value, label: value }))]} />}
          {(filters || source !== "all") && <FilterSelect label="Source" value={source}
            onChange={value => { setSource(value as LibrarySource); setCursor(0); }}
            options={[{ value: "all", label: "All sources" }, { value: "built-in", label: "Built-in" },
              { value: "custom", label: "Custom" }, { value: "project", label: "This project" }]} />}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {items.length} devices {searching && items[active]?.label}
      </span>
      <div className="device-list" ref={list}>
        {items.map((symbol, i) => (
          <React.Fragment key={symbol.id}>
            {headings.has(i) && <h3>{headings.get(i)}</h3>}
            <Button variant={selectedSymbolId === symbol.id ? "soft" : "ghost"}
              color={selectedSymbolId === symbol.id ? "violet" : "gray"}
              type="button" className={`symbol-tile${searching && i === active ? " is-candidate" : ""}`}
              onClick={() => onSelect(symbol)}
              aria-label={symbol.label} title={`${symbol.label} · ${symbol.category} · ${symbol.pins.length} pins`}
              aria-pressed={selectedSymbolId === symbol.id}>
              <SymbolPreview symbol={symbol} />
              <span className="symbol-label">{symbol.label.replace(/^Independent (Voltage|Current) Source$/, "$1 Source")}</span>
            </Button>
          </React.Fragment>
        ))}
        {!items.length && (
          <div className="empty-library">
            No matching devices
            <Button type="button" onClick={() => {
              setQuery(""); setCategory("all"); setSource("all"); setCursor(0);
            }}>Clear filters</Button>
          </div>
        )}
      </div>
      {onManageDevices && (
        <Button variant="ghost" type="button" className="library-manage" onClick={onManageDevices}>
          <Icon name="devices" width={15} height={15} /> Manage devices
        </Button>
      )}
    </aside>
  );
}
