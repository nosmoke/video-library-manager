/**
 * Firebase's free limits, when they reset, and how close to them the app is.
 * Google's own figures cannot be read without billing, so all use is counted
 * by the apps themselves and every number here is an estimate.
 */
import { packFileEntry, type FileEntry, type TitleEntry } from "./compact-index.ts";
import type { Usage } from "./format.ts";
import { pacificDay } from "./quota.ts";

export type Counts = Pick<Usage, "reads" | "writes" | "deletes" | "downloadedBytes" | "siteBytes">;
export const NO_COUNTS: Readonly<Counts> = {
  reads: 0,
  writes: 0,
  deletes: 0,
  downloadedBytes: 0,
  siteBytes: 0,
};

/** https://firebase.google.com/docs/firestore/pricing and https://firebase.google.com/pricing */
export const DAILY_LIMITS = { reads: 50_000, writes: 20_000, deletes: 20_000 } as const;
export const MONTHLY_LIMITS = { downloadedBytes: 10 * 2 ** 30, siteBytes: 10e9 } as const;
export const STORAGE_LIMIT = 2 ** 30;

/** Work in the background stops here, so that browsing and history keep working. */
export const BACKGROUND_SHARE = 0.8;
/** A scan leaves the rest of that to identification while videos wait for it. */
export const SCAN_SHARE_WHILE_IDENTIFYING = 0.4;
/** A trial is small and someone waits for it, so it may use most of what is kept for normal use. */
export const TRIAL_SHARE = 0.95;

export function addCounts(a: Counts, b: Partial<Counts>): Counts {
  return {
    reads: a.reads + (b.reads ?? 0),
    writes: a.writes + (b.writes ?? 0),
    deletes: a.deletes + (b.deletes ?? 0),
    downloadedBytes: a.downloadedBytes + (b.downloadedBytes ?? 0),
    siteBytes: a.siteBytes + (b.siteBytes ?? 0),
  };
}

/** The moment a Pacific calendar day begins. The clocks there change at 2:00, never at midnight. */
function startOfPacificDay(day: string): Date {
  const summer = new Date(`${day}T07:00:00Z`);
  return pacificDay(summer) === day ? summer : new Date(`${day}T08:00:00Z`);
}

/** The calendar day after or before one, as YYYY-MM-DD. */
function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}

export interface Period {
  start: Date;
  /** When the limit starts again from zero. */
  end: Date;
}

export function dailyPeriod(now: Date): Period {
  const today = pacificDay(now);
  return { start: startOfPacificDay(today), end: startOfPacificDay(shiftDay(today, 1)) };
}

/** First Pacific day of the current month, as YYYY-MM-DD. */
export function monthStart(now: Date): string {
  return `${pacificDay(now).slice(0, 7)}-01`;
}

export function monthlyPeriod(now: Date): Period {
  const first = monthStart(now);
  const next = `${shiftDay(first, 31).slice(0, 7)}-01`;
  return { start: startOfPacificDay(first), end: startOfPacificDay(next) };
}

/**
 * What the total will be at the reset if use goes on like this. Null early in
 * the period, when a few minutes of use would predict nonsense.
 */
export function forecast(used: number, period: Period, now: Date): number | null {
  const length = period.end.getTime() - period.start.getTime();
  const share = (now.getTime() - period.start.getTime()) / length;
  return share < 0.05 ? null : used / Math.min(share, 1);
}

export type UsageLevel = "ok" | "high" | "critical";
export function usageLevel(share: number): UsageLevel {
  if (share >= 0.9) return "critical";
  return share >= 0.7 ? "high" : "ok";
}

/** What background work may still use today. */
export function backgroundRoom(
  today: Counts,
  share: number = BACKGROUND_SHARE,
): Record<keyof typeof DAILY_LIMITS, number> {
  const left = (kind: keyof typeof DAILY_LIMITS) =>
    Math.max(0, Math.floor(DAILY_LIMITS[kind] * share) - today[kind]);
  return { reads: left("reads"), writes: left("writes"), deletes: left("deletes") };
}

const encoder = new TextEncoder();
const textSize = (text: string) => encoder.encode(text).length + 1;

/**
 * Bytes a value takes in Firestore, by the rules in
 * https://firebase.google.com/docs/firestore/storage-size
 */
export function valueSize(value: unknown): number {
  if (typeof value === "string") return textSize(value);
  if (typeof value === "number") return 8;
  if (value === null || typeof value !== "object") return 1;
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + valueSize(item), 0);
  // Firestore's own Bytes and Timestamp classes.
  if ("toUint8Array" in value && typeof value.toUint8Array === "function")
    return (value.toUint8Array() as Uint8Array).length;
  if ("toMillis" in value) return 8;
  let size = 0;
  for (const [key, item] of Object.entries(value)) size += textSize(key) + valueSize(item);
  return size;
}

/** `path` is the full path of the record, such as "libraries/x/files/y". */
export function recordSize(path: string, data: object): number {
  const name = path.split("/").reduce((sum, part) => sum + textSize(part), 16);
  return name + valueSize(data) + 32;
}

/** A record together with the index entries that Firestore keeps for its fields. */
function storedSize(path: string, data: Record<string, unknown>, notIndexed: string[]): number {
  const parts = path.split("/");
  const name = parts.reduce((sum, part) => sum + textSize(part), 16);
  const parent = parts.slice(0, -2).reduce((sum, part) => sum + textSize(part), 16);
  const indexes = Object.entries(data)
    .filter(([field]) => !notIndexed.includes(field))
    // One entry in ascending and one in descending order.
    .reduce(
      (sum, [field, value]) =>
        sum + 2 * (name + parent + textSize(field) + Math.min(1500, valueSize(value)) + 32),
      0,
    );
  return recordSize(path, data) + indexes;
}

/** Must match "files" and "titles" in firebase/firestore.indexes.json. */
export const FILE_FIELDS_NOT_INDEXED = [
  "path",
  "size",
  "modifiedAt",
  "fingerprint",
  "durationSeconds",
  "width",
  "height",
  "audio",
  "subtitles",
];
export const TITLE_FIELDS_NOT_INDEXED = ["overview", "outline", "people"];

const THUMBNAIL_SIZE = 15_000;
/** The field names and values of one audio track or subtitle. */
const TRACK_SIZE = 90;
const ACCOUNT_ID = "x".repeat(28);

/**
 * Roughly how much the library takes in the database. Worked out from the
 * compact index, because measuring it would mean reading every record.
 * Profiles and history are small and are left out.
 */
export function estimateStorage(titles: Iterable<TitleEntry>, files: Iterable<FileEntry>): number {
  let size = 0;
  for (const file of files) {
    const { path, durationSeconds, height, missing, hasThumbnail, audio, subtitles, ...shared } =
      file;
    const record = {
      ...shared,
      path,
      durationSeconds,
      height,
      width: height,
      size: 0,
      modifiedAt: 0,
      updatedAt: 0,
      fingerprint: "x".repeat(64),
      status: missing ? "missing" : "present",
    };
    const saved = Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));
    size += storedSize(
      `libraries/${ACCOUNT_ID}/files/${"x".repeat(20)}`,
      saved,
      FILE_FIELDS_NOT_INDEXED,
    );
    size += packFileEntry(file).length + 22;
    size += ((audio?.length ?? 0) + (subtitles?.length ?? 0)) * TRACK_SIZE;
    if (hasThumbnail) size += THUMBNAIL_SIZE;
  }
  for (const title of titles) {
    const { genres, ...rest } = title;
    const record = { ...rest, genres: genres.join(), overview: "x".repeat(400), updatedAt: 0 };
    size += storedSize(
      `libraries/${ACCOUNT_ID}/titles/${"x".repeat(20)}`,
      record,
      TITLE_FIELDS_NOT_INDEXED,
    );
    size += JSON.stringify(title).length;
  }
  return size;
}
