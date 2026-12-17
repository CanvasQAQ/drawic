// Launch using Electron, with a disposable profile and a real stdio MCP client.
const { app, BrowserWindow, clipboard } = require("electron");
const { mkdtempSync, existsSync, writeFileSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
app.setPath("userData", mkdtempSync(join(tmpdir(), "drawic-agent-test-")));
require("../dist/main/main.js");

async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const result = await fn();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Desktop condition timed out");
}
async function test() {
  await app.whenReady();
  const win = await until(() => BrowserWindow.getAllWindows()[0]);
  win.webContents.setBackgroundThrottling(false);
  const js = (code) => win.webContents.executeJavaScript(code);
  const click = (text) =>
    js(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
        JSON.stringify(text) +
        ")?.click()",
    );
  await until(() => js("document.querySelector('.agent-trigger')?.getAttribute('aria-label') === 'Agent Off'"));
  await js("document.querySelector('.agent-trigger').click()");
  await click("Enable Agent");
  const setup = await until(() => js("document.querySelector('textarea[aria-label=\"Agent setup\"]')?.value"));
  const config = JSON.parse(setup.slice(setup.indexOf("{"))).mcpServers.drawic;
  // Exercise the IPC copy path without replacing the user's clipboard or
  // exporting the disposable session credential to clipboard history.
  let copied;
  const writeText = clipboard.writeText;
  clipboard.writeText = (text) => {
    copied = text;
  };
  try {
    await click("Copy all for Agent");
    await until(() =>
      js("document.querySelector('.agent-settings [role=status]')?.textContent === 'Agent setup copied.'"),
    );
    assert(copied === setup);
  } finally {
    clipboard.writeText = writeText;
  }
  const client = new Client({ name: "drawic-desktop-test", version: "1" });
  try {
    await client.connect(new StdioClientTransport(config));
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((tool) => tool.name).sort(), ["edit_page", "read_page", "undo_edit"]);
    const guide = await client.readResource({ uri: "drawic://guide" });
    assert(guide.contents[0].text.includes("dryRun"));
    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse(result.content[0].text);
    };
    await js("document.querySelector('.export-dialog button[aria-label=Close]').click()");
    const page = await call("read_page", { symbolId: "resistor" });
    assert.equal(page.nodeCount, 0);
    const batch = {
      pageId: page.pageId,
      sessionId: page.sessionId,
      expectedRevision: page.revision,
      requestId: "desktop-batch",
      operations: [
        { type: "place", id: "a", symbolId: "resistor", x: 100, y: 100 },
        { type: "place", id: "b", symbolId: "resistor", x: 200, y: 100 },
        {
          type: "connect",
          id: "w",
          start: { deviceId: "a", pinId: page.pins[0].key },
          end: { deviceId: "b", pinId: page.pins[1].key },
        },
      ],
    };
    const results = await Promise.all([
      call("edit_page", batch),
      call("edit_page", { ...batch, requestId: "competitor" }),
    ]);
    assert.equal(results.filter((r) => r.error === "revision_conflict").length, 1);
    const winner = results[0].error ? { ...batch, requestId: "competitor" } : batch;
    const ink = () =>
      js("[document.querySelectorAll('.component-node').length, document.querySelectorAll('.wire-visible').length]");
    await until(async () => (await ink()).join() === "2,1");
    assert(
      await js(`Array.from(document.querySelectorAll('.component-node, .wire-visible')).every(element => {
      const rect = element.getBoundingClientRect();
      const view = element.closest('svg').getBoundingClientRect();
      return rect.width > 0 && rect.left >= view.left && rect.right <= view.right && rect.top >= view.top && rect.bottom <= view.bottom;
    })`),
      "placed devices and wire should be inside the visible canvas",
    );
    await js("document.querySelector('button[aria-label=Undo]').click()");
    await until(async () => (await ink()).join() === "0,0");
    const replay = await call("edit_page", winner);
    assert(replay.replayed && replay.revision > replay.committedRevision);
    const ac = await call("read_page", { symbolQuery: "交流源", symbolId: "ac-voltage-source" });
    assert(ac.symbols.includes("ac-voltage-source"));
    assert.deepEqual(
      ac.pins.map((pin) => pin.key),
      ["+", "-"],
    );
    const envelope = { pageId: page.pageId, sessionId: page.sessionId };
    const request = (revision, requestId, operations) => ({
      ...envelope,
      expectedRevision: revision,
      requestId,
      operations,
    });
    const start = { deviceId: "ac", pinId: "-" },
      end = { deviceId: "load", pinId: "1" };
    const source = request(ac.revision, "ac-circuit", [
      { type: "place", id: "ac", symbolId: "ac-voltage-source", x: 120, y: 80, showValue: true },
      { type: "place", id: "load", symbolId: "resistor", x: 120, y: 220, value: "10k", showValue: true },
      { type: "connect", id: "ac-wire", start, end },
    ]);
    const preview = await call("edit_page", { ...source, dryRun: true });
    assert.equal(preview.dryRun, true, preview.error);
    assert.equal(preview.revision, ac.revision);
    assert.equal((await call("read_page", {})).nodeCount, 0);
    const placed = await call("edit_page", source);
    assert.equal(placed.revision, ac.revision + 1, placed.error);
    await until(() => js("document.querySelector('[data-node-id=ac] .component-art path')?.getTotalLength()>15"));
    if (process.env.DRAWIC_AGENT_CAPTURE_DIR) {
      const dir = process.env.DRAWIC_AGENT_CAPTURE_DIR;
      mkdirSync(dir, { recursive: true });
      await until(() => js("!document.querySelector('.agent-settings, .export-dialog')"));
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
      const colors = new Set(),
        palette = new Set();
      for (const theme of ["light", "dark"]) {
        if ((await js("document.documentElement.dataset.theme")) !== theme) {
          await js("document.querySelector('.window-theme-button').click()");
        }
        await until(() => js("document.documentElement.dataset.theme === " + JSON.stringify(theme)));
        await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
        const { bounds, stroke, previewInk } = await js(`(() => {
          const art = document.querySelector('[data-node-id=ac] .component-art');
          const r = art.getBoundingClientRect();
          return {bounds:{x:Math.round(r.left+r.width/2)-84,y:Math.round(r.top)-38,width:244,height:174},
            previewInk:getComputedStyle(document.querySelector('.symbol-tile[aria-label="AC Voltage Source"] path')).stroke,
            stroke:getComputedStyle(art.querySelector('path')).stroke};
        })()`);
        colors.add(stroke);
        palette.add(previewInk);
        const capture = await win.webContents.capturePage(bounds);
        writeFileSync(join(dir, "AC-" + theme + ".png"), capture.toPNG());
      }
      assert.equal(colors.size, 1, "AC waveform retains the drawing ink across shell themes");
      assert.equal(palette.size, 2, "AC library preview follows the shell theme");
    }
    const route = await call(
      "edit_page",
      request(placed.revision, "change-wire", [
        { type: "move_group", id: "ac", nodeIds: ["load"], dx: 40, dy: 0 },
        {
          type: "edit_wire",
          id: "ac-wire",
          start,
          end,
          points: [
            { x: 160, y: 100 },
            { x: 210, y: 100 },
            { x: 210, y: 200 },
            { x: 160, y: 200 },
          ],
        },
        { type: "move_segment", id: "ac-wire", segmentIndex: 1, offset: 20 },
        { type: "set_device", id: "load", reference: "R9", value: "4.7k" },
        { type: "add_label", id: "tag", wireId: "ac-wire", text: "IN", x: 245, y: 140 },
      ]),
    );
    assert.equal(route.revision, placed.revision + 1, route.error);
    const routed = await call("read_page", { includeErc: true });
    assert.equal(routed.nodes.find((n) => n.reference === "R9").value, "4.7k");
    assert(routed.wires[0].points.some((p) => p.x === 230));
    assert.equal(routed.erc.filter((issue) => issue.severity === "error").length, 0);
    const duplicate = await call(
      "edit_page",
      request(route.revision, "cross-page", [
        { type: "add_page", id: "second", name: "Copy" },
        { type: "copy_circuit", id: "pair", sourcePageId: page.pageId, nodeIds: ["ac", "load"], x: 100, y: 180 },
      ]),
    );
    assert.equal(duplicate.revision, route.revision + 1, duplicate.error);
    const copy = await call("read_page", { pageId: "second" });
    assert.equal(copy.activePageId, page.pageId);
    assert.deepEqual([copy.nodeCount, copy.wireCount, copy.annotationCount], [2, 1, 1]);
    const remove = request(copy.revision, "delete-load", [{ type: "delete", id: "load" }]);
    const impact = await call("edit_page", { ...remove, dryRun: true });
    assert.equal(impact.changes.openEndsDelta, 1);
    const deleted = await call("edit_page", remove);
    await until(async () => (await ink()).join() === "1,1");
    const rollback = {
      ...envelope,
      requestId: "undo-load",
      targetRequestId: "delete-load",
      expectedRevision: deleted.revision,
    };
    const restored = await call("undo_edit", rollback);
    assert.equal(restored.undone, "delete-load", restored.error);
    assert.equal((await call("undo_edit", rollback)).replayed, true);
    await until(async () => (await ink()).join() === "2,1");
    assert.deepEqual((await call("read_page", {})).wires, routed.wires);
    await js("document.querySelector('.agent-trigger').click()");
    await click("Disable Agent");
    await until(() => js("document.querySelector('.agent-trigger')?.getAttribute('aria-label') === 'Agent Off'"));
    assert(!existsSync(config.env.DRAWIC_ENDPOINT));
    console.log(
      "PASS: real MCP client, concurrent batch, UI undo, replay, AC, dry run, layout, routing, net labels, cross-page copy, deletion, protected undo and disable",
    );
  } finally {
    await client.close();
  }
}
test().then(
  () => app.exit(0),
  (e) => {
    console.error(e);
    app.exit(1);
  },
);
