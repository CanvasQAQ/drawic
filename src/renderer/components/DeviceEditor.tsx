import { AlertDialog, Button, Checkbox, TextField, ownsShortcut } from "../ui";
import { FilterSelect } from "./FilterSelect";
import { SvgArtworkEditor } from "./SvgArtworkEditor";
import { measureSvgParts, readSvg, removeSvgParts, svgArtworkPreview, transformSvgParts, type SvgPart } from "./deviceSvg";
import "./deviceEditor.css";
import type { DeviceActions } from "../deviceWorkspace";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DeviceLibraryPin, DeviceLibraryRecord } from "../../core/library";
import type { Point, SymbolSide } from "../../core/model";
import {
  arcPath,
  defaultLabelAnchors,
  deviceShapeBounds,
  unionBoxes,
  moveShape,
  nextPinId,
  nextShapeId,
  scaleShape,
  snapArtworkShape,
  artworkFullBounds,
  serializeDeviceArtwork,
  snapPinToFrame,
  validateDeviceArtwork,
  type DeviceArtworkShape,
  type DeviceBox,
  type DeviceFrame,
} from "../../core/deviceArtwork";
import { sameDeviceRecord } from "../../core/deviceLibraryRegistry";
import { sha256Hex } from "../../core/hash";
import { Icon, type IconName } from "./Icons";

type EditorTool =
  | "select"
  | "line"
  | "polyline"
  | "rect"
  | "circle"
  | "ellipse"
  | "arc"
  | "text"
  | "pin";

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface DeviceProperties {
  title: string;
  category: string;
  keywordsText: string;
  frameWidth: number;
  frameHeight: number;
  electrical: boolean;
  palette: boolean;
  spicePrefix: string;
  spiceDefault: string;
  spiceSupported: boolean;
}

interface Snapshot {
  properties: DeviceProperties;
  svgBody: string;
  shapes: DeviceArtworkShape[];
  pins: DeviceLibraryPin[];
}

interface HistoryState {
  past: Snapshot[];
  present: Snapshot;
  future: Snapshot[];
}

interface ArtworkSelection {
  kind: "art";
  shapeIds: string[];
  svg: number[];
}
type Selection = ArtworkSelection | { kind: "pin"; id: string } | null;

const emptyArtwork: ArtworkSelection = { kind: "art", shapeIds: [], svg: [] };
function selectedItem(id: string): ArtworkSelection {
  return { ...emptyArtwork, shapeIds: [id] };
}

function toggleItem<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter(id => id !== item) : [...items, item];
}

function artworkCount(items: ArtworkSelection) {
  return items.shapeIds.length + items.svg.length;
}

function selectionBounds(art: ArtworkSelection, shapes: DeviceArtworkShape[], parts: SvgPart[]) {
  return unionBoxes([
    ...shapes.filter(shape => art.shapeIds.includes(shape.id)).map(deviceShapeBounds),
    ...parts.filter((_, index) => art.svg.includes(index)).map(part => part.bounds),
  ]);
}

interface DragState {
  mode: "create" | "move" | "resize" | "pin" | "marquee";
  start: Point;
  original: Snapshot;
  tool?: EditorTool;
  art?: ArtworkSelection;
  bounds?: DeviceBox;
  pinId?: string;
  handle?: ResizeHandle;
}

interface DeviceEditorProps {
  savedRecord?: DeviceLibraryRecord | undefined;
  actions?: React.RefObject<DeviceActions | null> | undefined;
  onDirty?: ((dirty: boolean) => void) | undefined;
  initial: DeviceLibraryRecord;
  mode: "create" | "edit" | "clone";
  artworkLocked: boolean;
  onSave: (record: DeviceLibraryRecord) => void;
  onCancel: () => void;
  saving?: boolean | undefined;
  saveError?: string | undefined;
  onPlace?: (() => void) | undefined;
  onExportFailed?: (() => void) | undefined;
}

const DIRECTION_LABELS: Record<SymbolSide, string> = {
  north: "North",
  east: "East",
  south: "South",
  west: "West",
};

const TOOLS: { tool: EditorTool; label: string; title: string; icon: IconName }[] = [
  { tool: "select", label: "Select", title: "Select and move shapes (V)", icon: "select" },
  { tool: "line", label: "Line", title: "Draw a line (L)", icon: "line" },
  { tool: "polyline", label: "Poly", title: "Draw connected lines; finish with Enter", icon: "polyline" },
  { tool: "rect", label: "Rect", title: "Draw a rectangle (R)", icon: "rectangle" },
  { tool: "circle", label: "Circle", title: "Draw a circle (C)", icon: "circle" },
  { tool: "ellipse", label: "Ellipse", title: "Draw an ellipse", icon: "ellipse" },
  { tool: "arc", label: "Arc", title: "Draw an arc from a center point", icon: "arc" },
  { tool: "text", label: "Text", title: "Add a text label (T)", icon: "text" },
  { tool: "pin", label: "Pin", title: "Place pins on the 10-unit grid (P)", icon: "pin" },
];

const TOOL_GROUPS: { label: string; tools: EditorTool[] }[] = [
  { label: "Edit", tools: ["select"] },
  { label: "Draw", tools: ["line", "polyline", "rect", "circle", "ellipse", "arc", "text"] },
  { label: "Connect", tools: ["pin"] },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function snapValue(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function parseKeywords(value: string): string[] {
  return [...new Set(
    value
      .split(",")
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean),
  )];
}

function pointDistance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function normalizeBox(start: Point, current: Point): DeviceBox {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y),
  };
}

function createShapeFromDrag(
  tool: EditorTool,
  start: Point,
  current: Point,
  existing: readonly DeviceArtworkShape[],
): DeviceArtworkShape | null {
  const box = normalizeBox(start, current);
  const id = nextShapeId(existing);
  switch (tool) {
    case "line":
      if (pointDistance(start, current) < 0.5) {
        return null;
      }
      return {
        id,
        kind: "line",
        x1: start.x,
        y1: start.y,
        x2: current.x,
        y2: current.y,
      };
    case "rect":
      if (box.width < 0.5 || box.height < 0.5) {
        return null;
      }
      return { id, kind: "rect", ...box };
    case "circle": {
      const r = Math.min(box.width, box.height) / 2;
      if (r < 0.5) {
        return null;
      }
      return snapArtworkShape({
        id,
        kind: "circle",
        cx: box.x + box.width / 2,
        cy: box.y + box.height / 2,
        r,
      });
    }
    case "ellipse":
      if (box.width < 0.5 || box.height < 0.5) {
        return null;
      }
      return snapArtworkShape({
        id,
        kind: "ellipse",
        cx: box.x + box.width / 2,
        cy: box.y + box.height / 2,
        rx: box.width / 2,
        ry: box.height / 2,
      });
    case "arc": {
      const r = pointDistance(start, current);
      if (r < 0.5) {
        return null;
      }
      return snapArtworkShape({
        id,
        kind: "arc",
        cx: start.x,
        cy: start.y,
        r,
        startAngle: 0,
        endAngle:
          (Math.atan2(current.y - start.y, current.x - start.x) * 180) /
          Math.PI,
      });
    }
    default:
      return null;
  }
}

function hitShape(shape: DeviceArtworkShape, pixelsPerUnit: number) {
  const common = {
    "data-shape-id": shape.id,
    stroke: "transparent",
    strokeWidth: (shape.strokeWidth ?? 1.6) + 8 / pixelsPerUnit,
    fill: "none",
    style: { pointerEvents: "stroke" as const },
  };
  switch (shape.kind) {
    case "line":
      return (
        <line
          {...common}
          x1={shape.x1}
          y1={shape.y1}
          x2={shape.x2}
          y2={shape.y2}
        />
      );
    case "polyline":
      return (
        <polyline
          {...common}
          points={shape.points.map((point) => `${point.x},${point.y}`).join(" ")}
        />
      );
    case "rect":
      return (
        <rect
          {...common}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          fill="transparent"
          style={{ pointerEvents: "all" }}
        />
      );
    case "circle":
      return (
        <circle
          {...common}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill="transparent"
          style={{ pointerEvents: "all" }}
        />
      );
    case "ellipse":
      return (
        <ellipse
          {...common}
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill="transparent"
          style={{ pointerEvents: "all" }}
        />
      );
    case "arc":
      return <path {...common} d={arcPath(shape)} />;
    case "text": {
      const bounds = deviceShapeBounds(shape);
      return (
        <rect
          data-shape-id={shape.id}
          x={bounds.x}
          y={bounds.y}
          width={Math.max(4, bounds.width)}
          height={Math.max(4, bounds.height)}
          fill="transparent"
          stroke="none"
          style={{ pointerEvents: "all" }}
        />
      );
    }
  }
}

function NumericField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="device-editor-field">
      <span>{label}</span>
      <TextField.Root
        type="number"
        value={draft ?? value}
        onBlur={() => setDraft(null)}
        step={step}
        min={min}
        max={max}
        onChange={(event) => {
          if (event.target === document.activeElement) setDraft(event.target.value);
          const next = event.target.valueAsNumber;
          if (Number.isFinite(next)) {
            onChange(next);
          }
        }}
      />
    </label>
  );
}

function MoveArtwork({ onMove, all }: { onMove: (offset: Point) => void; all: boolean }) {
  const [offset, setOffset] = useState({ x: "", y: "" });
  return <details className="device-editor-advanced">
    <summary>Move by</summary>
    <div className="device-editor-row">
      {(["x", "y"] as const).map(axis => (
        <label className="device-editor-field" key={axis}>
          <span>{axis.toUpperCase()}</span>
          <TextField.Root type="number" value={offset[axis]} placeholder="0"
            aria-label={"Move " + (all ? "all" : "selected") + " artwork " + axis.toUpperCase()}
            onChange={event => setOffset({ ...offset, [axis]: event.target.value })} />
        </label>
      ))}
    </div>
    <Button type="button" onClick={() => {
      onMove({ x: Math.round(Number(offset.x)), y: Math.round(Number(offset.y)) });
      setOffset({ x: "", y: "" });
    }}>Move selected artwork</Button>
  </details>;
}

function shapeLabel(shape: DeviceArtworkShape): string {
  switch (shape.kind) {
    case "line":
      return "Line";
    case "polyline":
      return shape.closed ? "Polygon" : "Polyline";
    case "rect":
      return "Rectangle";
    case "circle":
      return "Circle";
    case "ellipse":
      return "Ellipse";
    case "arc":
      return "Arc";
    case "text":
      return "Text";
  }
}

export function DeviceEditor({
  initial,
  mode,
  artworkLocked,
  onSave,
  onCancel, actions, onDirty, savedRecord, saving, saveError, onPlace, onExportFailed,
}: DeviceEditorProps) {
  const initialCenter = {
    x: initial.frame.x + initial.frame.width / 2,
    y: initial.frame.y + initial.frame.height / 2,
  };
  // Pins always use offsets from the frame center. SVG and primitive geometry
  // stay in the original viewBox, even when that origin is asymmetric.
  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: {
      shapes: initial.artwork.shapes ?? [], pins: initial.pins,
      svgBody: artworkLocked ? initial.artwork.baseBody ?? initial.artwork.body : "",
      properties: {
        title: initial.title, category: initial.category, keywordsText: initial.keywords.join(", "),
        frameWidth: initial.frame.width, frameHeight: initial.frame.height,
        electrical: initial.electrical, palette: initial.palette,
        spicePrefix: initial.spice.prefix, spiceDefault: initial.spice.defaultValue,
        spiceSupported: initial.spice.supported,
      },
    },
    future: [],
  }));
  const { title, category, keywordsText, frameWidth, frameHeight, electrical, palette,
    spicePrefix, spiceDefault, spiceSupported } = history.present.properties;
  const historyInput = useRef<Element | null>(null);
  const reservedPins = useRef([...initial.pins]);
  const [pinHover, setPinHover] = useState<Point | null>(null);
  const [marquee, setMarquee] = useState<DeviceBox | null>(null);
  const [svgError, setSvgError] = useState("");
  const [inspectorRevision, setInspectorRevision] = useState(0);
  const [parts, setParts] = useState<SvgPart[]>([]);
  const [submitted, setSubmitted] = useState<{ fingerprint: string; leave: boolean; record: DeviceLibraryRecord } | null>(null);
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const previewRef = useRef<Snapshot | null>(null);
  const [tool, setTool] = useState<EditorTool>("select");
  const [selection, setSelection] = useState<Selection>(null);
  const [pendingPolyline, setPendingPolyline] = useState<Point[]>([]);
  const selected = selection?.kind === "art" ? selection : emptyArtwork;
  const selectedCount = artworkCount(selected);
  const selectedIndex = selectedCount === 1 ? selected.svg[0] ?? -1 : -1;
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmBack, setConfirmBack] = useState(false);
  const [pixelsPerUnit, setPixelsPerUnit] = useState(10);
  const dragRef = useRef<DragState | null>(null);
  const canvasRef = useRef<SVGSVGElement | null>(null);
  const inspectorRef = useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }, [selection, saveError, errors.length]);

  const frame = useMemo<DeviceFrame>(
    () => ({
      x: initialCenter.x - frameWidth / 2,
      y: initialCenter.y - frameHeight / 2,
      width: frameWidth,
      height: frameHeight,
    }),
    [frameHeight, frameWidth, initialCenter.x, initialCenter.y],
  );

  useEffect(() => {
    const svg = canvasRef.current;
    if (!svg) {
      return;
    }
    const update = () => {
      const rect = svg.getBoundingClientRect();
      const scale = Math.min(
        rect.width / Math.max(0.1, frame.width),
        rect.height / Math.max(0.1, frame.height),
      );
      if (Number.isFinite(scale) && scale > 0) {
        setPixelsPerUnit(scale);
      }
    };
    update();
    window.addEventListener("resize", update);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(svg);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [frame.height, frame.width]);
  const snapshot = preview ?? history.present;
  const svgParts = useMemo(() => snapshot.svgBody ? readSvg(snapshot.svgBody).parts : [], [snapshot.svgBody]);
  const svgMarkup = useMemo(() => svgArtworkPreview(snapshot.svgBody, selected.svg),
    [snapshot.svgBody, selected.svg]);
  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas && snapshot.svgBody) setParts(measureSvgParts(canvas));
    else setParts([]);
  }, [snapshot.svgBody]);

  const draftFingerprint = JSON.stringify(history.present);
  const [savedFingerprint, setSavedFingerprint] = useState(draftFingerprint);
  const isDirty = draftFingerprint !== savedFingerprint || Boolean(saveError || svgError) || pendingPolyline.length > 0;
  const selectedBounds = selectionBounds(selected, snapshot.shapes, parts);
  const updatePreview = (next: Snapshot) => {
    previewRef.current = next;
    setPreview(next);
  };
  const clearPreview = () => {
    previewRef.current = null;
    setPreview(null);
  };
  const handleSize = 8 / pixelsPerUnit;
  const handleHit = 16 / pixelsPerUnit;
  const pinRadius = 3.5 / pixelsPerUnit;
  const pinHit = 9 / pixelsPerUnit;
  const gridLabelSize = Math.min(10 / pixelsPerUnit, frame.height * 0.06);
  const pinTick = 7 / pixelsPerUnit;
  const snap = (value: number): number => snapValue(value, 1);
  const selectedShape = selectedCount === 1
    ? snapshot.shapes.find(shape => shape.id === selected.shapeIds[0]) : undefined;
  const selectedPin = selection?.kind === "pin"
    ? snapshot.pins.find(pin => pin.id === selection.id) : undefined;
  const selectedPart = svgParts[selectedIndex];

  const commit = useCallback((next: Snapshot, field = false) => {
    const input = field && document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
    const continued = input && input === historyInput.current;
    historyInput.current = input;
    setHistory(current => ({
      past: continued ? current.past : [...current.past.slice(-99), current.present],
      present: next,
      future: [],
    }));
    setErrors([]);
    previewRef.current = null;
    setPreview(null);
  }, []);

  const editProperties = (patch: Partial<DeviceProperties>) => {
    commit({ ...history.present, properties: { ...history.present.properties, ...patch } }, true);
  };

  const resetGesture = useCallback(() => {
    historyInput.current = null;
    dragRef.current = null;
    previewRef.current = null;
    setPreview(null);
    setMarquee(null);
    setPinHover(null);
    setErrors([]);
  }, []);

  const discardInvalidField = useCallback(() => {
    setSvgError("");
    setInspectorRevision(value => value + 1);
  }, []);
  const undo = useCallback(() => {
    resetGesture();
    if (svgError) { discardInvalidField(); return; }
    setHistory((current) => {
      const previous = current.past.at(-1);
      if (!previous) {
        return current;
      }
      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future],
      };
    });
  }, [discardInvalidField, resetGesture, svgError]);

  const redo = useCallback(() => {
    if (svgError) return;
    resetGesture();
    setHistory((current) => {
      const next = current.future[0];
      if (!next) {
        return current;
      }
      return {
        past: [...current.past, current.present],
        present: next,
        future: current.future.slice(1),
      };
    });
  }, [resetGesture, svgError]);

  // A removed SVG element can shift every following index. Never carry a
  // stale selection across structural history changes.
  React.useLayoutEffect(() => {
    setSelection(null);
  }, [svgParts.length]);
  React.useLayoutEffect(() => {
    setSelection(current => {
      if (current?.kind === "pin" && !history.present.pins.some(pin => pin.id === current.id)) return null;
      if (current?.kind === "art" && current.shapeIds.some(id =>
        !history.present.shapes.some(shape => shape.id === id))) return null;
      return current;
    });
  }, [history.present.shapes, history.present.pins]);

  const pointFromEvent = useCallback(
    (event: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>): Point => {
      const svg = canvasRef.current;
      if (!svg) {
        return { x: 0, y: 0 };
      }
      const rect = svg.getBoundingClientRect();
      const scale = Math.min(
        rect.width / Math.max(0.1, frame.width),
        rect.height / Math.max(0.1, frame.height),
      );
      const offsetX = (rect.width - frame.width * scale) / 2;
      const offsetY = (rect.height - frame.height * scale) / 2;
      return {
        x: frame.x + (event.clientX - rect.left - offsetX) / scale,
        y: frame.y + (event.clientY - rect.top - offsetY) / scale,
      };
    },
    [frame.height, frame.width, frame.x, frame.y],
  );

  const updateShape = (shape: DeviceArtworkShape) => {
    commit({
      ...snapshot,
      shapes: snapshot.shapes.map(candidate => candidate.id === shape.id ? snapArtworkShape(shape) : candidate),
    }, true);
  };

  const updatePin = (pin: DeviceLibraryPin) => {
    commit({
      ...snapshot,
      pins: snapshot.pins.map(original => original.id === pin.id ? {
        ...pin,
        x: original.x === pin.x ? pin.x : snapValue(pin.x, 10),
        y: original.y === pin.y ? pin.y : snapValue(pin.y, 10),
      } : original),
    }, true);
  };

  const deleteSelection = useCallback(() => {
    if (!selection || svgError || saving) return;
    const current = history.present;
    if (selection.kind === "art") {
      commit({
        ...current,
        shapes: current.shapes.filter(shape => !selection.shapeIds.includes(shape.id)),
        svgBody: selection.svg.length ? removeSvgParts(current.svgBody, selection.svg) : current.svgBody,
      });
    } else {
      commit({ ...current, pins: current.pins.filter(pin => pin.id !== selection.id) });
    }
    setSelection(null);
  }, [commit, history.present, selection, svgError, saving]);

  const selectAll = useCallback(() => {
    if (svgError) return;
    setTool("select");
    setPendingPolyline([]);
    const art: ArtworkSelection = {
      kind: "art", shapeIds: history.present.shapes.map(shape => shape.id), svg: svgParts.map((_, index) => index),
    };
    setSelection(artworkCount(art) ? art : null);
  }, [history.present.shapes, svgParts, svgError]);

  const finishPolyline = useCallback(() => {
    if (pendingPolyline.length < 2) {
      setPendingPolyline([]);
      return;
    }
    const id = nextShapeId(history.present.shapes);
    commit({
      ...history.present,
      shapes: [
        ...history.present.shapes,
        { id, kind: "polyline", points: pendingPolyline },
      ],
    });
    setPendingPolyline([]);
    setSelection(selectedItem(id));
    setTool("select");
  }, [commit, history.present, pendingPolyline]);

  const snapContact = (point: Point) => snapPinToFrame(
    { x: point.x - initialCenter.x, y: point.y - initialCenter.y },
    { ...frame, x: -frame.width / 2, y: -frame.height / 2 },
  );

  const addPin = (point: Point) => {
    const snapped = snapContact(point);
    if (snapshot.pins.some(pin => pin.x === snapped.x && pin.y === snapped.y)) {
      setErrors(["A pin already occupies this contact."]);
      return;
    }
    const id = nextPinId(reservedPins.current);
    const used = new Set(history.present.pins.flatMap(pin => [pin.key, pin.name]));
    let next = 1;
    while (used.has(String(next))) next++;
    const label = String(next);
    const pin: DeviceLibraryPin = {
      id,
      key: label,
      name: label,
      role: "passive",
      direction: snapped.direction,
      side: snapped.direction,
      x: snapped.x,
      y: snapped.y,
    };
    // A removed pin can still be referenced by an open project. A newly
    // created contact must not acquire that pin's identity on refresh.
    reservedPins.current.push(pin);
    commit({
      ...history.present,
      pins: [...history.present.pins, pin],
    });
    setSelection({ kind: "pin", id });
  };

  const addText = (point: Point) => {
    const id = nextShapeId(history.present.shapes);
    commit({
      ...history.present,
      shapes: [
        ...history.present.shapes,
        {
          id,
          kind: "text",
          x: point.x,
          y: point.y,
          text: "TEXT",
          fontSize: 10,
          anchor: "middle",
        },
      ],
    });
    setSelection(selectedItem(id));
    setTool("select");
  };

  const startDrag = (
    event: React.PointerEvent<SVGSVGElement>,
    drag: Omit<DragState, "start" | "original">,
    start: Point,
  ) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers and some platforms do not support capture.
    }
    dragRef.current = {
      ...drag,
      start,
      original: history.present,
    };
  };

  const translated = (original: Snapshot, art: ArtworkSelection, delta: Point): Snapshot => {
    if (!delta.x && !delta.y) return original;
    return {
      ...original,
      svgBody: transformSvgParts(original.svgBody, art.svg, parts, { offset: delta }),
      shapes: original.shapes.map(shape => art.shapeIds.includes(shape.id) ? moveShape(shape, delta) : shape),
    };
  };

  const chooseTool = useCallback((next: EditorTool) => {
    if (svgError) return;
    resetGesture();
    setTool(next);
    setPendingPolyline([]);
    if (next !== "select") setSelection(null);
  }, [svgError, resetGesture]);

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || saving || svgError) {
      return;
    }
    const rawPoint = pointFromEvent(event);
    const point = { x: snap(rawPoint.x), y: snap(rawPoint.y) };
    if (tool === "select") {
      const target = event.target as SVGElement;
      const handle = target.dataset.handle as ResizeHandle | undefined;

      if (handle && selectedBounds && selectedCount) {
        startDrag(event, { mode: "resize", art: selected, bounds: selectedBounds, handle }, point);
        return;
      }
      const pinId = target.dataset.pinId;
      if (pinId) {
        setSelection({ kind: "pin", id: pinId });
        startDrag(event, { mode: "pin", pinId }, point);
        return;
      }
      const shapeId = target.dataset.shapeId;
      const index = target.closest<SVGElement>("[data-svg-element]")?.dataset.svgElement;
      if (shapeId || index !== undefined) {
        if (event.shiftKey) {
          const art = shapeId
            ? { ...selected, shapeIds: toggleItem(selected.shapeIds, shapeId) }
            : { ...selected, svg: toggleItem(selected.svg, Number(index)) };
          setSelection(artworkCount(art) ? art : null);
          return;
        }
        const included = shapeId ? selected.shapeIds.includes(shapeId) : selected.svg.includes(Number(index));
        const art = included ? selected : shapeId ? selectedItem(shapeId) : { ...emptyArtwork, svg: [Number(index)] };
        setSelection(art);
        startDrag(event, { mode: "move", art }, point);
        return;
      }
      if (!event.shiftKey) setSelection(null);
      startDrag(event, { mode: "marquee", art: event.shiftKey ? selected : emptyArtwork }, point);
      return;
    }
    if (tool === "pin") {
      addPin(rawPoint);
      return;
    }
    if (tool === "text") {
      addText(point);
      return;
    }
    if (tool === "polyline") {
      setPendingPolyline((current) => [...current, point]);
      return;
    }
    startDrag(event, { mode: "create", tool }, point);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      if (tool === "pin") setPinHover(snapContact(pointFromEvent(event)));
      return;
    }
    const rawPoint = pointFromEvent(event);
    const point = { x: snap(rawPoint.x), y: snap(rawPoint.y) };
    if (drag.mode === "create" && drag.tool) {
      const shape = createShapeFromDrag(
        drag.tool,
        drag.start,
        point,
        drag.original.shapes,
      );
      updatePreview(
        shape
          ? { ...drag.original, shapes: [...drag.original.shapes, shape] }
          : drag.original,
      );
      return;
    }
    if (drag.mode === "marquee" && drag.art) {
      const box = normalizeBox(drag.start, point);
      setMarquee(box);
      const inside = (bounds: DeviceBox) => bounds.x >= box.x && bounds.y >= box.y &&
        bounds.x + bounds.width <= box.x + box.width && bounds.y + bounds.height <= box.y + box.height;
      const shapeIds = drag.original.shapes.filter(shape => inside(deviceShapeBounds(shape))).map(shape => shape.id);
      const svg = parts.flatMap(({ bounds }, index) => inside(bounds) ? [index] : []);
      const art: ArtworkSelection = {
        kind: "art", shapeIds: [...new Set([...drag.art.shapeIds, ...shapeIds])], svg: [...new Set([...drag.art.svg, ...svg])],
      };
      setSelection(artworkCount(art) ? art : null);
      return;
    }
    if (drag.mode === "move" && drag.art) {
      updatePreview(translated(drag.original, drag.art, { x: point.x - drag.start.x, y: point.y - drag.start.y }));
      return;
    }
    if (drag.mode === "resize" && drag.art && drag.handle && drag.bounds) {
      const bounds = drag.bounds;
      const targetIds = drag.art.shapeIds;
      const anchor = {
        x: drag.handle.includes("w")
          ? bounds.x + bounds.width
          : drag.handle.includes("e")
            ? bounds.x
            : bounds.x + bounds.width / 2,
        y: drag.handle.includes("n")
          ? bounds.y + bounds.height
          : drag.handle.includes("s")
            ? bounds.y
            : bounds.y + bounds.height / 2,
      };
      const baseX =
        drag.handle.includes("w")
          ? bounds.x
          : drag.handle.includes("e")
            ? bounds.x + bounds.width
            : bounds.x + bounds.width / 2;
      const baseY =
        drag.handle.includes("n")
          ? bounds.y
          : drag.handle.includes("s")
            ? bounds.y + bounds.height
            : bounds.y + bounds.height / 2;
      const scaleX =
        drag.handle.includes("w") || drag.handle.includes("e")
          ? clamp((point.x - anchor.x) / (baseX - anchor.x || 1), 0.05, 20)
          : 1;
      const scaleY =
        drag.handle.includes("n") || drag.handle.includes("s")
          ? clamp((point.y - anchor.y) / (baseY - anchor.y || 1), 0.05, 20)
          : 1;
      updatePreview({
        ...drag.original,
        svgBody: transformSvgParts(drag.original.svgBody, drag.art.svg, parts, {
          offset: { x: anchor.x * (1 - scaleX), y: anchor.y * (1 - scaleY) },
          scale: { x: scaleX, y: scaleY },
        }),
        shapes: drag.original.shapes.map((candidate) =>
          targetIds.includes(candidate.id)
            ? snapArtworkShape(scaleShape(candidate, anchor, scaleX, scaleY))
            : candidate,
        ),
      });
      return;
    }
    if (drag.mode === "pin" && drag.pinId) {
      if (point.x === drag.start.x && point.y === drag.start.y) {
        updatePreview(drag.original);
        return;
      }
      const snapped = snapContact(rawPoint);
      updatePreview({
        ...drag.original,
        pins: drag.original.pins.map((pin) =>
          pin.id === drag.pinId
            ? {
                ...pin,
                x: point.x === drag.start.x ? pin.x : snapped.x,
                y: point.y === drag.start.y ? pin.y : snapped.y,
                direction: snapped.direction,
                side: snapped.direction,
              }
            : pin,
        ),
      });
    }
  };

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture is optional for synthetic and unsupported pointers.
    }
    setMarquee(null);
    const next = previewRef.current;
    if (!next) {
      clearPreview();
      return;
    }
    let changed = false;
    if (drag.mode === "create") {
      changed = next.shapes.length !== drag.original.shapes.length;
    } else if (drag.mode === "move" || drag.mode === "resize") {
      changed = next.svgBody !== drag.original.svgBody ||
        JSON.stringify(next.shapes) !== JSON.stringify(drag.original.shapes);
    } else {
      changed = JSON.stringify(next.pins) !== JSON.stringify(drag.original.pins);
    }
    if (changed) {
      commit(next);
      if (drag.mode === "create") {
        const created = next.shapes.at(-1);
        if (created) {
          setSelection(selectedItem(created.id));
        }
        setTool("select");
      }
    } else {
      clearPreview();
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (ownsShortcut(event) || saving) return;
      if (confirmBack) {
        if (event.key === "Escape") {
          setConfirmBack(false);
          event.preventDefault();
        }
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === "a" && tool === "select") {
        event.preventDefault();
        selectAll();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (selection) {
          event.preventDefault();
          deleteSelection();
        }
        return;
      }
      if (event.key === "Enter" && pendingPolyline.length > 0) {
        event.preventDefault();
        finishPolyline();
        return;
      }
      if (event.key === "Escape") {
        if (dragRef.current) {
          resetGesture();
        } else if (svgError) {
          discardInvalidField();
        } else if (tool !== "select" || pendingPolyline.length) {
          chooseTool("select");
        } else if (selection) {
          setSelection(null);
        } else {
          if (isDirty) setConfirmBack(true);
          else onCancel();
        }
        event.preventDefault();
        return;
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const keys: Record<string, EditorTool> = {
          v: "select", l: "line", r: "rect", c: "circle", t: "text", p: "pin",
        };
        const next = keys[key];
        if (next) chooseTool(next);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    deleteSelection,
    finishPolyline,
    confirmBack,
    isDirty,
    onCancel,
    pendingPolyline.length,
    redo,
    selection,
    resetGesture,
    chooseTool,
    selectAll,
    saving,
    svgError,
    discardInvalidField,
    tool,
    undo,
  ]);

  const save = (leave = false) => {
    if (saving || svgError || previewRef.current) return false;
    if (pendingPolyline.length) {
      setErrors(["Finish the polyline with Enter or cancel it with Esc."]);
      return false;
    }
    const { shapes, pins } = snapshot;
    const validation = validateDeviceArtwork(shapes, pins, frame, {
      requireShapes: !snapshot.svgBody,
      shapeGrid: 1,
      pinGrid: 10,
      originalPins: initial.pins,
    });
    const nextErrors = [...validation];
    if (!title.trim()) {
      nextErrors.push("Device title is required.");
    }
    const body = snapshot.svgBody + serializeDeviceArtwork(shapes);
    if (shapes.some(shape => shape.kind === "text" && !shape.text.trim())) {
      nextErrors.push("Add text or delete the empty label.");
    }
    setErrors(nextErrors);
    if (nextErrors.length > 0) {
      return false;
    }
    const unchanged = body === initial.artwork.body && frameWidth === initial.frame.width &&
      frameHeight === initial.frame.height && pins.length === initial.pins.length &&
      pins.every((pin, i) => pin.x === initial.pins[i]?.x && pin.y === initial.pins[i]?.y);
    const ink = [...parts.map(part => part.bounds), ...shapes.map(deviceShapeBounds)];
    if (snapshot.svgBody && !parts.length) ink.push(initial.labelBounds ?? frame);
    const bounds = artworkFullBounds([], pins, initialCenter);
    const full = unionBoxes(bounds ? [...ink, bounds] : ink) ?? frame;
    const selectionBox = unchanged && initial.selectionBox ? initial.selectionBox : {
      x: full.x - 2, y: full.y - 2,
      width: Math.max(4, full.width) + 4, height: Math.max(4, full.height) + 4,
    };
    const labelBounds = unchanged && initial.labelBounds ? initial.labelBounds : unionBoxes(ink);
    const labelAnchors = unchanged ? initial.labelAnchors : defaultLabelAnchors(selectionBox);
    const viewBox = `${frame.x} ${frame.y} ${frame.width} ${frame.height}`;
    const record: DeviceLibraryRecord = {
      ...initial,
      title: title.trim(),
      category: category.trim() || "custom",
      keywords: parseKeywords(keywordsText),
      electrical,
      palette,
      frame,
      ...(selectionBox ? { selectionBox } : {}),
      ...(labelBounds ? { labelBounds } : {}),
      artwork: {
        type: "svg",
        viewBox,
        body,
        ...(snapshot.svgBody ? { baseBody: snapshot.svgBody } : {}),
        ...(shapes.length > 0 ? { shapes } : {}),
        source: initial.artwork.source || "custom.svg",
        sourceSha256: sha256Hex(body),
      },
      pins,
      labelAnchors,
      spice: {
        ...initial.spice,
        prefix: spicePrefix.trim(),
        defaultValue: spiceDefault,
        supported: spiceSupported,
      },
      metadata: {
        ...initial.metadata,
        sourceCollection: "user",
        sourceRevision: null,
      },
    };
    onSave(record);
    if (saving === undefined) {
      setSavedFingerprint(draftFingerprint);
      if (leave) onCancel();
    } else {
      setSubmitted({ fingerprint: draftFingerprint, leave, record });
    }
    return true;
  };

  React.useLayoutEffect(() => {
    onDirty?.(isDirty);
    return () => onDirty?.(false);
  }, [isDirty, onDirty]);
  React.useLayoutEffect(() => {
    if (!actions) return;
    actions.current = { save: () => (onDisk && !isDirty) || save(), undo, redo, remove: deleteSelection };
    return () => { actions.current = null; };
  });

  const onDisk = useMemo(() => savedRecord !== undefined &&
    sameDeviceRecord(savedRecord, initial), [initial, savedRecord]);
  useEffect(() => {
    if (!submitted || saving || saveError) return;
    if (!savedRecord || !sameDeviceRecord(savedRecord, submitted.record)) return;
    setSavedFingerprint(submitted.fingerprint);
    setSubmitted(null);
    if (submitted.leave && submitted.fingerprint === draftFingerprint && !svgError) onCancel();
  }, [saving, submitted, saveError, savedRecord, onCancel, draftFingerprint, svgError]);
  const saveState = saving ? "Saving…" : saveError ? "Save failed" : isDirty ? "Unsaved changes"
    : onDisk ? "Saved" : mode === "create" ? "New device" : mode === "clone" ? "New clone" : "Unsaved device";
  const requestBack = () => {
    if (saving) return;
    if (isDirty) setConfirmBack(true);
    else onCancel();
  };

  const grid = useMemo(() => {
    const minorStep = Math.max(
      1,
      Math.round(Math.max(frame.width, frame.height) / 80),
    );
    const majorStep = 10;
    const minor: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const major: typeof minor = [];
    const majorX: number[] = [];
    const majorY: number[] = [];
    const limit = 400;
    for (
      let x = Math.ceil(frame.x / minorStep) * minorStep;
      x <= frame.x + frame.width + 0.001 &&
      minor.length + major.length < limit;
      x += minorStep
    ) {
      const isMajor =
        Math.abs(x - Math.round(x / majorStep) * majorStep) < 1e-6;
      const line = { x1: x, y1: frame.y, x2: x, y2: frame.y + frame.height };
      if (isMajor) {
        major.push(line);
        majorX.push(x);
      } else {
        minor.push(line);
      }
    }
    for (
      let y = Math.ceil(frame.y / minorStep) * minorStep;
      y <= frame.y + frame.height + 0.001 &&
      minor.length + major.length < limit * 2;
      y += minorStep
    ) {
      const isMajor =
        Math.abs(y - Math.round(y / majorStep) * majorStep) < 1e-6;
      const line = { x1: frame.x, y1: y, x2: frame.x + frame.width, y2: y };
      if (isMajor) {
        major.push(line);
        majorY.push(y);
      } else {
        minor.push(line);
      }
    }
    return { minor, major, majorX, majorY };
  }, [frame.height, frame.width, frame.x, frame.y]);

  const handles: { handle: ResizeHandle; x: number; y: number }[] = [];
  if (selectedBounds) {
    const { x, y, width, height } = selectedBounds;
    const wide = width * pixelsPerUnit >= 32;
    const tall = height * pixelsPerUnit >= 32;
    if (wide && tall) handles.push(
      { handle: "nw", x, y }, { handle: "ne", x: x + width, y },
      { handle: "se", x: x + width, y: y + height }, { handle: "sw", x, y: y + height },
    );
    else if (wide) handles.push(
      { handle: "w", x, y: y + height / 2 }, { handle: "e", x: x + width, y: y + height / 2 },
    );
    else if (tall) handles.push(
      { handle: "n", x: x + width / 2, y }, { handle: "s", x: x + width / 2, y: y + height },
    );
  }
  const messages = [saveError, svgError, ...errors].filter(Boolean);
  const partLabel = selectedPart?.tagName;
  const heading = selectedCount > 1 ? selectedCount + " shapes" : selectedShape ? shapeLabel(selectedShape)
    : selectedPin ? "Pin" : partLabel ? partLabel[0]!.toUpperCase() + partLabel.slice(1) : "Device";

  return (
    <section
      className="device-editor"
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-editor-title"
    >
      <header className="device-editor-header">
        <Button type="button" variant="ghost" className="device-editor-back" disabled={saving} onClick={requestBack}>
          <span aria-hidden="true">←</span> Device library
        </Button>
        <div className="device-editor-identity">
          <h2 id="device-editor-title">{title || "Untitled device"}</h2>
        </div>
        <div className="device-editor-header-actions">
          <span className={`device-editor-save-state${isDirty ? " is-dirty" : ""}`} role="status">
            {saveState}
          </span>
          <Button variant={onDisk && !isDirty ? "soft" : "solid"} type="button"
            className="device-draft-button"
            disabled={!title.trim() || Boolean(svgError) || saving || (onDisk && !isDirty)}
            onClick={() => save()}>
            <Icon name="save" /> Save device
          </Button>
          {onPlace && onDisk && !isDirty && !saving &&
            <Button variant="solid" onClick={onPlace}>Place</Button>}
        </div>
      </header>

      <div className="device-editor-toolbar" inert={saving}>
        <div className="device-editor-toolbar-tools" role="toolbar" aria-label="Artwork tools">
          {TOOL_GROUPS.map((group) => (
            <div className="device-editor-tool-group" key={group.label} role="group" aria-label={group.label}>
              {TOOLS.filter((item) => group.tools.includes(item.tool)).map((item) => (
                <Button variant={tool === item.tool ? "soft" : "ghost"}
                  color={tool === item.tool ? "violet" : "gray"}
                  aria-label={item.label}
                  key={item.tool}
                  type="button"
                  className={`device-editor-tool${tool === item.tool ? " is-active" : ""}`}
                  title={item.title}
                  aria-pressed={tool === item.tool}
                  onClick={() => chooseTool(item.tool)}
                >
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </Button>
              ))}
            </div>
          ))}
        </div>
        <div className="device-editor-toolbar-actions">
          {pendingPolyline.length > 0 ? (
            <Button variant="solid" type="button" className="primary-button" onClick={finishPolyline}>
              Finish polyline ({pendingPolyline.length})
            </Button>
          ) : null}
          <Button type="button" variant="ghost" className="device-editor-history" disabled={history.past.length === 0 && !svgError} onClick={undo} title="Undo" aria-label="Undo">
            <Icon name="undo" /> <span>Undo</span>
          </Button>
          <Button type="button" variant="ghost" className="device-editor-history" disabled={history.future.length === 0 || Boolean(svgError)} onClick={redo} title="Redo" aria-label="Redo">
            <Icon name="redo" /> <span>Redo</span>
          </Button>
          <Button type="button" variant="ghost" className="device-editor-history" disabled={!snapshot.shapes.length && !svgParts.length}
            onClick={selectAll}>Select all</Button>
        </div>
      </div>

      <div className="device-editor-body" inert={saving}>
        <div className="device-editor-canvas-wrap">
          <div className="device-editor-stage-label" aria-hidden="true">
            <strong>Artwork</strong>
            <span>{frameWidth} × {frameHeight} units</span>
            <span>Grid {tool === "pin" ? 10 : 1}</span>
          </div>
          <svg
            ref={canvasRef}
            className="device-editor-canvas"
            data-tool={tool}
            viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`}
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => setPinHover(null)}
            onPointerCancel={resetGesture}
          >
            <rect
              className="device-editor-paper"
              x={frame.x}
              y={frame.y}
              width={frame.width}
              height={frame.height}
            />
            <g className="device-editor-grid" aria-hidden="true">
              {grid.minor.map((line, index) => (
                <line
                  key={`minor-${index}`}
                  className="device-editor-grid-minor"
                  {...line}
                />
              ))}
              {grid.major.map((line, index) => (
                <line
                  key={`major-${index}`}
                  className="device-editor-grid-major"
                  {...line}
                />
              ))}
              {frame.x < 0 && frame.x + frame.width > 0 ? (
                <line
                  className="device-editor-axis"
                  x1={0}
                  y1={frame.y}
                  x2={0}
                  y2={frame.y + frame.height}
                />
              ) : null}
              {frame.y < 0 && frame.y + frame.height > 0 ? (
                <line
                  className="device-editor-axis"
                  x1={frame.x}
                  y1={0}
                  x2={frame.x + frame.width}
                  y2={0}
                />
              ) : null}
            </g>
            <rect
              className="device-editor-frame"
              x={frame.x}
              y={frame.y}
              width={frame.width}
              height={frame.height}
            />
            <g
              className="device-editor-art"
              data-multiple={selectedCount > 1}
              dangerouslySetInnerHTML={{ __html: svgMarkup + serializeDeviceArtwork(snapshot.shapes) }}
            />
            {snapshot.shapes.map((shape) => (
              <g key={shape.id}>{hitShape(shape, pixelsPerUnit)}</g>
            ))}
            <circle className="device-editor-origin" cx={initialCenter.x} cy={initialCenter.y} r={3 / pixelsPerUnit} />
            <g className="device-editor-grid-labels" aria-hidden="true">
              {grid.majorX.map((x) => (
                <text
                  key={`x-${x}`}
                  x={x + 0.4}
                  y={frame.y + gridLabelSize + 0.4}
                  fontSize={gridLabelSize}
                >
                  {Math.round(x)}
                </text>
              ))}
              {grid.majorY.map((y) => (
                <text
                  key={`y-${y}`}
                  x={frame.x + 0.4}
                  y={y - 0.4}
                  fontSize={gridLabelSize}
                >
                  {Math.round(y)}
                </text>
              ))}
            </g>
            {pendingPolyline.length > 0 ? (
              <polyline
                className="device-editor-pending"
                points={pendingPolyline
                  .map((point) => `${point.x},${point.y}`)
                  .join(" ")}
              />
            ) : null}
            {snapshot.pins.map((pin) => {
              const directionOffset =
                pin.direction === "north"
                  ? { x: 0, y: -1 }
                  : pin.direction === "south"
                    ? { x: 0, y: 1 }
                    : pin.direction === "east"
                      ? { x: 1, y: 0 }
                      : { x: -1, y: 0 };
              // Offset across the lead as well as along it. The ink scales
              // with the drawing while the contact and label stay in pixels.
              const horizontal = directionOffset.x !== 0;
              const clearance = 1.2 + 4 / pixelsPerUnit;
              const labelX = pin.x + (horizontal ? -directionOffset.x * pinRadius * 2.4 : clearance);
              const labelY = pin.y + (horizontal ? -clearance : -directionOffset.y * pinRadius * 2.4 + gridLabelSize / 3);
              const labelAnchor = pin.direction === "east" ? "end" : "start";
              return (
                <g key={pin.id} className="device-editor-pin" transform={`translate(${initialCenter.x} ${initialCenter.y})`}>
                  <circle
                    cx={pin.x}
                    cy={pin.y}
                    r={pinHit}
                    fill="transparent"
                    data-pin-id={pin.id}
                    style={{ pointerEvents: "all" }}
                  />
                  <line
                    className="device-editor-pin-tick"
                    x1={pin.x}
                    y1={pin.y}
                    x2={pin.x + directionOffset.x * pinTick}
                    y2={pin.y + directionOffset.y * pinTick}
                  />
                  <circle
                    className="device-editor-pin-dot"
                    cx={pin.x}
                    cy={pin.y}
                    r={pinRadius}
                    style={{ pointerEvents: "none" }}
                  />
                  <text
                    className="device-editor-pin-label"
                    x={labelX}
                    y={labelY}
                    textAnchor={labelAnchor}
                    fontSize={gridLabelSize}
                    style={{ pointerEvents: "none" }}
                  >
                    {pin.name || pin.id}
                  </text>
                </g>
              );
            })}
            {marquee && <rect className="device-editor-marquee" {...marquee} />}
            {selectedBounds ? (
              <rect
                className="device-editor-selection"
                x={selectedBounds.x - 2 / pixelsPerUnit}
                y={selectedBounds.y - 2 / pixelsPerUnit}
                width={selectedBounds.width + 4 / pixelsPerUnit}
                height={selectedBounds.height + 4 / pixelsPerUnit}
              />
            ) : null}
            {handles.map((handle) => (
              <g key={handle.handle}>
                <rect
                  className="device-editor-handle"
                  x={handle.x - handleSize / 2}
                  y={handle.y - handleSize / 2}
                  width={handleSize}
                  height={handleSize}
                />
                <rect
                  className={`device-editor-handle-hit handle-${handle.handle}`}
                  data-handle={handle.handle}
                  x={handle.x - handleHit / 2}
                  y={handle.y - handleHit / 2}
                  width={handleHit}
                  height={handleHit}
                  fill="transparent"
                  style={{ pointerEvents: "all" }}
                />
              </g>
            ))}
            {tool === "pin" && pinHover && <circle className="device-editor-pin-preview"
              cx={pinHover.x + initialCenter.x} cy={pinHover.y + initialCenter.y} r={pinRadius * 1.8} />}
            {selectedPin ? (
              <circle
                className="device-editor-pin-selection"
                cx={selectedPin.x + initialCenter.x}
                cy={selectedPin.y + initialCenter.y}
                r={pinRadius * 1.8}
              />
            ) : null}
          </svg>
          <div className="device-editor-stage-hint" role="status">
            {tool === "select"
              ? selectedCount ? "Shift-click to select more · Drag to move · Pins stay fixed"
                : !snapshot.svgBody && !snapshot.shapes.length ? "Pick a tool and drag to draw"
                  : "Select a shape or pin · Drag to select multiple shapes"
              : tool === "pin"
                ? "Click to place pins · Esc to finish"
                : tool === "polyline"
                  ? "Click to add points · Enter to finish"
                  : tool === "text" ? "Click to place text" : "Drag on the artwork to draw"}
          </div>
        </div>

        <aside ref={inspectorRef} className="device-editor-inspector" onBlurCapture={() => { historyInput.current = null; }}>
          <div className="device-editor-inspector-heading">
            <h2>{heading}</h2>
            {selection && <Button type="button" variant="ghost" color="red" onClick={deleteSelection}
              disabled={Boolean(svgError)}>Delete</Button>}
          </div>
          {messages.length > 0 && <section className="device-editor-errors" role="alert">
            {messages.map(message => <div key={message}>{message}</div>)}
            {saveError && onExportFailed && <Button type="button" onClick={onExportFailed}>Export copy</Button>}
            {svgError && <Button type="button" onClick={discardInvalidField}>Reset invalid fields</Button>}
          </section>}
          {svgParts.length > 0 && !selectedShape && !selectedPin && selectedCount <= 1 &&
            <SvgArtworkEditor key={inspectorRevision} body={snapshot.svgBody} parts={svgParts} selected={selectedIndex}
              onSelect={index => {
                if (svgError) return;
                chooseTool("select");
                if (index === -2) selectAll();
                else setSelection(index < 0 ? null : { ...emptyArtwork, svg: [index] });
              }}
              onError={setSvgError}
              onChange={svgBody => commit({ ...snapshot, svgBody }, true)} />}
          {selectedShape ? (
            <section className="device-editor-object-section">
              {selectedShape.kind === "line" ? (
                <>
                  <div className="device-editor-row">
                    <NumericField
                      label="X1"
                      value={selectedShape.x1}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, x1: value })
                      }
                    />
                    <NumericField
                      label="Y1"
                      value={selectedShape.y1}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, y1: value })
                      }
                    />
                  </div>
                  <div className="device-editor-row">
                    <NumericField
                      label="X2"
                      value={selectedShape.x2}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, x2: value })
                      }
                    />
                    <NumericField
                      label="Y2"
                      value={selectedShape.y2}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, y2: value })
                      }
                    />
                  </div>
                </>
              ) : null}
              {selectedShape.kind === "rect" ? (
                <>
                  <div className="device-editor-row">
                    <NumericField
                      label="X"
                      value={selectedShape.x}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, x: value })
                      }
                    />
                    <NumericField
                      label="Y"
                      value={selectedShape.y}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, y: value })
                      }
                    />
                  </div>
                  <div className="device-editor-row">
                    <NumericField
                      label="Width"
                      value={selectedShape.width}
                      min={0.1}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          width: Math.max(0.1, value),
                        })
                      }
                    />
                    <NumericField
                      label="Height"
                      value={selectedShape.height}
                      min={0.1}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          height: Math.max(0.1, value),
                        })
                      }
                    />
                  </div>
                </>
              ) : null}
              {selectedShape.kind === "circle" ? (
                <>
                  <div className="device-editor-row">
                    <NumericField
                      label="CX"
                      value={selectedShape.cx}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cx: value })
                      }
                    />
                    <NumericField
                      label="CY"
                      value={selectedShape.cy}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cy: value })
                      }
                    />
                  </div>
                  <NumericField
                    label="Radius"
                    value={selectedShape.r}
                    min={0.1}
                    onChange={(value) =>
                      updateShape({ ...selectedShape, r: Math.max(0.1, value) })
                    }
                  />
                </>
              ) : null}
              {selectedShape.kind === "ellipse" ? (
                <>
                  <div className="device-editor-row">
                    <NumericField
                      label="CX"
                      value={selectedShape.cx}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cx: value })
                      }
                    />
                    <NumericField
                      label="CY"
                      value={selectedShape.cy}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cy: value })
                      }
                    />
                  </div>
                  <div className="device-editor-row">
                    <NumericField
                      label="RX"
                      value={selectedShape.rx}
                      min={0.1}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          rx: Math.max(0.1, value),
                        })
                      }
                    />
                    <NumericField
                      label="RY"
                      value={selectedShape.ry}
                      min={0.1}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          ry: Math.max(0.1, value),
                        })
                      }
                    />
                  </div>
                </>
              ) : null}
              {selectedShape.kind === "arc" ? (
                <>
                  <div className="device-editor-row">
                    <NumericField
                      label="CX"
                      value={selectedShape.cx}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cx: value })
                      }
                    />
                    <NumericField
                      label="CY"
                      value={selectedShape.cy}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, cy: value })
                      }
                    />
                  </div>
                  <div className="device-editor-row">
                    <NumericField
                      label="Radius"
                      value={selectedShape.r}
                      min={0.1}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          r: Math.max(0.1, value),
                        })
                      }
                    />
                    <NumericField
                      label="Start °"
                      value={selectedShape.startAngle}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, startAngle: value })
                      }
                    />
                    <NumericField
                      label="End °"
                      value={selectedShape.endAngle}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, endAngle: value })
                      }
                    />
                  </div>
                </>
              ) : null}
              {selectedShape.kind === "text" ? (
                <>
                  <label className="device-editor-field">
                    <span>Text</span>
                    <TextField.Root
                      value={selectedShape.text}
                      onChange={(event) =>
                        updateShape({ ...selectedShape, text: event.target.value })
                      }
                    />
                  </label>
                  <div className="device-editor-row">
                    <NumericField
                      label="X"
                      value={selectedShape.x}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, x: value })
                      }
                    />
                    <NumericField
                      label="Y"
                      value={selectedShape.y}
                      onChange={(value) =>
                        updateShape({ ...selectedShape, y: value })
                      }
                    />
                    <NumericField
                      label="Size"
                      value={selectedShape.fontSize ?? 10}
                      min={2}
                      onChange={(value) =>
                        updateShape({
                          ...selectedShape,
                          fontSize: Math.max(2, value),
                        })
                      }
                    />
                  </div>
                  <label className="device-editor-field">
                    <span>Anchor</span>
                    <FilterSelect label="Anchor" value={selectedShape.anchor ?? "middle"}
                      options={["start", "middle", "end"].map(value => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))}
                      onChange={value => updateShape({ ...selectedShape, anchor: value as "start" | "middle" | "end" })} />
                  </label>
                </>
              ) : null}
              {selectedShape.kind === "polyline" ? (
                <>
                  <p className="device-editor-note">
                    {selectedShape.points.length} points. Move the polyline with the
                    canvas; use the tool to draw a new one.
                  </p>
                  <label className="pin-audit-toggle">
                    <Checkbox
                      checked={selectedShape.closed === true}
                      onCheckedChange={checked =>
                        updateShape({
                          ...selectedShape,
                          closed: checked === true,
                        })
                      }
                    />
                    Closed
                  </label>
                </>
              ) : null}
              <NumericField
                label="Stroke width"
                value={selectedShape.strokeWidth ?? 1.6}
                min={0.2}
                step={0.2}
                onChange={(value) =>
                  updateShape({
                    ...selectedShape,
                    strokeWidth: Math.max(0.2, value),
                  })
                }
              />
            </section>
          ) : null}

          {selectedPin ? (
            <section className="device-editor-object-section">
              <label className="device-editor-field">
                <span>Name</span>
                <TextField.Root
                  value={selectedPin.name}
                  onChange={(event) =>
                    updatePin({ ...selectedPin, name: event.target.value })
                  }
                />
              </label>
              <label className="device-editor-field">
                <span>Role</span>
                <TextField.Root
                  value={selectedPin.role}
                  onChange={(event) =>
                    updatePin({ ...selectedPin, role: event.target.value })
                  }
                />
              </label>
              <label className="device-editor-field">
                <span>Direction</span>
                <FilterSelect label="Direction" value={selectedPin.direction}
                  options={Object.entries(DIRECTION_LABELS).map(([value, label]) => ({ value, label }))}
                  onChange={value => {
                    const side = value as SymbolSide;
                    updatePin({ ...selectedPin, direction: side, side });
                  }} />
              </label>
              <div className="device-editor-row">
                <NumericField
                  label="X"
                  value={selectedPin.x} step={10}
                  onChange={(value) => updatePin({ ...selectedPin, x: value })}
                />
                <NumericField
                  label="Y"
                  value={selectedPin.y} step={10}
                  onChange={(value) => updatePin({ ...selectedPin, y: value })}
                />
              </div>
              <p className="device-editor-note">Pin coordinates use the frame center. Grid 10.</p>
            </section>
          ) : null}
          {selectedCount > 0 && !svgError &&
            <MoveArtwork key={JSON.stringify(selected)} all={selectedCount === svgParts.length + snapshot.shapes.length}
              onMove={delta => { if (delta.x || delta.y) commit(translated(snapshot, selected, delta)); }} />}

          <details
            key={selection ? "object" : "device"}
            className="device-editor-metadata"
            open={!selection}
          >
            <summary>Device setup</summary>
            <div className="device-editor-metadata-fields">
            <label className="device-editor-field">
              <span>Title</span>
              <TextField.Root value={title} onChange={(event) => editProperties({ title: event.target.value })} />
            </label>
            <label className="device-editor-field">
              <span>Category</span>
              <TextField.Root
                value={category}
                onChange={(event) => editProperties({ category: event.target.value })}
              />
            </label>
            <label className="device-editor-field">
              <span>Keywords</span>
              <TextField.Root
                value={keywordsText}
                onChange={(event) => editProperties({ keywordsText: event.target.value })}
                placeholder="analog, divider"
              />
            </label>
            <div className="device-editor-row">
              <NumericField
                label="Frame width"
                value={frameWidth}
                min={8}
                onChange={(value) => editProperties({ frameWidth: clamp(Math.round(value), 8, 2000) })}
              />
              <NumericField
                label="Frame height"
                value={frameHeight}
                min={8}
                onChange={(value) => editProperties({ frameHeight: clamp(Math.round(value), 8, 2000) })}
              />
            </div>
            <div className="device-editor-row">
              <label className="pin-audit-toggle">
                <Checkbox
                  checked={electrical}
                  onCheckedChange={checked => editProperties({ electrical: checked === true })}
                />
                Electrical
              </label>
              <label className="pin-audit-toggle">
                <Checkbox
                  checked={palette}
                  onCheckedChange={checked => editProperties({ palette: checked === true })}
                />
                Show in palette
              </label>
            </div>
            <details className="device-editor-advanced">
              <summary>SPICE</summary>
              <div className="device-editor-row">
              <label className="device-editor-field">
                <span>SPICE prefix</span>
                <TextField.Root
                  value={spicePrefix}
                  onChange={(event) => editProperties({ spicePrefix: event.target.value })}
                />
              </label>
              <label className="device-editor-field">
                <span>Default value</span>
                <TextField.Root
                  value={spiceDefault}
                  onChange={(event) => editProperties({ spiceDefault: event.target.value })}
                />
              </label>
            </div>
            <label className="pin-audit-toggle">
              <Checkbox
                checked={spiceSupported}
                onCheckedChange={checked => editProperties({ spiceSupported: checked === true })}
              />
              SPICE supported
            </label>
            </details>
            </div>
          </details>

          {snapshot.pins.length > 0 && <section className="editor-pin-index" aria-label="Pin connections">
            <h3>Pin connections</h3>
            <div>{snapshot.pins.map(pin => <Button variant={selectedPin?.id === pin.id ? "soft" : "ghost"} key={pin.id} type="button"
              aria-pressed={selectedPin?.id === pin.id} disabled={Boolean(svgError)}
              onClick={() => { chooseTool("select"); setSelection({kind:"pin",id:pin.id}); }}>
              <strong>{pin.name || pin.key}</strong><span>{DIRECTION_LABELS[pin.direction]}</span>
            </Button>)}</div>
          </section>}
        </aside>
      </div>
      {confirmBack ? (
        <AlertDialog.Root open onOpenChange={open => { if (!open) setConfirmBack(false); }}>
          <AlertDialog.Content className="modal-card device-editor-leave-dialog">
            <span className="modal-kicker">Unsaved device changes</span>
            <AlertDialog.Title>Return to the device library?</AlertDialog.Title>
            <AlertDialog.Description>Save this device or discard changes since the last save.</AlertDialog.Description>
            <div className="modal-actions">
              <AlertDialog.Cancel><Button type="button">Keep editing</Button></AlertDialog.Cancel>
              <Button type="button" onClick={onCancel}>Discard changes</Button>
              <Button variant="solid"
                type="button"
                className="primary-button"
                onClick={() => {
                  setConfirmBack(false);
                  save(true);
                }}
              >
                <Icon name="save" /> Save and return
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Root>
      ) : null}
    </section>
  );
}
