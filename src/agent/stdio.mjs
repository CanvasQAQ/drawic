import { connect } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { editFields, readFields, undoFields } from "../core/agentCommands";

async function invoke(request) {
  const endpoint = process.env.DRAWIC_ENDPOINT;
  if (!endpoint || !process.env.DRAWIC_TOKEN) throw new Error("Missing Drawic connection settings");
  const message = JSON.stringify({ token: process.env.DRAWIC_TOKEN, request }) + "\n";
  if (Buffer.byteLength(message) > 32768)
    throw new Error("request_limit: split the batch and read again between edits");
  const result = await new Promise((resolve, reject) => {
    const socket = connect(endpoint, () => socket.write(message));
    socket.setEncoding("utf8");
    socket.setTimeout(10000, () => socket.destroy(new Error("timeout")));
    let text = "";
    socket.on("data", (chunk) => {
      text += chunk;
      if (text.length > 262144) socket.destroy(new Error("response_limit"));
    });
    socket.on("error", reject);
    socket.on("end", () => (text.trim() ? resolve(text.trim()) : reject(new Error("disconnected"))));
  });
  return { content: [{ type: "text", text: result }], isError: Boolean(JSON.parse(result).error) };
}
const server = new McpServer({ name: "Drawic", version: "1.1.0" });
server.registerTool(
  "read_page",
  {
    description:
      "Inspect the active or a specified page. Get page IDs, current selection, revision, devices with absolute pin and label positions, wire paths, junctions, physical nets and electrical networks. Filter by objectId or reference. Use symbolQuery to search, symbolId for pin keys and includeErc for diagnostics. Follow nextOffset for more.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: readFields,
  },
  (args) => invoke({ tool: "read_page", ...args }),
);
server.registerTool(
  "edit_page",
  {
    description:
      "Preview with dryRun or atomically edit up to 32 operations as one undo step. Place, transform, set_device, move_label, delete (default node, leaves open wire ends), move_group, align, connect, draw_wire, edit_wire (change endpoints or full path, or reroute), move_segment, branch_wire, move_junction, set_net, add_label, add_text, edit_annotation, add_shape, edit_shape, copy_circuit, add_page, duplicate_page, rename_page. Start on activePageId. New pages become the batch target. Read drawic://guide for rules.",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: editFields,
  },
  (args) => invoke({ tool: "edit_page", ...args }),
);
server.registerTool(
  "undo_edit",
  {
    description:
      "Undo only the last committed edit_page by targetRequestId on the same page and revision. Requires a fresh requestId. Refuses after intervening edits, UI undo or a library change.",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: undoFields,
  },
  (args) => invoke({ tool: "undo_edit", ...args }),
);
server.resource("editing-rules", "drawic://guide", async (uri) => ({
  contents: [
    {
      uri: uri.href,
      text: [
        "Use read_page first. Use its sessionId, activePageId as pageId and revision as expectedRevision. Each created object needs a unique document-wide id. Place before connecting. Use pin keys, never pin indexes.",
        "Device coordinates are absolute, snapped to 10. Rotate 0/90/180/270. Mirrored flips local X, mirroredVertically flips local Y before rotation. Group deltas are relative. The first id is the alignment reference.",
        "Read the latest wire direction. Points include both ends in order. Segment indices start at 0. Positive offset moves right or down. Use an x,y endpoint to disconnect and deviceId,pinId to reconnect. Distinct same-name nets can join electrically. Use allowMerge only when intended.",
        "Use delete kind wire for one wire, net for one stored net including any disconnected pieces merged by name. Deleting a node keeps existing wires open. Replace devices only with matching pin keys. Copy from sourcePageId to the current batch page at x,y. Adding or duplicating a page targets it for subsequent operations only.",
        "Preview edits with dryRun:true. Review changes, openEndsDelta and ERC. Generated IDs may differ on commit. Retry uncertain outcomes with identical arguments. Replayed receipts describe the original commit. On conflict re-read and use a new requestId. Verify with read_page includeErc.",
      ].join("\n"),
    },
  ],
}));
void server.connect(new StdioServerTransport());
