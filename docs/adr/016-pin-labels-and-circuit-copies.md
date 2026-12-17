# ADR 016 · Imported pin labels and circuit copies

Accepted 2026-12-16

## Imported net labels

SPICE describes named terminals even when there is no drawn conductor.
Placing text at the pin coordinate used to lose that connection after a
one-grid move. New imports store a `pinAnchor` with the same `deviceId` and
`pinId` that identify a wire terminal. This optional field extends schema 4.
It applies exclusively to net labels without a wire or net attachment.

Connectivity follows the referenced terminal. Moving text changes its
display offset. Moving, rotating or mirroring the device preserves that
offset relative to the transformed pin, including in drag previews. ERC
reports unresolved anchors. Deleting a device removes its anchored labels,
and duplicating a page remaps them to the new terminals.

Existing projects load without migration. Labels with no anchor retain the
previous coordinate and wire attachment rules. The editor cannot reliably
distinguish an earlier positional SPICE label from a manually placed one.

## Copying part of a page

Duplicate Selection uses the selected devices as the boundary. It keeps
the internal wire paths and their labels, even when only the devices were
selected. It drops branches ending outside the selection or at open ends
and normalizes the remaining graph independently. A T with two retained
legs becomes a single edge. The original stays intact.

The copy gets new identifiers and references, and each explicit net name
gets an unused suffix shared across its labels. The fragment moves as one
unit to an available grid position, avoiding pin-to-wire contact with
existing circuitry. Its relative paint order, authored bends, colors,
selected shapes and text are preserved. One document change records the
copy for undo. Whole-page duplication continues to preserve names because
separate pages have independent electrical networks.

## Pasting on this or another page

`Ctrl/Cmd+C` stores a snapshot in the open document's editing session. The
snapshot survives switching pages and further edits to the source. Replacing
the document clears it. If a copied symbol definition has changed, copy
again before pasting. Text editors retain native clipboard behavior.

Selecting devices brings their internal wiring with them. An explicitly
selected wire keeps its full path. Endpoints attached to unselected devices
become open. **Select net** selects the physical net containing the chosen
wire, including junctions and labels. It excludes devices at the ends and
separate nets that happen to share its name.

`Ctrl/Cmd+V` or **Paste** on empty canvas prepares a placement preview.
References and named nets keep their names where available on the target
page. Resolve conflicts with a fresh reference or a shared net suffix. Reserve
incoming names before allocating suffixes. Preserve SPICE ground `0`.
Click to commit a valid placement in one undo step. Block unintended
pin-to-wire contacts. `Esc` cancels placement and keeps the snapshot
available for the next paste.
