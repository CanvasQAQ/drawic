# ADR 004: Drawic visual language

Status: accepted, 2026-10-23

## Decision

Drawic uses a deep blue-black shell, warm amber action states, teal electrical
net highlights, and a warm paper drawing surface. Tool glyphs are original SVG
paths or text labels. Selection uses both a border pattern and fill; diagnostics
use text severity labels; network emphasis uses pins and stroke in addition to
color. Minimum window size is 900 × 640, with collapsible side panels.

## Consequences

The UI does not depend on external fonts, icon packages, remote CSS, or copied
screens. The symbol grid displays only approved manifest metadata and bundled
static artwork.

## Current shell and theme rules

The application shell uses a slate surface, violet selection and primary actions,
cyan informational accents, and separate success, warning and destructive roles.
All workspaces use the paired light and dark tokens in `appearance.css`.
Paper, device ink, electrical highlighting and document-authored colors are
independent of the shell. The title bar uses one light/dark toggle; a saved system preference remains
supported without a separate selector. The preference is local to the application
and theme changes do not enter history. Toolbar groups use whitespace and short,
muted separators. Library filters use themed, keyboard-accessible popovers.
The device browser shows all matching artwork and pin directions in a responsive grid, and the local Agent entry lives in the upper-right title bar.
At small desktop widths, narrower side columns reserve space for the canvas
and keep its zoom and grid controls reachable while the inspector is open.

## 0.4 workspace · 2026-12-16

The shared title bar contains file commands, drawing tools and window actions.
The name truncates independently of the unsaved indicator. At compact widths
tool captions collapse while accessible names and keyboard commands stay
available. The left panel lists recently placed devices for this session,
common symbols and the remaining palette. Category and source filters expand
on demand. Active filters remain visible.

The paper uses a light dot grid. Selection reveals quick edits without changing
the drawing scale. The full inspector opens on request. Page tabs, electrical
checks, the log and view controls share one footer. A diagnostic identifies an
individual terminal and offers to start a wire from it. Pins, conductors and
open wire ends have distinct visual markers.

Export shows the SVG generated for the active page. Raster and PDF conversion
use that same SVG. Import, library management and electrical checks have their
own entries in the main workspace.
