import { runElectricalRules } from "./erc";
import type { Diagnostic, DrawingPage, DrawicDocument, SymbolDefinition } from "./model";
import { resolveWirePoints } from "./wireMotion";

type Change = "added" | "modified" | "removed";
type Sample = { pageId: string; kind: string; id: string; change: Change; details: object };

// Compare the geometry clients actually see. A transform can stretch a wire
// without changing the stored end point of the wire.
function inventory(page: DrawingPage | undefined, library: readonly SymbolDefinition[]) {
  const records = new Map<string, { kind: string; data: object; details: object; truncated: boolean }>();
  let openEnds = 0;
  function add<T extends { id: string }>(kind: string, data: T, details: object, truncated = false) {
    records.set(data.id, { kind, data, details, truncated });
  }
  if (page) {
    add("page", { id: page.id, name: page.name }, { name: page.name });
    for (const node of page.nodes) {
      const { symbolId, reference, value, x, y, rotation, mirrored, mirroredVertically } = node;
      add("node", node, {
        symbolId,
        reference,
        value,
        x,
        y,
        rotation,
        mirrored,
        mirroredVertically,
        labelLayout: node.labelLayout,
      });
    }
    for (const net of page.nets) {
      const { id, name, color } = net;
      const meta = { id, name, color };
      add("net", meta, { name, color });
      for (const wire of net.wires) {
        const points = resolveWirePoints(page, library, wire) ?? wire.points;
        const { start, end } = wire;
        openEnds += Number(start.kind === "open") + Number(end.kind === "open");
        const data = { id: wire.id, netId: id, start, end, points };
        add(
          "wire",
          data,
          { netId: id, start, end, points: points.slice(0, 16), pointCount: points.length },
          points.length > 16,
        );
      }
      for (const junction of net.junctions) {
        const data = { ...junction, netId: id };
        add("junction", data, data);
      }
    }
    for (const item of [...page.annotations, ...page.shapes]) {
      const { richText, ...fields } = item;
      add(
        item.kind === "text" || item.kind === "net" ? "annotation" : "shape",
        item,
        { ...fields, text: item.text?.slice(0, 256) },
        (item.text?.length ?? 0) > 256,
      );
    }
  }
  return { records, openEnds };
}

function diagnosticKey(d: Diagnostic) {
  return JSON.stringify([d.pageId, d.code, d.itemId, d.pinId]);
}

export function summarizeChanges(before: DrawicDocument, after: DrawicDocument, library: readonly SymbolDefinition[]) {
  const changes = {
    added: 0,
    removed: 0,
    modified: 0,
    items: [] as Sample[],
    truncated: false,
    openEndsDelta: 0,
    erc: { introduced: 0, resolved: 0, issues: [] as Diagnostic[] },
  };
  const previous = new Map(before.pages.map((page) => [page.id, page]));
  const current = new Map(after.pages.map((page) => [page.id, page]));
  for (const pageId of new Set([...previous.keys(), ...current.keys()])) {
    const a = previous.get(pageId),
      b = current.get(pageId);
    if (a === b) continue;
    const old = inventory(a, library),
      next = inventory(b, library);
    changes.openEndsDelta += next.openEnds - old.openEnds;
    for (const id of new Set([...old.records.keys(), ...next.records.keys()])) {
      const prior = old.records.get(id),
        updated = next.records.get(id);
      if (
        prior &&
        updated &&
        prior.kind === updated.kind &&
        (prior.data === updated.data || JSON.stringify(prior.data) === JSON.stringify(updated.data))
      )
        continue;
      const change = !prior ? "added" : !updated ? "removed" : "modified";
      const { kind, details, truncated } = (updated ?? prior)!;
      if (truncated) changes.truncated = true;
      changes[change]++;
      if (changes.items.length < 50) changes.items.push({ pageId, kind, id, change, details });
      else changes.truncated = true;
    }
    const oldIssues = new Set((a ? runElectricalRules(a, library) : []).map(diagnosticKey));
    for (const issue of b ? runElectricalRules(b, library) : []) {
      if (oldIssues.delete(diagnosticKey(issue))) continue;
      changes.erc.introduced++;
      if (changes.erc.issues.length < 12) changes.erc.issues.push({ ...issue, message: issue.message.slice(0, 256) });
      else changes.truncated = true;
    }
    changes.erc.resolved += oldIssues.size;
  }
  // Leave room in the socket envelope for session information and request ids.
  while (new TextEncoder().encode(JSON.stringify(changes)).length > 160000) {
    changes.truncated = true;
    if (changes.items.length) changes.items.length = Math.floor(changes.items.length / 2);
    else changes.erc.issues.length = Math.floor(changes.erc.issues.length / 2);
  }
  return changes;
}
