# Drawic 0.4.0 — Unsigned Preview

## Windows installation

Download **Drawic-0.4.0-Unsigned-Preview-windows-x64-setup.exe** and verify it
against `SHA256SUMS.txt`. Close any running copy of Drawic and run the setup
wizard. It defaults to the current user and lets you choose a folder. Open
Drawic from the Start menu. To remove it, use Windows Settings → Apps.

If you used the previous ZIP, install into a separate folder. Keep your project
files and update any shortcuts or local MCP settings that still point to the
old copy.

## Editor changes

- Select devices, wires or a whole net, then copy and paste on the same page or
  another page. Click to place the preview or press Esc to cancel. The pasted
  circuit gets independent IDs and keeps its internal connections.
- Find common devices in the sidebar, edit values directly on the canvas and
  jump from an ERC warning to the affected pin. Drawing text and device labels
  share typography settings.
- Create a custom device or clone an existing one. Edit its artwork and pins,
  save it independently, and check pin compatibility before refreshing devices
  embedded in a project.
- Search for **AC Voltage Source** or **VAC** to place a sine-wave symbol.
  Its default SPICE value is `AC 1`.
- Inspect pages, selections and electrical networks with the optional local
  Agent. Preview device deletions, routing changes, layout or cross-page copies
  before applying a batch as one undo step. See the
  [MCP guide](https://github.com/CanvasQAQ/drawic/blob/v0.4.0-preview/docs/LOCAL_AGENT.md).

## Other downloads

macOS builds include DMG and ZIP for Apple silicon (arm64) and Intel (x64).
Linux x64 builds include AppImage and DEB. All packages are unsigned.
Windows SmartScreen and macOS Gatekeeper may display a warning. Check the
downloaded files against `SHA256SUMS.txt` before running them.
