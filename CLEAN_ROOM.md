# Clean-room record

Drawic is an original implementation begun on 2026-10-23 from an empty workspace
and a newly initialized Git repository.

## Participants

- CanvasQAQ: product owner, repository owner, and supplier of the approved
  device-art package.
- Drawic primary implementation agent: independent architecture, implementation,
  tests, documentation, packaging, and release automation.

## Allowed inputs

- The Drawic product brief supplied by CanvasQAQ.
- The original Drawic brand concept supplied by CanvasQAQ and documented in
  [docs/BRAND_ASSETS.md](docs/BRAND_ASSETS.md).
- Public language, runtime, format, and operating-system documentation.
- Public standards such as SPICE syntax and the SVG, PNG, and PDF formats.
- `analog-canvas-device-svg-20261024/device-svg-export`, limited to its
  `manifest.json`, SVG artwork, optional fonts, and checksum records.

For the supplied device package, only static SVG artwork and the manifest's
device labels, categories, view boxes, and pin direction metadata were read.
The package's fonts were not copied or used. Source-path fields embedded in the
package manifest were ignored during import. The exporter was not inspected or
executed.

Drawic also includes original device artwork. The AC voltage source was
drawn in this repository using SVG lines, a circle and a sinusoidal path.
Its manifest and SVG live in `src/renderer/assets/device-originals/`. The
owner-supplied artwork ledger retains its original 126 entries.

## Excluded inputs

No participant cloned, forked, downloaded, browsed, or consulted source code,
Git history, tests, styles, plugins, internal files, or screenshots from
`cascode-ai/analog-canvas`, `LXY-freshman/schematic-draft`, or another
schematic editor. No files from the pre-existing experimental Drawic workspace
were read.

The device package's provenance metadata names a source repository. That name is
recorded only as provenance for the approved static art; it is not a source-code
input. Drawic's document schema, component graph, history model, IPC surface,
errors, visual design, and module structure were designed independently.

## Integrity controls

- `PROVENANCE.md` and `src/renderer/assets/device-symbols/asset-lock.json` record
  the source, license basis, and per-file SHA-256 values for imported art.
- `src/renderer/assets/device-originals/manifest.json` records each original
  device's pin metadata, source filename and SVG SHA-256.
- `src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json` is a
  generated, self-contained runtime library. Its records combine the supplied
  symbols, reviewed grid corrections and Drawic's original symbols. Each
  record identifies its artwork source.
- `scripts/verify-clean-room.mjs` scans source for excluded identifiers and
  unexpected external asset references. It checks the two artwork collections
  independently and verifies the generated library against `PROVENANCE.md`.
- `scripts/verify-offline.mjs` scans production source for network clients and
  rejects undeclared runtime endpoints.
- Source changes are reviewed before release for unexplained copied text,
  distinctive upstream names, and incompatible licensing.

This record is a declaration of process. It does not grant any license to the
approved device artwork beyond the owner's authorization recorded in
`THIRD_PARTY_NOTICES.md`.
