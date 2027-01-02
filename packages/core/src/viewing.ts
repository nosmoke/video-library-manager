/**
 * What it means to have watched a file: which marks belong to it, and whether
 * one viewing was long enough.
 */
import type { FileEntry } from "./compact-index.ts";
import { isExtra, type ProfileItem, type Stop } from "./format.ts";
import { targetKey, watchKey } from "./ids.ts";

/** The parts of a file that decide how it is marked. */
export type ViewableFile = Pick<
  FileEntry,
  "titleId" | "type" | "role" | "season" | "episode" | "episodeEnd"
> & { id: string };

/** A profile's marks, by targetKey. */
export type ProfileItems = ReadonlyMap<string, ProfileItem>;

export interface EpisodeNumber {
  season: number;
  episode: number;
}

/** Longest run of episodes accepted in one file; more is a misread name. */
const MAX_EPISODES_PER_FILE = 50;

/**
 * The episodes in a file, usually one. Empty for extras, and for anything whose
 * season or episode is not known.
 */
export function episodesOf(
  file: Pick<FileEntry, "role" | "season" | "episode" | "episodeEnd">,
): EpisodeNumber[] {
  if (isExtra(file.role) || file.season === null || file.episode === null) return [];
  const { season, episode: first } = file;
  const last = file.episodeEnd ?? first;
  const count = last >= first && last - first < MAX_EPISODES_PER_FILE ? last - first + 1 : 1;
  return Array.from({ length: count }, (_, index) => ({ season, episode: first + index }));
}

/** Where a file's marks are kept: the profile record, and the keys inside it. */
export function marksOf(file: ViewableFile): { target: string; keys: string[] } {
  if (file.titleId === null)
    return { target: targetKey({ type: "file", id: file.id }), keys: [watchKey({ type: "main" })] };
  const target = targetKey({ type: "title", id: file.titleId });
  if (isExtra(file.role)) return { target, keys: [watchKey({ type: "extra", fileId: file.id })] };
  const episodes = episodesOf(file);
  if (episodes.length > 0)
    return { target, keys: episodes.map((number) => watchKey({ type: "episode", ...number })) };
  // An episode without a number must not mark its whole series.
  if (file.type === "episode")
    return { target, keys: [watchKey({ type: "extra", fileId: file.id })] };
  return { target, keys: [watchKey({ type: "main" })] };
}

/**
 * Whether the files of a title that is no series are different videos, such as sketches that a person
 * put on one page, and not copies of one video. They are saved as episodes without a number.
 */
export const isGroup = (files: readonly Pick<FileEntry, "type" | "role">[]): boolean =>
  files.some((file) => file.type === "episode" && !isExtra(file.role));

/** The key of one file, beside the keys of the video that it may share with other files. */
export const copyKey = (file: Pick<ViewableFile, "id">): string =>
  watchKey({ type: "extra", fileId: file.id });

/** Whether no other file can hold the same video: extras, and what is not known for certain. */
export function hasOwnVideo(file: ViewableFile): boolean {
  return file.titleId === null || marksOf(file).keys[0] === copyKey(file);
}

const earlyMark = (items: ProfileItems, file: ViewableFile): number | null =>
  items.get(targetKey({ type: "file", id: file.id }))?.watched[watchKey({ type: "main" })] ?? null;

/**
 * When the video in a file was watched, in this file or in another copy, or null. A file with
 * several episodes counts once all of them are. Marks made before the file was identified still
 * count.
 */
export function videoWatchedAt(items: ProfileItems, file: ViewableFile): number | null {
  const { target, keys } = marksOf(file);
  const watched = items.get(target)?.watched ?? {};
  const times = keys.map((key) => watched[key]);
  if (times.every((time) => time !== undefined)) return Math.max(...times);
  return earlyMark(items, file);
}

/**
 * The times that say how far a person is in a series: watching an episode again does not count.
 */
export function placeTimes(item: ProfileItem | undefined): Record<string, number> {
  const { watched = {}, firstWatched = {} } = item ?? {};
  return Object.fromEntries(
    Object.entries(watched).map(([key, at]) => [key, Math.min(at, firstWatched[key] ?? at)]),
  );
}

/**
 * What to save in `firstWatched` when these episodes are watched now. Null removes a time from before
 * the episode was marked as unwatched.
 */
export function firstTimes(
  item: ProfileItem | undefined,
  keys: readonly string[],
): Record<string, number | null> {
  const change: Record<string, number | null> = {};
  for (const key of keys) {
    const [last, first] = [item?.watched[key], item?.firstWatched[key]];
    if (key === watchKey({ type: "main" })) continue;
    if (last === undefined && first !== undefined) change[key] = null;
    if (last !== undefined && first === undefined) change[key] = last;
  }
  return change;
}

/** When this very file was watched, or null. It needs the marks as markCopies returns them. */
export function watchedAt(items: ProfileItems, file: ViewableFile): number | null {
  if (hasOwnVideo(file)) return videoWatchedAt(items, file);
  const { target, keys } = marksOf(file);
  const watched = items.get(target)?.watched ?? {};
  // An app before 0.9.12 only removes the mark of the video.
  const at = keys.every((key) => watched[key] !== undefined) ? watched[copyKey(file)] : undefined;
  return at ?? earlyMark(items, file);
}

/** The key under which a file's stop is kept. */
export const stopKey = (file: ViewableFile): string =>
  file.titleId === null ? watchKey({ type: "main" }) : copyKey(file);

/** Where a person stopped in this very file, or null. Watching it later ends that. */
export function stopOf(items: ProfileItems, file: ViewableFile): Stop | null {
  if (isExtra(file.role)) return null;
  const { target, keys } = marksOf(file);
  const early = targetKey({ type: "file", id: file.id });
  const [stop] = [
    items.get(target)?.stopped[stopKey(file)],
    // Before 0.9.12, all copies of a video shared one place.
    items.get(target)?.stopped[keys[0]!],
    items.get(early)?.stopped[watchKey({ type: "main" })],
  ]
    .filter((one) => one?.fileId === file.id)
    .toSorted((a, b) => b!.at - a!.at);
  if (!stop) return null;
  const watched = watchedAt(items, file);
  return watched !== null && watched >= stop.at ? null : stop;
}

/** What the Windows app observed while the player was open. */
export interface PlaybackReport {
  /** How long the player was open. */
  openSeconds: number;
  /** The player closed at once, probably by passing the file to an open window. */
  handedOver: boolean;
  /** The next four are null unless the player tells its position. */
  playedSeconds: number | null;
  /** Furthest point that was really playing, not just jumped over. */
  furthestSeconds: number | null;
  /** Where it was last playing. Also null for a DVD. */
  stoppedSeconds: number | null;
  durationSeconds: number | null;
}

export type ViewingResult = "watched" | "partly" | "unknown";

/** Below this much playing, reaching the end was only a look at it. */
const LEAST_PLAYED_SECONDS = 60;
const LEAST_PLAYED_SHARE = 0.05;

/**
 * Whether a viewing reached the watched threshold. The player's real position
 * decides when it is known, so a pause does not count, and finishing a movie
 * the next day does. Otherwise the time the player was open decides. `unknown`
 * means nothing could be measured, and the person should be asked.
 */
export function judgeViewing(
  report: PlaybackReport,
  fileDurationSeconds: number | null,
  threshold: number,
): ViewingResult {
  if (report.furthestSeconds !== null) {
    const duration = report.durationSeconds ?? fileDurationSeconds;
    if (!duration) return "unknown";
    const leastPlayed = Math.min(LEAST_PLAYED_SECONDS, duration * LEAST_PLAYED_SHARE);
    return report.furthestSeconds >= duration * threshold &&
      (report.playedSeconds ?? 0) >= leastPlayed
      ? "watched"
      : "partly";
  }
  if (report.handedOver || !fileDurationSeconds) return "unknown";
  return report.openSeconds >= fileDurationSeconds * threshold ? "watched" : "partly";
}

/** Shorter videos, such as songs, simply start again. */
const LEAST_TO_RESUME_SECONDS = 10 * 60;
/** Nobody needs to go back to the first or the last minute. */
const EDGE_SECONDS = 60;

/** The place worth going back to after a viewing, or null. */
export function placeToResume(
  report: PlaybackReport,
  fileDurationSeconds: number | null,
): Pick<Stop, "seconds" | "durationSeconds"> | null {
  const seconds = report.stoppedSeconds;
  const durationSeconds = report.durationSeconds || fileDurationSeconds || null;
  if (seconds == null || seconds < EDGE_SECONDS) return null;
  if (
    durationSeconds !== null &&
    (durationSeconds < LEAST_TO_RESUME_SECONDS || seconds > durationSeconds - EDGE_SECONDS)
  )
    return null;
  return { seconds: Math.floor(seconds), durationSeconds };
}

/** The copy to play when nobody chose one: present, then sharpest, then newest. */
export function preferredCopy<T extends Pick<FileEntry, "missing" | "height" | "addedAt">>(
  copies: readonly T[],
): T | null {
  return (
    copies
      .filter((copy) => !copy.missing)
      .toSorted((a, b) => (b.height ?? 0) - (a.height ?? 0) || b.addedAt - a.addedAt)[0] ?? null
  );
}
