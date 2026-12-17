# Component Name labels

Status: normative, schema version 4, 2026-10-25

This contract describes the visible Name label attached to a placed component.
It is independent of external editor implementation details.

## Electrical and visual facts

The component `reference` field is the electrical Name used by connectivity,
ERC, SPICE, and program APIs. A visual Name derives its characters from that
field and is always bound to the component. Styling changes only update stored
label presentation; changing the Reference itself updates the electrical name
and the derived label together.

Default placement shows the Name and hides the Value. Hiding and showing a
label never creates a second label object.

## Default placement

For visible artwork and pins, let the unpadded world-space ink rectangle be
`left`, `right`, `top`, `bottom`, with center `(centerX, centerY)`. Let `F` be
the effective Name font size, `H = 0.72 * F`, and
`D = 0.76 * 0.44 * F`:

| Side | Baseline x | Baseline y | Anchor |
| --- | --- | --- | --- |
| right | `round(right + 4)` | `round(centerY + H / 2)` | start |
| left | `round(left - 4)` | `round(centerY + H / 2)` | end |
| bottom | `round(centerX)` | `round(bottom + 4 + H)` | middle |
| top | `round(centerX)` | `round(top - 4 - D)` | middle |

Coordinates use the world canvas with y increasing downward. Placement is not
snapped to the wire grid. When both labels are visible, their baseline
spacing accommodates the Name subscript drop, the Value cap height and
a gap of 0.2 times the larger size. Changing the component label scale
recalculates automatic positions on every page and preserves manual positions.

## Render and persistence

Text remains horizontal under all rotations and mirrors. Default labels reflow
from transformed ink bounds; manually positioned labels retain their world
coordinates. Pure translation moves every label by the component displacement.
The computed position, alignment, visibility, and style are persisted.

GUI placement retains the default preview position. Agent placement may choose
another side or slide along it when the Name/Value group intersects component
ink, wires, junctions, other labels, text, or drawing shapes, or is enclosed by
wires.

## Standard Reference appearance

- Newly placed components use a bold italic base for every letter in a
  numbered ASCII prefix and a bold upright subscript for the digits.
  In `VDD12`, the base is `VDD` and the subscript is `12`. The placement
  preview shows the same Name that the component will receive.
- `M_TAIL`: `M` base plus `TAIL` subscript; the underscore is not displayed.
- `XU0`, `OA1`: all prefix letters form the base and trailing digits are the
  subscript.
- A leading Greek character is the base and the remainder is the subscript.
- Unmatched forms remain ordinary text.

Earlier drawings retain their original formatting. For example, an old
`GND1` with no stored rich text remains plain. New Names store rich text
when needed to keep the entire prefix together. Renumbering updates those
runs as well as the electrical Reference.

The default Name font size is `15.116`. Document typography scale and the
individual label scale both multiply it. Rich subscripts use scale `0.76`,
horizontal gap `0.046 em`, and baseline drop `0.44 em`.
