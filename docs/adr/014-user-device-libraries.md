# ADR 014: User device libraries and project embedding

Status: accepted, 2026-11-01

Related: [ADR 001](001-layered-security.md),
[ADR 005](005-pages-and-single-file-device-library.md), and
[DEVICE_LIBRARY_PLAN.md](../DEVICE_LIBRARY_PLAN.md).

## Context

Drawic ships one generated, immutable device library. Components reference
devices by stable `symbolId`, and wires bind to `deviceId + pinId`. A user cannot
add devices, and a project that references a device outside the built-in library
cannot be opened elsewhere. The pin audit screen is a developer review tool and
does not persist device edits.

The product needs local authoring of custom devices, sharing of device
libraries, and portability of projects that use them.

## Decision

1. Device libraries have three layers:
   - **built-in**: generated and immutable, shipped with the application;
   - **user**: one `user.drawiclib.json` file under
     `app.getPath("userData")/device-libraries/`;
   - **embedded**: an optional per-project snapshot.
   Resolution order for a `symbolId` is built-in, embedded, user, then missing.
   A built-in ID can never be overridden.
2. The user library uses the existing `drawic-device-library` format and
   contains only custom devices. Imports and saves are validated with the core
   parser, and untrusted artwork is sanitized before use. Pin IDs and terminal
   keys must each be unique within a device. Project loading still accepts
   legacy embedded records without rewriting ambiguous keys. Imports skip
   identical records under every conflict policy and reserve all incoming IDs
   before naming copies.
3. The main process owns the user library file. The renderer uses four narrow
   bridge operations: load, save, import, and export. Main validates the sender,
   payload, and size, and writes atomically. A failed load or a file change
   outside the session blocks subsequent writes. **Save device** persists
   only the edited record against the saved library. **Save library to disk**
   persists the full draft, including pending imports and deletions.
4. Projects use document schema version 4 and may carry an optional
   `embeddedLibrary`. Placing a custom device snapshots it in the same undo step,
   protecting unsaved drawings from library edits. Saving embeds only referenced non-built-in
   devices. A normal save keeps the existing embedded record for each device
   and uses the user library for devices without a snapshot.
   Version 3 documents are accepted and normalized to 4;
   future versions are rejected.
5. The embedded snapshot wins over the local user library for the same ID, so a
   shared project renders the same way for its recipient. Refreshing a project
   snapshot from the user library requires **Refresh project devices**.
   Check all pages before changing any snapshot. A missing pin referenced by
   a wire or a standalone net label blocks the entire refresh. When pins move,
   preserve the offsets of attached labels, reflow default device labels and
   leave manual positions untouched.
6. Editable device artwork extends the library format to schema version 2 with
   optional `artwork.shapes` made of constrained primitives. The rendered SVG
   body is regenerated from those primitives. Built-in records have no editable
   source and remain immutable. Cloning preserves the SVG geometry in a new
   user record. That copy exposes allowlisted SVG element attributes in the
   editor. SVG and primitive edits share undo history and save together without
   converting or approximating the original paths.
   When new primitives are drawn over a copied SVG, `artwork.baseBody` retains
   the original fragment and `artwork.shapes` retains the editable primitives.
   The rendered body is reconstructed from both on load. New primitive geometry
   snaps to the 1-unit grid. New or edited pin coordinates snap to the 10-unit
   grid. An unchanged axis retains its exact imported position.
7. Clones get independent IDs and retain their original family in the optional
   `templateId` field across further copies. Default label placement and
   SPICE export use that family even when the clone has left the original
   palette variant group. Export checks the actual terminal keys, including
   `P1` and `P2` on variable passive components. If the template no longer
   matches, report the component as unsupported and omit its netlist line.
8. Device creation is limited to the primitive set documented in the plan. The
   editor is not a general-purpose vector editor.

## Consequences

- Custom devices are local-first and portable through library export or project
  embedding.
- A project opened without the author's library still renders and connects when
  it was saved with an embedded snapshot.
- Editing a device in the user library does not retroactively change saved
  projects.
- The device library format and the project format now have explicit version
  compatibility rules that must be tested.
- draw.io public format and behavior documentation informed the interoperability
  design. No source, tests, styles, or internal structures were inspected.
