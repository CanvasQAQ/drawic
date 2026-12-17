# Draw your first schematic

Connect two resistors on a blank page, save the drawing as an editable Drawic
project, and export an SVG you can open in a browser.

This guide uses the [0.4.0 desktop preview](https://github.com/CanvasQAQ/drawic/releases/tag/v0.4.0-preview).
On Windows x64, run the file ending in `-setup.exe` and open Drawic from
the Start menu. You can also [build from source](../README.md#development).
The browser preview supports drawing gestures but cannot save or export files.

## Place two resistors

1. Start with a blank page. If a project is already open, choose **File → New**
   in the toolbar and save your work if prompted.
2. Press `/` to focus **Search devices**, type `resistor`, then press `Enter`
   to choose **Resistor**. You can also click it under **Common**.
3. Click near the middle of the page to place the first resistor. Click again
   directly below it, leaving space between the two symbols. Click **Done**
   or press `Esc` to finish placing devices.

On a fresh page, the upper resistor is labeled **R1** and the lower one **R2**.

## Connect the facing pins

1. Press `W` for **Wire** and click the bottom pin of **R1**.
2. Move toward the top pin of **R2**. When the preview ends in a square with
   the pin name, click to connect. A hollow circle means the end is still open.
3. Press `V` for **Select** and click the wire. The quick edits bar lists
   both connected pins. Drag **R2** to one side and check that the wire
   stays attached. Press `U` to undo the move.

**ERC** in the bottom bar should show two warnings. The outer pins are
deliberately open in this exercise. Click a warning to locate the pin.

To reuse the pair, drag a selection box around both resistors and
press `Ctrl/Cmd+C`. Press `Ctrl/Cmd+V` and click a clear area to place the
copy. It has two new references and its own wire. Press `U` once to return
to the original pair. You can also switch pages in this project before
pasting.

## Save the project and export the page

1. Choose **File → Save** and save the project as `first-schematic.drawic.json`.
   Use **File → Open** to edit it again.
2. Choose **Export → SVG** and save the image as `first-schematic.svg`.
3. Open `first-schematic.svg` in a browser. You should see both labeled
   resistors and the wire between them.

To learn how branches and wire crossings work, see the
[wire interaction model](WIRE_INTERACTION_MODEL.md#5-electrical-contact).
