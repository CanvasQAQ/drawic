# Provenance

## Drawic original source

- Origin: new implementation initialized in an empty local Git worktree on
  2026-10-23.
- Repository: `https://github.com/CanvasQAQ/drawic`
- License: MIT for original Drawic source.
- Upstream schematic-editor code: none.

## Brand assets

- Origin: original Drawic brand concept `drawic-icon.svg`, a MOSFET symbol on a
  warm paper tile, supplied by CanvasQAQ, repository owner.
- Transformation: adapted into the production icon in `build/icon.svg` with
  standard icon-grid clear space, optical centering, regularized stroke
  geometry, and compact 16 px and 32 px variants. The in-app title bar uses
  the master `build/icon.svg` directly.
- Derived files: `build/icon.png`, `build/icon.ico`, `build/icon.icns`,
  `build/icons/`, and the runtime favicon/window icons under
  `src/renderer/public/`. All are generated from the repository-local SVGs.
- Third-party material: no icon set, icon font, wordmark font, or templates are
  bundled. Rasterization uses local development tools only and those tools are
  not packaged with Drawic.
- Details and regeneration commands: [docs/BRAND_ASSETS.md](docs/BRAND_ASSETS.md).

## Device symbols

### Owner-supplied artwork

- Supplied collection: `analog-canvas-device-svg-20261024/device-svg-export`
- Supplied archive: `analog-canvas-device-svg-20261024.zip`, SHA-256
  `2a53f925a324fe98c915cae12a7ebcd2b7a9a1f068eafa0bc39af4614c78a846`
- Supplier and rights basis: CanvasQAQ, repository owner, via the Drawic product
  brief dated 2026-10-23. The owner explicitly authorized use of this static
  artwork for Drawic.
- Imported material: 109 primary symbol SVGs and 17 alternate/base appearances,
  plus the matching labels, categories, view boxes, variant mappings, and pin
  direction metadata. All 126 supplied SVG files are retained as build inputs.
- Excluded material: package fonts, exporter scripts, source catalogs, and any
  implementation files.
- Import transform: `scripts/import-device-assets.mjs` creates an original,
  minimal runtime manifest and a per-file integrity lock.
- Integrity ledger: `src/renderer/assets/device-symbols/asset-lock.json`.
- Per-file hashes: see the ledger. The ledger hashes every copied SVG and removes
  source paths and generator details from the runtime manifest.

The supplied package reports source commit
`a239991de3d765ad68729a2fc59b87483c7d401c` in its manifest. That value is retained
here solely to identify the approved static-art revision; the repository was not
downloaded or inspected.

### Drawic original artwork

The AC voltage source (`ac-voltage-source`) was drawn directly in SVG for
Drawic. Its two terminals, circular body and sinusoidal path are stored in
`src/renderer/assets/device-originals/ac-voltage-source.svg`. The SHA-256 is
`2251bb4d576be908b02db6ae66c5bd68aadc99de313cf201df0ff1d82e0ed999`.

The separate `Drawic Originals` collection records the source hash, pin
roles, frame and search terms in `src/renderer/assets/device-originals/manifest.json`.
The manifest's SHA-256 is
`e08057fc510c96cbb2f4001e0949013a08c9aa962e3b4d35fbea6bb124048419`.

### Drawic grid-corrected appearances

The 28 SVGs under `src/renderer/assets/device-grid/` are Drawic derivatives of the
locked SVGs listed by source path in `review.json`. The original inputs and
their checksum ledger are preserved. Each derived viewBox encloses the
original art and centers placement on the 10-unit connection grid. The six
four-input gates use straight west leads at y = -10, 0, 10, 20. Their body
profiles are stretched vertically to meet the leads. The east output and any
inversion bubble are centered at y = 5. Pin IDs and audited escape directions
are preserved. The generated record hashes the actual derivative SVG input.
The previous pin offsets and directions in the review ledger are used for
compatibility tests against pin-bound wires stored by earlier versions.

### Generated runtime library

`scripts/build-device-library.mjs` combines both collections and the reviewed
grid corrections in `src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json`.
Each device record retains its source filename, collection and source-file
SHA-256. The transform sanitizes active content and external references,
normalizes fixed black paint to the renderer theme color, applies terminal
visibility per variant and derives pin coordinates and label anchors.

The library contains 110 primary records (109 supplied and one original)
and 11 distinct alternate appearances, for 121 records in 420,401 bytes.
Its file SHA-256 is
`6279b145ab5e87ae883ccef869c30350b48060f1afd2fd14ee059e6b56b76283`.

## Runtime dependencies

Exact versions are pinned by `package-lock.json`. External dependencies are
obtained from the public npm registry at build time and are not contacted by the
packaged application at runtime. License notices are summarized in
`THIRD_PARTY_NOTICES.md`.

## Generated files

Exported `.drawic.json`, SVG, PNG, PDF, and SPICE files are generated entirely
from local document data and the single-file bundled device library. Drawic does not add
remote images, fonts, scripts, or service links to exported documents.
