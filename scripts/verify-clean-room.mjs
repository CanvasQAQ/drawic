import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";

const requiredFiles = [
  "CLEAN_ROOM.md",
  "PROVENANCE.md",
  "THIRD_PARTY_NOTICES.md",
  "LICENSE",
  "src/renderer/assets/device-symbols/manifest.json",
  "src/renderer/assets/device-symbols/asset-lock.json",
  "src/renderer/assets/device-originals/manifest.json",
  "src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json",
];
for (const file of requiredFiles) {
  await access(resolve(file));
}

const excludedSourceMarkers = [
  /cascode[-_ ]?ai/i,
  /analog[-_ ]?canvas/i,
  /schematic[-_ ]?draft/i,
  /LXY-freshman/i,
  /\/srv\/workspaces\/drawic/i,
];
const sourceExtensions = new Set([".ts", ".tsx", ".css", ".html", ".json"]);
const failures = [];

async function visit(directory, extensions = sourceExtensions) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "assets") {
        await visit(path, extensions);
      }
      continue;
    }
    if (!extensions.has(extname(entry.name))) {
      continue;
    }
    const text = await readFile(path, "utf8");
    for (const marker of excludedSourceMarkers) {
      if (marker.test(text)) {
        failures.push(`${relative(".", path)} contains excluded source marker ${marker}`);
      }
    }
  }
}
await visit(resolve("src"), new Set([...sourceExtensions, ".mjs"]));
await visit(resolve("scripts"));

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const provenance = await readFile(resolve("PROVENANCE.md"), "utf8");
function verifyDocumentedHash(path, bytes) {
  const digest = sha256(bytes);
  if (!provenance.includes("`" + digest + "`")) {
    failures.push(`PROVENANCE.md is missing the current SHA-256 for ${path}: ${digest}`);
  }
}

const supplied = JSON.parse(
  await readFile(resolve("src/renderer/assets/device-symbols/manifest.json"), "utf8"),
);
const lock = JSON.parse(
  await readFile(resolve("src/renderer/assets/device-symbols/asset-lock.json"), "utf8"),
);
for (const file of lock.files) {
  const bytes = await readFile(resolve("src/renderer/assets/device-symbols", file.path));
  if (sha256(bytes) !== file.sha256) {
    failures.push(`Asset hash mismatch: ${file.path}`);
  }
}

if (lock.copiedFonts !== false) {
  failures.push("The approved asset import must not copy fonts.");
}
if (
  supplied.entries.length !== lock.entryCount ||
  lock.files.length !== lock.svgCount ||
  lock.svgCount < lock.entryCount
) {
  failures.push(
    `Asset ledger is incomplete: ${lock.files.length} locked files for ${lock.svgCount} declared appearances.`,
  );
}

const originalsRoot = resolve("src/renderer/assets/device-originals");
const manifestBytes = await readFile(join(originalsRoot, "manifest.json"));
verifyDocumentedHash("device-originals/manifest.json", manifestBytes);
const originals = JSON.parse(manifestBytes.toString("utf8"));
const libraryPath = "src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json";
const libraryBytes = await readFile(resolve(libraryPath));
verifyDocumentedHash(libraryPath, libraryBytes);
const runtimeLibrary = JSON.parse(libraryBytes.toString("utf8"));
if (runtimeLibrary.format !== "drawic-device-library" || runtimeLibrary.schemaVersion !== 1) {
  failures.push("Generated device library has an unexpected format or schema.");
}
const devices = Array.isArray(runtimeLibrary.devices) ? runtimeLibrary.devices : [];
const byId = new Map(devices.map(device => [device.id, device]));
const primaryCount = supplied.entries.length + originals.entries.length;
const expectedIds = [...supplied.entries, ...originals.entries].flatMap(entry => [
  entry.id,
  ...(entry.variants ?? []).filter(v => !v.default && v.file !== entry.file).map(v => `${entry.id}--${v.id}`),
]);
if (runtimeLibrary.source?.entryCount !== primaryCount ||
    devices.length !== expectedIds.length || byId.size !== expectedIds.length ||
    expectedIds.some(id => !byId.has(id))) {
  failures.push(`Expected ${primaryCount} primary symbols and ${expectedIds.length} appearances from both manifests.`);
}
if (runtimeLibrary.revision !== sha256(JSON.stringify(devices))) {
  failures.push("Generated device library revision does not match its records.");
}

// Drawic's own artwork has a separate source manifest and no supplied revision.
for (const entry of originals.entries) {
  if (!/^[\w-]+\.svg$/.test(entry.file)) {
    failures.push(`Invalid original SVG filename for ${entry.id}.`);
    continue;
  }
  const bytes = await readFile(join(originalsRoot, entry.file));
  const device = byId.get(entry.id);
  if (sha256(bytes) !== entry.sha256 || device?.artwork?.sourceSha256 !== entry.sha256 ||
      device?.artwork?.source !== `device-originals/${entry.file}` ||
      device?.metadata?.sourceCollection !== originals.collection || device?.metadata?.sourceRevision !== null) {
    failures.push(`Original artwork hash or attribution mismatch: ${entry.id}`);
  }
}
if (
  devices.some(
    (device) =>
      /<script\b|foreignObject|\son[a-z]+\s*=|https?:\/\//i.test(device.artwork?.body ?? ""),
  )
) {
  failures.push("Generated device library contains active or external SVG content.");
}

if (failures.length > 0) {
  console.error("Clean-room audit failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  `Clean-room audit passed: ${lock.files.length} supplied and ${originals.entries.length} original SVG hashes, ` +
  `${primaryCount} primary devices, ${devices.length} appearances, verified library SHA-256 and no excluded source markers.`,
);
