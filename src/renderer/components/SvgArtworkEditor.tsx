import { TextField } from "../ui";
import React, { useState } from "react";
import { FilterSelect } from "./FilterSelect";
import { readSvg } from "./deviceSvg";

const attributes: Record<string, string[]> = {
  path: ["d"], line: ["x1", "y1", "x2", "y2"], polyline: ["points"], polygon: ["points"],
  rect: ["x", "y", "width", "height", "rx", "ry"], circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"], text: ["text", "x", "y", "font-size", "text-anchor"],
};

const labels: Record<string, string> = {
  cx:"Center X", cy:"Center Y", r:"Radius", rx:"Radius X", ry:"Radius Y", "stroke-width":"Line width",
  "font-size":"Size", "text-anchor":"Anchor", d:"Path data",
};

function validate(name: string, raw: string) {
  const value = raw.trim();
  if (name === "text") return true;
  if (!value) return !["d", "points", "width", "height", "r"].includes(name);
  switch (name) {
    case "d":
      if (!/^[Mm][MmZzLlHhVvCcSsQqTtAa\d\s.,eE+\-]+$/.test(value)) return false;
      return globalThis.CSS?.supports?.("d", `path("${value.replace(/\s+/g, " ")}")`) ?? true;
    case "transform": {
      const arity: Record<string, number[]> = {
        matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1],
      };
      const operations = [...value.matchAll(/([a-zA-Z]+)\s*\(([^()]*)\)/g)];
      return operations.map(op => op[0]).join("").replace(/\s+/g, "") === value.replace(/\s+/g, "") &&
        operations.every(([, op, args]) => {
          const values = args!.trim().split(/[\s,]+/);
          return arity[op!]?.includes(values.length) && values.every(n => n && Number.isFinite(Number(n)));
        });
    }
    case "stroke": case "fill": return /^(?:none|currentColor|#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8}))$/i.test(value);
    case "text-anchor": return /^(start|middle|end)$/.test(value);
    case "points": {
      const values = value.split(/[\s,]+/);
      return values.length >= 4 && values.length % 2 === 0 && values.every(n => n && Number.isFinite(Number(n)));
    }
    default: return Number.isFinite(Number(value)) &&
      (!["r","rx","ry","width","height","stroke-width","font-size"].includes(name) || Number(value) >= 0);
  }
}

function updateText(element: Element, value: string) {
  // Keep the inherited tspan hierarchy and run styling. A changed final
  // run absorbs extra characters without discarding the preceding runs.
  const iterator = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const runs: Node[] = [];
  while (iterator.nextNode()) runs.push(iterator.currentNode);
  if (!runs.length) element.textContent = value;
  let rest = value;
  runs.forEach((run, index) => {
    const count = index === runs.length - 1 ? rest.length : run.textContent?.length ?? 0;
    run.textContent = rest.slice(0, count);
    rest = rest.slice(count);
  });
}

export function SvgArtworkEditor({ body, parts, selected, onSelect, onChange, onError }: {
  body: string;
  parts: Element[];
  selected: number;
  onSelect: (index: number) => void;
  onChange: (body: string) => void;
  onError: (error: string) => void;
}) {
  const element = parts[selected];
  return <section className="svg-artwork-editor">
    <FilterSelect label="Artwork element" value={String(selected)} onChange={value => onSelect(Number(value))}
      options={[{ value: "-1", label: "Choose an element" }, { value: "-2", label: "All artwork" },
        ...parts.map((item, index) => ({ value: String(index), label: `${index + 1} · ${item.tagName}` }))]}/>
    {element && <ElementFields key={selected} element={element} onError={onError}
      onChange={(name,value) => {
        const svg = readSvg(body);
        const part = svg.parts[selected]!;
        if (name === "text") updateText(part, value);
        else if (value.trim()) part.setAttribute(name, value.trim());
        else part.removeAttribute(name);
        onChange(svg.root.innerHTML);
      }}/>}
  </section>;
}

// Valid input updates artwork and history immediately. Invalid text stays in
// the field and blocks saving, so switching objects cannot discard a draft.
function ElementFields({ element, onChange, onError }: {
  element: Element;
  onChange: (field: string, value: string) => void;
  onError: (message: string) => void;
}) {
  const [invalid, setInvalid] = useState<Record<string,string>>({});
  const transforms: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const transform = node.getAttribute("transform");
    if (transform) transforms.unshift(transform);
  }
  const fields = [...(attributes[element.tagName] ?? []), "stroke-width", "stroke",
    ...(element.tagName === "line" ? [] : ["fill"]), "transform"];
  const advanced = ["d","points","transform","text-anchor","stroke","fill"];
  const input = (name: string) => {
    const value = name === "text" ? element.textContent : element.getAttribute(name);
    const label = labels[name] ?? name[0]!.toUpperCase() + name.slice(1);
    return <label key={name} className={advanced.includes(name) || name === "text" ? "is-wide" : undefined}>
      {label}
      <TextField.Root aria-label={`SVG ${name}`} aria-invalid={name in invalid}
        placeholder={element.parentElement?.closest(`[${name}]`)?.getAttribute(name)
          ?? (name === "stroke" || name === "fill" ? "Inherited" : "")}
        value={invalid[name] ?? value ?? ""} onChange={event => {
          const next = event.target.value;
          const errors = {...invalid};
          if (validate(name,next)) {
            delete errors[name];
            onChange(name,next);
          } else errors[name] = next;
          setInvalid(errors);
          const field = Object.keys(errors)[0];
          onError(field ? `Check ${field}. Use SVG coordinates or a local color value.` : "");
        }} />
    </label>;
  };
  return <>
    {transforms.length > 0 && <div className="device-editor-note">
      Local coordinates · <code>{transforms.join(" ")}</code>
    </div>}
    <div className="svg-element-fields">{fields.filter(name => !advanced.includes(name)).map(input)}</div>
    <details className="device-editor-advanced">
      <summary>Advanced SVG</summary>
      <div className="svg-element-fields">{fields.filter(name => advanced.includes(name)).map(input)}</div>
    </details>
  </>;
}
