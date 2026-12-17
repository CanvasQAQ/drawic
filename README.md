<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="Drawic app icon" />
</p>

# Drawic

Drawic is a local-first, cross-platform schematic editor for analog and
mixed-signal work. It runs as a desktop Electron application, keeps project data
on the local machine, and performs no runtime network requests.

**New to Drawic?** [Draw your first schematic](docs/first-schematic.md) to
connect two resistors, save the editable project, and export an SVG.
See the [documentation overview](docs/README.md) for guides and references.

This repository is an original implementation. See [CLEAN_ROOM.md](CLEAN_ROOM.md)
for the development boundary and [PROVENANCE.md](PROVENANCE.md) for asset and
dependency lineage. Brand and icon asset rules are documented in
[docs/BRAND_ASSETS.md](docs/BRAND_ASSETS.md).

Local implementation agents must begin with [AGENTS.md](AGENTS.md) and
[docs/AGENT_WORKFLOW.md](docs/AGENT_WORKFLOW.md).

## Preview status

[Download Drawic 0.4.0 Preview](https://github.com/CanvasQAQ/drawic/releases/tag/v0.4.0-preview)
or read the [release notes](docs/release-notes-v0.4.0-preview.md).

- **Windows x64** · Download the [setup wizard](https://github.com/CanvasQAQ/drawic/releases/download/v0.4.0-preview/Drawic-0.4.0-Unsigned-Preview-windows-x64-setup.exe).
  Close any running copy of Drawic, run the installer, then open Drawic from
  the Start menu. The wizard defaults to the current user and lets you choose
  the installation folder.
- **macOS** · Choose a DMG or ZIP for Apple silicon (arm64) or Intel (x64).
- **Linux x64** · Choose the AppImage or DEB.

All packages are unsigned. Verify your download against `SHA256SUMS.txt`.
Windows SmartScreen or macOS Gatekeeper may display a warning.

Use tags such as `v0.4.0-preview` for Preview releases. A plain semantic version
tag such as `v1.0.0` is treated as a formal release.

## Implemented capabilities

- Searchable device library with 110 primary symbols, 11 alternate appearances,
  category and source filters, recent and common devices, and continuous
  placement. Built-in records share one `.drawiclib.json` file with sanitized
  themeable artwork, exact pin positions, label anchors, search terms,
  and SPICE metadata. Search for `VAC` or `交流源` to place an AC voltage
  source with a sine-wave symbol, top `+` and bottom `-` pins. The default
  `AC 1` specifies small-signal excitation. Use `SIN(0 1 1k)` for a time-domain sine.
- A device library manager with **Browse** and **Custom** tabs. Draw a new
  symbol or clone an existing one, edit its artwork and pins, then save and
  place it. Share selected devices or the whole library as `.drawiclib.json`.
  Saved projects embed the custom devices they use so a recipient can open
  the drawing without installing your library.
- Built-in pin directions can be reviewed in the manager’s Browse → Maintenance tools, with the
  same JSON correction export as before.
- Selection, Shift multi-selection, marquee selection, grid movement, deletion,
  rotation, and mirroring. Copy devices, wires, complete nets and drawings
  between pages of the same project with a placement preview.
- A compact, hidden-by-default session console for editor activity and errors.
- Wheel zoom centered on the pointer, `F` fit-to-content, Ctrl+0 reset,
  Space-drag panning, and visible placement previews. `R` rotates a placement
  or duplicate preview before it is committed.
- Point-to-point wiring by clicking one device port and then another, with exact
  port snapping and typed electrical endpoint references.
- Shared wire endpoint resolution and movement planning, with rigid internal
  paths, locally stretched boundary wires, live previews, one undo entry per
  gesture, and fixed electrical endpoints.
- The current schema v4 retains the explicit Net graph introduced in v3: each
  net owns stable wire edges and junctions, and each wire spans exactly two
  electrical endpoints.
- Obstacle-aware orthogonal routing when creating new wires, plus handles on
  every wire segment. Automatic routes keep a two-grid-step pin escape and
  preserve endpoint devices as obstacles.
- Distinct crossing and explicit-junction semantics, with connected-network
  highlighting and arc hops over electrically separate crossings.
- Net-owned canonical names such as `N001`, plus visible Net Labels. Renaming a
  net updates all of its labels without duplicating names on wires.
- Per-Net wire colors edited from the wire inspector and applied consistently to
  every wire and Junction in the Net, including SVG export.
- Junctions have stable IDs, are selectable and deletable, and are the only
  persisted branch vertices. Degree-two joins are normalized into one wire.
- Wire snapping uses a 10-unit grid. Starting a new wire along an
  existing wire merges the shared conductor without a redundant junction or
  hop.
- Overlapping wires are normalized to their real split points: branch
  divergence gets one junction, while collinear continuation becomes one
  continuous wire object.
- Independently movable and hideable component labels, plus in-place editing and
  dragging for multiline free text, named net labels, rectangles, and ellipses.
  Text supports color, alignment, bold/italic, font size, and 90-degree rotation.
- Component placement assigns Reference Names from electrical prefixes, places
  rich typographic Name labels using device ink bounds, hides Value by default,
  and supports manual styling, sans/serif typography, and Agent collision
  avoidance.
- Independent drawing pages with creation, rename, duplicate, delete, reorder,
  and tab switching. Page switching is view state and does not mark a document
  dirty.
- Rectangle and ellipse drawing tools return to Select after one placement;
  Note returns to Select after its text editor is committed. Both support move,
  eight-handle resize, Shift
  aspect-ratio and Alt center constraints, layer ordering, multiline labels, and
  fill, stroke, line-width, dash, opacity, and label-style controls. Resize
  handles keep a constant on-screen size at every zoom level.
- A Note tool for quick block callouts: drag a frame (or click for a default
  size) to get a simple rounded translucent note with a bold heading line and
  auto-wrapping body copy. Drag the note text to place it anywhere inside the
  frame, drag the border or top edge to move the note, and resize with the
  eight handles. Notes sit above components but their body clicks pass through,
  so they do not block device interaction; long copy grows the note height
  automatically.
- New/open/save/save-as, recent projects, dirty-state tracking, and debounced
  unsaved-work recovery.
- Save/discard/cancel protection when replacing a dirty document or closing an
  application window.
- Basic SPICE import and deterministic SPICE export. New imports bind net
  labels directly to pins so moving, rotating, and mirroring devices preserves
  the named connections. Export comments identify omitted device classes.
- Self-contained SVG and PNG export, plus a deterministic local PDF built from
  the rasterized diagram.
- Live electrical rules checks (ERC) for empty or duplicate references,
  dangling pins, missing label anchors, invalid wire geometry, missing
  symbols, and conflicting labels.
- A frameless Windows/Linux shell with custom window controls, native macOS
  traffic lights, and a light/dark toggle that remembers the choice locally.
- An optional [local MCP adapter](docs/LOCAL_AGENT.md) to inspect pages and
  electrical networks, run ERC, edit devices and routing, arrange groups, and
  copy circuits between pages. Preview a batch before committing it as one
  undo step. The Agent can undo its latest edit while the revision is current.

## Development

Requirements: Node.js 22+, npm 10+, and the platform prerequisites for Electron.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
```

On Linux, when running the Electron GUI as root, restore the Chromium sandbox
helper after `npm ci`, `npm install`, or deleting and rebuilding `node_modules`:

```bash
chown root:root node_modules/electron/dist/chrome-sandbox
chmod 4755 node_modules/electron/dist/chrome-sandbox
```

`npm run build` does not require this step and uses the default permissions for
`dist/`.

The production application loads a local Vite build. Drawic never starts an HTTP
development server in normal application execution.

For layout and interaction checks in Codex's side panel browser, run
`npm run preview:browser` and open the fixed address in
[docs/BROWSER_PREVIEW.md](docs/BROWSER_PREVIEW.md). This entry uses sample data
and cannot verify real file operations or Electron IPC. The preview guide also
describes its full scope and shutdown instructions.

```bash
npm run verify:offline
npm run verify:clean-room
npm run dist:dir
npm run smoke:packaged
```

Linux directory-package smoke uses `xvfb-run`. Tagged releases are built on
native Windows, macOS, and Linux runners and publish all three platform package
sets. The workflow verifies downloaded checksums, keeps the newest Preview and
newest formal release, then removes superseded Release entries and tags.

## Project files and local data

Projects use the `.drawic.json` extension. Schema version 4 is current: version
3 documents are accepted and normalized to version 4, while an unknown future
version is rejected rather than guessed at. The retired Cell-oriented preview
format is explicitly rejected and is not migrated. IDs are stable UUIDs. Project
saves write a temporary sibling file, flush it, and atomically rename it over
the destination.

Electron stores mutable desktop data under its platform-specific `userData`
directory:

- `settings.json`: the ten most recent project paths.
- `device-libraries/user.drawiclib.json`: the saved custom device library.
- `recovery/*.drawic.json`: atomic unsaved-work checkpoints.
- `recovery/latest.json`: the newest checkpoint pointer.

The exact base directory is shown by Electron's platform convention, normally:

- Windows: `%APPDATA%\Drawic`
- macOS: `~/Library/Application Support/Drawic`
- Linux: `$XDG_CONFIG_HOME/Drawic` or `~/.config/Drawic`

Saved projects remain wherever the user selects them. Drawic has no cloud
service, sync, account, telemetry, or update-check request.

## Interaction notes

**Devices** opens on the left. The **Properties** inspector and **Log** start
closed. The bottom bar holds page tabs, ERC, Log, zoom, fit and grid controls.
Use the title bar for file commands, drawing tools, export and theme switching.

### Find and place a device

Press `/` to focus **Search devices**. Use ↑, ↓ and `Enter` to choose
a result, or click its symbol. Click the canvas repeatedly to place copies.
Press `R` to rotate the preview and choose **Done** or press `Esc` to finish.
Clear the search to see recently placed devices and common symbols.

### Create or adapt a device

Open **Manage devices** at the bottom of the palette.

1. Choose **Custom → New device** to draw a symbol, or find a symbol in
   **Browse** and choose **Clone**. The original stays intact. For a device
   you already own, choose **Edit** in **Custom**.
2. Select artwork or pins to edit them. A cloned SVG keeps its original
   paths and can also contain new shapes. Each pin needs a unique connection
   key. Renaming a pin's display text preserves its connections.
3. Choose **Save device** to write just this record to the local library.
   Use **Place** to return to the drawing with the saved symbol.

In **Custom**, **Save library to disk** writes all pending changes, including
imports, duplicates and deletions. Check the records you want to export or
leave them unchecked to export the whole library.

Saved projects keep a snapshot of the symbols they use. Choose **Refresh
project devices** in **Custom** to review the affected pages and apply
library edits, including pending changes, to the open project. A single undo
reverts the refresh. If a wire or net label still uses a removed pin, Drawic leaves the project
unchanged and identifies the attachment. Restore the pin key or change that
connection before retrying.

### Connect and inspect

Press `W` and click the first pin. Move the pointer to preview the route.
A square identifies a pin, a filled dot marks a wire connection and a hollow
circle indicates an open end. Click to finish. Use **Junction** to join
crossing wires. An ordinary crossing stays separate.

Press `V` for **Select**. With the inspector closed, selecting a device shows
its **Value** near the bottom of the canvas. Selecting a wire shows the
**Net** name and connected pins. Edit a field and press `Enter` to apply it.
Open **More properties** for rotation, horizontal **Mirror**, **Flip V**, wire
color and other settings appropriate to the selection.

- Drag a wire's segment handle to reshape the route while its pins stay bound.
  Dropping a device pin on a wire joins that network.
- Double-click labels, text or shape captions to edit them in place. Select
  characters in a reference, text object or shape caption to apply bold,
  italic, subscript or superscript. New devices show the reference and hide
  the value by default.
- Use **Net Label** to name a wire. Matching net names on the same page
  connect electrically.
- Click **ERC** in the bottom bar to inspect active-page issues. Choose a
  dangling-pin warning to reveal that pin and click **Wire** to start there.

### Reuse a circuit

1. Drag a selection box or Shift-click objects. Selecting devices includes
   their internal wiring and attached labels. Select a wire explicitly to
   keep its entire path, or right-click it and choose **Select net** to
   include its branches. Ends attached to unselected devices become open.
2. Press `Ctrl/Cmd+C`. Stay on this page or switch to another page in the
   same project. Press `Ctrl/Cmd+V` or right-click empty space and choose
   **Paste**.
3. Move the preview and click to place it. If a pin would accidentally
   connect to an existing wire, move to a clear spot. Press `Esc` to cancel.
   Paste again for another copy. One undo removes one placement.

Pasting preserves available references and net names. On a conflict Drawic
assigns a fresh reference or a suffix such as `OUT_2`. SPICE ground `0`
keeps its name.

For a quick copy beside the original, select multiple devices and press
`C` or choose **Duplicate**. This keeps the wiring between selected devices
and trims branches leading out of the selection.

To place a single device copy at a specific point, press `C`, click the
source, then click the destination. You can also Ctrl-drag or Cmd-drag a
device to copy it or the selection it belongs to.

### Shortcuts and files

| Action | Control |
| --- | --- |
| Select, wire, add a note | `V`, `W`, `N` |
| Pan or zoom | Space-drag or scroll at the pointer |
| Fit the drawing or frame a region | `F` or drag with the right mouse button |
| Toggle grid or reset zoom | `G` or `Ctrl/Cmd+0` |
| Constrain device movement to one axis | Shift-drag |
| Copy selection or preview a paste | `Ctrl/Cmd+C` or `Ctrl/Cmd+V` |
| Duplicate | `C` |
| Undo | `U` or `Ctrl/Cmd+Z` |
| Redo | `Ctrl/Cmd+Shift+Z` |
| Delete selection | Backspace or Delete |
| Save or save as | `Ctrl/Cmd+S` or `Ctrl/Cmd+Shift+S` |

Use **File → Import SPICE…** to add the netlist as a new page.
**Export** previews the active page and saves SVG, PNG, PDF or SPICE.
Keep the `.drawic.json` project for further edits.

## Security and offline behavior

- Renderer: Chromium sandbox, context isolation, no Node integration, CSP with
  `connect-src 'none'`.
- Preload: a fixed, typed API only.
- Main: native dialogs, atomic local filesystem operations, recovery, and export.
- All HTTP(S), WebSocket, and secure-WebSocket requests are cancelled at the
  Electron session boundary.
- New windows, navigation, and permission requests are denied.

## Known limitations

- PDF uses a raster image with no searchable text.
- Drawic exports text netlists. Spectre/SCS and electrical simulation remain
  outside the current feature set.
- Earlier SPICE imports saved as coordinate-only labels retain their original
  behavior. Reimport the source netlist on a new page for pin-bound labels.
- Devices outside the basic SPICE mapping are visually editable but explicitly
  omitted on SPICE export.
- Page artwork is independent; electrical connectivity is never inferred
  between pages.
- All 0.4.0 preview packages are unsigned.
- Windows SmartScreen and macOS Gatekeeper warnings remain until trusted signing
  identities and notarization are configured.

## License

Original Drawic source is MIT licensed. Bundled static device artwork has a
separate owner-authorized distribution basis documented in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Third-party software licenses
remain with their respective projects.
