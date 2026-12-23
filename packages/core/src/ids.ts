import type { Target } from "./format.ts";

const encoder = new TextEncoder();

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
 * A file's permanent ID, derived from what it was when first seen. Two PCs that
 * scan the same new file at once therefore create one record, not two. The ID
 * is never recalculated: a moved file is matched by size and fingerprint and
 * keeps its ID, and with it its history.
 */
export async function newFileId(
  rootId: string,
  path: string,
  size: number,
  contentFingerprint: string,
): Promise<string> {
  return hashedId(rootId, path, String(size), contentFingerprint);
}

/** A short ID that follows from its parts, so that every device gets the same one. */
export async function hashedId(...parts: string[]): Promise<string> {
  return base64Url((await sha256(encoder.encode(parts.join("\0")))).slice(0, 15));
}

/** Bytes to read from each end of a file for its fingerprint. */
export const FINGERPRINT_CHUNK = 65_536;

/**
 * SHA-256 of the first and last 64 KiB, as lowercase hex. A file of up to
 * 128 KiB is hashed whole. The scanner in Rust must give the same result.
 */
export async function fingerprint(contents: Uint8Array): Promise<string> {
  const whole = contents.length <= FINGERPRINT_CHUNK * 2;
  const input = whole
    ? new Uint8Array(contents)
    : new Uint8Array([
        ...contents.subarray(0, FINGERPRINT_CHUNK),
        ...contents.subarray(contents.length - FINGERPRINT_CHUNK),
      ]);
  return Array.from(await sha256(input), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What has a page and a poster of its own. */
export type ItemTarget = Exclude<Target, { type: "folder" }>;

/** Document ID under profiles/{profileId}/items. */
export function targetKey(target: ItemTarget): string {
  return `${target.type}_${target.id}`;
}

/** The reverse of targetKey, or null for anything else. */
export function parseTargetKey(key: string): ItemTarget | null {
  const match = /^(title|file)_(.+)$/s.exec(key);
  return match ? { type: match[1] as ItemTarget["type"], id: match[2]! } : null;
}

export type Watchable =
  | { type: "main" }
  | { type: "episode"; season: number; episode: number }
  | { type: "extra"; fileId: string };

/** Key inside ProfileItem.watched and HistoryEntry.watchKey. */
export function watchKey(item: Watchable): string {
  switch (item.type) {
    case "main":
      return "main";
    case "episode":
      return `s${item.season}e${item.episode}`;
    case "extra":
      return `f:${item.fileId}`;
  }
}

/** Document ID under usage. */
export function usageId(pacificDay: string, deviceId: string): string {
  return `${pacificDay}_${deviceId}`;
}
