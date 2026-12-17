import { stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  parseDeviceLibrary,
  serializeDeviceLibraryFile,
} from "../core/library";
import { atomicWriteFile } from "./fileStore";

export const MAX_DEVICE_LIBRARY_BYTES = 10 * 1024 * 1024;
export const USER_DEVICE_LIBRARY_FILE = "user.drawiclib.json";

export function userDeviceLibraryPath(userDataPath: string): string {
  return join(userDataPath, "device-libraries", USER_DEVICE_LIBRARY_FILE);
}

export function normalizeDeviceLibraryText(content: string): string {
  if (new TextEncoder().encode(content).byteLength > MAX_DEVICE_LIBRARY_BYTES) {
    throw new Error("Device libraries over 10 MB are not accepted.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  const library = parseDeviceLibrary(parsed, { sanitize: true });
  return serializeDeviceLibraryFile(library);
}

async function readDeviceLibraryText(path: string): Promise<string | null> {
  let details;
  try {
    details = await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
  if (!details.isFile()) {
    throw new Error("The device library path is not a regular file.");
  }
  if (details.size > MAX_DEVICE_LIBRARY_BYTES) {
    throw new Error("Device libraries over 10 MB are not accepted.");
  }
  return readFile(path, "utf8");
}

export async function loadUserDeviceLibrary(
  path: string,
): Promise<string | null> {
  const content = await readDeviceLibraryText(path);
  return content === null ? null : normalizeDeviceLibraryText(content);
}

export async function saveUserDeviceLibrary(
  path: string,
  content: string,
): Promise<void> {
  await atomicWriteFile(path, normalizeDeviceLibraryText(content));
}

export async function importDeviceLibraryFile(
  path: string,
): Promise<string> {
  const content = await readDeviceLibraryText(path);
  if (content === null) {
    throw new Error("The selected device library is not a regular file.");
  }
  return normalizeDeviceLibraryText(content);
}

/** A failed read must never be treated as a new, empty library. */
export function userLibrarySession(path: string) {
  let loaded: string | null | undefined;
  let writing = false;
  return {
    async load() {
      if (writing) throw new Error("Library save in progress.");
      loaded = undefined;
      loaded = await loadUserDeviceLibrary(path);
      return loaded;
    },
    async save(content: string) {
      if (loaded === undefined) throw new Error("Load the local library before saving.");
      if (writing) throw new Error("Library save in progress.");
      writing = true;
      try {
        if (await loadUserDeviceLibrary(path) !== loaded) {
          throw new Error("The library changed on disk. Export your edits before reopening Drawic.");
        }
        const normalized = normalizeDeviceLibraryText(content);
        await atomicWriteFile(path, normalized);
        loaded = normalized;
      } finally {
        writing = false;
      }
    },
  };
}
