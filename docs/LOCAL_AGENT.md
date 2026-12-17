# Local Agent editing

## Connect your MCP client

Open your project in the Drawic desktop app. Your local MCP client needs Node.js
20 or later on its PATH.

1. Open the **Agent** button in the upper-right corner of the title bar and select **Enable Agent**.
2. Select **Copy all for Agent**. If copying fails, select the setup text and copy it manually.
3. Merge the `drawic` entry from the configuration into your client's local stdio settings.
4. Restart or reconnect the client, keep the project open, and call `read_page` to check that the client can read the active page.

The configuration is private. It authorizes reading and editing the current drawing, including unsaved content. The adapter communicates over stdio with the client and a private operating-system socket or named pipe with Drawic. No TCP port is opened. Drawic starts with access disabled and does not persist the credential.

To end access, select **Disable Agent**. Enabling access again creates a new
credential, so repeat the setup steps to reconnect. The browser preview shows
the setup dialog, but connections require the desktop app.

## Read, preview and commit

Drawic exposes three tools. `read_page` inspects the open document, `edit_page` previews or commits one batch, and `undo_edit` reverses the latest eligible Agent edit. The `drawic://guide` MCP resource summarizes the editing rules. The examples below are tool arguments. Your MCP client supplies the tool name separately.

1. Call `read_page` with `{}` to get `activePageId`, `sessionId`, `revision` and `busy`. Inspect the objects and pin keys you plan to use.
2. Send `edit_page` with the active `pageId`, that `sessionId`, the observed revision as `expectedRevision`, a fresh `requestId`, and an ordered `operations` array. Set `dryRun` to `true` to check the candidate and inspect `changes` without changing the drawing, history or revision.
3. To commit the preview, omit `dryRun` and submit the same arguments, including the same `requestId`. The revision check runs again. Operations can refer to IDs created earlier in the batch. If any operation fails, the entire batch is rejected. A successful commit adds one undo step to the drawing's shared history.
4. Read the affected page again to verify final IDs, references, resolved wire paths and connectivity. Use `includeErc` for electrical checks. Drawic leaves the drawing unsaved until you use the ordinary project save flow.

Both preview and commit return a `changes` summary. Before committing, check these fields for side effects.

| Field | Meaning |
| --- | --- |
| `added`, `removed`, `modified` | Counts of changed objects, including pages and physical Nets. |
| `items` | Sample of changes with `pageId`, `kind`, `id`, `change` and `details`. A moved device can also change wire geometry and label positions. |
| `openEndsDelta` | Net change in the number of open wire ends. A positive number warrants checking disconnected terminals. |
| `erc.introduced`, `erc.resolved`, `erc.issues` | Counts of new and resolved electrical diagnostics, plus a sample of new issues. A successful preview can still have electrical warnings. |
| `truncated` | A sample exceeded its limit. Use `read_page` after committing for complete paths, affected objects and electrical findings. |

Drawic generates fresh IDs when it constructs the committed drawing. Treat generated IDs in a preview as provisional. Use the commit result or a subsequent read for future requests.

### Example · place two devices and connect their pins

First call `read_page` with `{"symbolId":"resistor"}` and verify that the symbol is placeable and has pin keys `1` and `2`. This example assumes a clear area of the active page. Substitute the actual session ID, page ID and revision in this `edit_page` preview.

```json
{
  "sessionId": "current-session",
  "pageId": "page_main",
  "expectedRevision": 7,
  "requestId": "divider-1",
  "dryRun": true,
  "operations": [
    {"type":"place","id":"bench-a","symbolId":"resistor","x":100,"y":100,"value":"4.7k"},
    {"type":"place","id":"bench-b","symbolId":"resistor","x":100,"y":240,"value":"1k"},
    {"type":"connect","id":"trunk","start":{"deviceId":"bench-a","pinId":"2"},"end":{"deviceId":"bench-b","pinId":"1"}},
    {"type":"add_label","id":"midpoint","wireId":"trunk","text":"MEAS","x":130,"y":170}
  ]
}
```

### Example · reuse a circuit on a new page

After committing the first batch, read again. If the new revision is 8, send this second `edit_page` request with the actual IDs. The first operation creates a page and makes it the write target for the rest of this batch. The second copies both devices with the connecting wire and label. The desktop stays on the original page.

```json
{
  "sessionId": "current-session",
  "pageId": "page_main",
  "expectedRevision": 8,
  "requestId": "copy-detail",
  "operations": [
    {"type":"add_page","id":"detail","name":"Divider detail"},
    {"type":"copy_circuit","id":"copied-pair","sourcePageId":"page_main","nodeIds":["bench-a","bench-b"],"x":300,"y":180}
  ]
}
```

Check the copy with `read_page` using `{"pageId":"detail","includeErc":true}`. Newly copied objects receive fresh IDs. The operation's `copied-pair` identifies the request entry. Use the returned object IDs for later edits. To edit the new page in another batch, first make it active in Drawic.

## Inspect a page

All `read_page` fields are optional. A read can inspect another page without switching the desktop view. The returned `pageId` identifies the inspected page. The desktop's `activePageId` is the starting page for writes. Selection is empty when inspecting an inactive page.

| Field | Use |
| --- | --- |
| `pageId` | Choose a page from `pages`. Omit to inspect the active page. |
| `offset`, `limit` | Page through result lists. Start at 0 and request 1–50 entries per list. Continue with the returned `nextOffset` until it is null. Drawic may reduce the limit for large results. |
| `symbolQuery` | Search symbol IDs, labels, categories, keywords and pin information. Check `symbolMatches[].placeable` before placement. |
| `symbolId` | Inspect one symbol's frame and local pin definitions. Use the pin's `key` as `pinId` in operations. |
| `reference` | Look up devices by exact reference, ignoring case and surrounding spaces. |
| `objectId` | Locate a device, wire, junction, label, shape or physical Net. A Net lookup also returns its member wires, junctions and attached labels. Use the specific annotation or shape ID to read longer text. |
| `includeErc` | Include page-wide electrical rule findings in `erc` and their count in `ercCount`. |

The response includes drawing objects, selection, counts and the available symbols. In `nodes`, device pins use transformed drawing coordinates and `labels` reports the placement, position and visibility of reference and value text. Wire `points` resolve to the current terminal positions. Read these points again after changing a device, segment or junction.

Use `netId` for the physical Net that owns a wire. The derived `networkId` groups electrically connected terminals and conductors, including groups joined by equal names. A network can include several physical Nets, or a pin with a label and no wire. Compare the resolved `netName` on the members. A network summary lists up to 16 Net IDs. For larger groups, page through `nets` and match `networkId`. Use persisted object IDs for edits.

## Edit operations

Each operation has a `type` and `id`. Choose a unique document-wide ID for every new object. Supply the existing object's ID for changes. IDs are case-sensitive strings of up to 120 characters. Coordinates are drawing units from −100000 to 100000. Device centers, movement deltas, paste centers and new wire geometry use a 10-unit grid. Labels, text and shapes take integer positions. A pin address has the form `{"deviceId":"bench-a","pinId":"2"}`.

### Devices and layout

| Type | Arguments and behavior |
| --- | --- |
| `place` | Supply a placeable `symbolId`, `x` and `y`. Optional fields include orientation and the device fields below. |
| `transform` | Supply at least one absolute `x`, `y`, `rotation`, `mirrored` or `mirroredVertically`. Omitted fields stay unchanged. |
| `set_device` | Change `reference`, `value`, `showReference` or `showValue`. A replacement `symbolId` must have the same pin keys. Supply `value` to override the replacement's default. References must be unique on the page. |
| `move_label` | Set `label` to `reference` or `value` and give its absolute `x` and `y`. This makes the device label visible and manually positioned. |
| `move_group` | Move the device named by `id` and any additional `nodeIds` by relative `dx` and `dy`. Internal bends, junctions and labels move with the group. |
| `align` | Supply the anchor device as `id`, additional `nodeIds`, and `mode`. Align rotated frames to the anchor's `left`, `right`, `top`, `bottom`, `center_x` or `center_y`. With at least three devices, `distribute_x` or `distribute_y` spaces centers in position order while keeping the two extremes fixed. Shifts round to the grid. |

A horizontal mirror flips local X and a vertical mirror flips local Y. Mirrors apply before rotation, which accepts 0, 90, 180 or 270 degrees. Placement defaults to zero rotation and both mirrors off. Device edits keep pin identities and locally stretch connected paths. Review the paths for obstacle clearance after a move.

### Wiring and Net names

| Type | Arguments and behavior |
| --- | --- |
| `connect` | Route a new wire automatically between pin addresses `start` and `end`. |
| `draw_wire` | Give a complete `points` array. Optional `start` and `end` pin addresses bind the ends. Omitted ends remain open. |
| `edit_wire` | Change either endpoint using a pin address or an open `{"x":100,"y":80}` position. Omitted endpoints retain their bindings. Supply new `points` for a manual path or `reroute:true` for automatic routing. Changing endpoints alone also reroutes. |
| `branch_wire` | Start at pin `start` and branch onto `wireId` at `at`, a grid point on that wire's interior or an existing junction. Optional `points` specify the full route. Read the resulting split wires and junction before another edit. |
| `move_segment` | Give a zero-based `segmentIndex` into the ordered wire points and a signed grid `offset`. Positive offsets move horizontal segments down and vertical ones right. |
| `move_junction` | Give the junction's stored `id` from `junctions` and its new `x` and `y`. Connected ends follow. |
| `set_net` | Use a physical Net ID or a member wire ID. Set `name`, set `color` to `#rrggbb`, or clear color with `null`. |
| `add_label` | Give `text`, `x`, `y` and exactly one of `wireId` or `pin`. A wire label names its Net. A pin label stays attached as the device moves. |

Drawic may reverse a wire's point order when it normalizes the graph. Before editing an end or moving a segment, call `read_page` and follow the current `start`, `end` and `points`. Segment 0 runs between the first two returned points.

Manual paths contain 2–128 coordinate pairs such as `{"x":100,"y":120}`, including both ends. Use orthogonal segments and match each bound pin exactly. An imported terminal can require an off-grid axis. Avoid self-intersections, reversals and accidental contact with other pins or labels. A crossing alone does not create a junction. Reusing a Net name can join networks, so supply `allowMerge:true` on a naming operation only when the join is intended.

For example, after checking that `trunk` passes through (100, 170) and that the new resistor's pin 2 will be at (240, 120), preview these two operations with `dryRun` on the original page.

```json
[
  {"type":"place","id":"bench-c","symbolId":"resistor","x":240,"y":100},
  {"type":"branch_wire","id":"tap","start":{"deviceId":"bench-c","pinId":"2"},"wireId":"trunk","at":{"x":100,"y":170},"points":[{"x":240,"y":120},{"x":240,"y":170},{"x":100,"y":170}]}
]
```

### Pages and copying

| Type | Arguments and behavior |
| --- | --- |
| `add_page` | Create a page with a fresh `id` and `name`. Subsequent operations in this batch write to the new page. |
| `duplicate_page` | Provide a fresh page `id`, optional `name` and optional `sourcePageId`. The source defaults to the current batch target. This copies the whole page, preserves names, rekeys objects and makes the new page the batch target. |
| `rename_page` | Set `id` to the current batch target and give the new `name`. |
| `copy_circuit` | Set the destination center with `x` and `y`. Supply `sourcePageId` to read a different page. The source defaults to the current batch target. |

To copy one device, wire, physical Net, annotation or shape, pass its ID as `id` with no lists. To copy a group, provide any combination of `nodeIds`, `wireIds`, `netIds`, `annotationIds` and `shapeIds`. With any list present, only those lists specify the selection and `id` is a receipt identifier. Include every requested device in `nodeIds`.

Selected devices bring their internal wiring. Explicit wires keep their full paths with open ends where devices were omitted. Selecting a physical Net includes its conductors, junctions and labels. The copy moves as a unit from its grid-snapped center, taking device and label positions, shape extents and wire points into account. Copies preserve available references and names, rename conflicts, and keep ground `0`. A `paste_conflict` indicates an occupied device center or unintended electrical contact. Choose a different center and preview again.

### Text, shapes and removal

| Type | Arguments and behavior |
| --- | --- |
| `add_text` | Supply `text`, `x` and `y`. Optional style fields are `size` (6–128), `color`, `bold`, `italic`, `rotation` and `align` (`start`, `middle`, `end`). |
| `edit_annotation` | Change text, position or style on existing text or a Net label. Editing a Net label can change connectivity. |
| `add_shape` | Give `kind` (`rectangle`, `ellipse` or `note`), `x`, `y`, `width` and `height`. Dimensions range from 2 to 10000. |
| `edit_shape` | Change position, dimensions, `rotation`, `text`, `fill`, `stroke`, `strokeWidth` (0.5–24), `dash` (solid, dashed or dotted), `textColor`, `textSize` (4–200), `textAlign`, `textBold`, `opacity` or `fillOpacity` (0–1). These style fields also work at creation. Colors use `#rrggbb` and fill can be `transparent`. |
| `delete` | Set `kind` to `node` (default), `wire`, `net`, `annotation` or `shape`. Use the matching stored ID. Deleting a Net removes its conductors. Deleting a device can leave open wire ends. Preview and review ERC. |

**Check the whole Net before deleting it.** After a name change with `allowMerge:true`, Drawic can combine same-name Nets into one stored Net even when their wires are far apart on the page. Deleting that Net removes every member wire, junction and attached label. Read the current `netId` again, inspect it with `read_page` using `objectId`, and preview the deletion with `dryRun:true`. To remove just one wire, use `delete` with `kind:"wire"` and the specific wire ID. Labels attached to that wire also disappear.

## Undo and recovery

Use `undo_edit` only for the latest committed Agent batch, while the same page is active and the revision is unchanged. The following example assumes that the copy was the last commit, at revision 9. Use a fresh request ID for the undo and the original commit's request ID for `targetRequestId`.

```json
{
  "sessionId": "current-session",
  "pageId": "page_main",
  "expectedRevision": 9,
  "requestId": "undo-copy",
  "targetRequestId": "copy-detail"
}
```

Manual edits, undo and redo advance the revision. A newer change or a change of device library blocks Agent undo of the earlier batch. The desktop's normal history remains available.

- After a timeout or disconnect with an uncertain outcome, retry the identical committed request. A replay returns the original `committedRevision` and current `revision`. It does not restore objects after undo.
- A changed request with a previously committed ID returns `request_id_reused`. Use a fresh ID for the next edit. Operation failures identify the failing operation by its one-based position and type.
- After `revision_conflict` or `stale_session`, read again, reassess the changes and use a fresh request ID. Opening, recovering or creating a project replaces the session.
- If the workspace is busy, finish the gesture or draft in Drawic. A batch must start on the active page. A source page can be read without activating it.

## Limits

The adapter accepts requests up to 32 KiB, including the authentication envelope, and batches of 1–32 operations. Transport requests expire after 10 seconds. Each session retains the most recent 128 successful request receipts. Drawing history holds at most 150 past steps with an approximate 64 MiB undo budget.

Group movement and alignment accept up to 127 additional device IDs. New objects cannot grow a page beyond 2000 devices, wires, annotations and shapes combined. Circuit copying and page duplication also check the source page against that limit.

Project file operations, page deletion, library editing and changing the active view remain desktop actions. The adapter does not send change notifications. Read again whenever the current state matters.

For the real-client desktop acceptance test, run `npm run build` followed by `npm run test:agent:desktop`.
