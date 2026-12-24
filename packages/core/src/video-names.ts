/** Names and order for the videos of a series that has no episode numbers. */
import type { FileEntry } from "./compact-index.ts";
import { nameFromPath, splitPath } from "./identify/names.ts";

const DATE = /(?<!\d)((?:19|20)\d{2})([-._ ]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/;
/** What some download tools add: the ID of the video on YouTube. */
const VIDEO_ID = /\s*\[[\w-]{11}\]$/;
const EDGE = String.raw`[\s\-–—:|,._~]`;

/** The day in a file name, such as 2015-03-24 or 20150324, or null. */
export function dateInName(path: string): string | null {
  const match = DATE.exec(splitPath(path).stem);
  return match && `${match[1]}-${match[3]}-${match[4]}`;
}

/** The file name without the date and the name of its series: "Show - The Harbor" is "The Harbor". */
export function videoName(path: string, seriesNames: readonly string[]): string {
  const whole = nameFromPath(path);
  const trim = (text: string) =>
    text
      .replace(new RegExp(`^(?:${EDGE}|[)\\]])+`, "u"), "")
      .replace(new RegExp(`(?:${EDGE}|[([])+$`, "u"), "");
  let name = trim(
    whole
      .replace(VIDEO_ID, "")
      .replace(DATE, " ")
      .replace(/\s{2,}/g, " "),
  );
  for (const series of seriesNames) {
    const words = series.match(/[\p{L}\p{N}]+/gu)?.join("[^\\p{L}\\p{N}]*");
    if (!words) continue;
    const rest = name
      .replace(new RegExp(`^${words}s?(?=$|[^\\p{L}\\p{N}])`, "iu"), "")
      .replace(new RegExp(`(?<=^|[^\\p{L}\\p{N}])${words}s?[)\\]]*$`, "iu"), "");
    if (rest !== name && /[\p{L}\p{N}]/u.test(rest)) {
      name = trim(rest);
      break;
    }
  }
  return name || whole;
}

const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** By date for those that have one, and then the others by name. */
export function inListOrder<T extends Pick<FileEntry, "path">>(
  files: readonly T[],
  seriesNames: readonly string[],
): T[] {
  return files
    .map((file) => ({
      file,
      date: dateInName(file.path) ?? "9999",
      name: videoName(file.path, seriesNames),
    }))
    .toSorted((a, b) => a.date.localeCompare(b.date, "en") || alphabetical.compare(a.name, b.name))
    .map(({ file }) => file);
}
