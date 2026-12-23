/**
 * What it means to have watched a file: which marks belong to it, and whether
 * one viewing was long enough.
 */
import type { FileEntry } from "./compact-index.ts";
import { isExtra, type ProfileItem } from "./format.ts";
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
 * The episodes in a file, usually one. Series without seasons count as season
 * 1. Empty for extras and for anything that is not a numbered episode.
 */
export function episodesOf(
  file: Pick<FileEntry, "role" | "season" | "episode" | "episodeEnd">,
): EpisodeNumber[] {
  if (isExtra(file.role) || file.episode === null) return [];
  const first = file.episode;
  const last = file.episodeEnd ?? first;
  const count = last >= first && last - first < MAX_EPISODES_PER_FILE ? last - first + 1 : 1;
  const season = file.season ?? 1;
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
 * When a file was watched, or null. A file with several episodes counts once
 * all of them are. Marks made before the file was identified still count.
 */
export function watchedAt(items: ProfileItems, file: ViewableFile): number | null {
  const { target, keys } = marksOf(file);
  const watched = items.get(target)?.watched ?? {};
  const times = keys.map((key) => watched[key]);
  if (times.every((time) => time !== undefined)) return Math.max(...times);
  const early = items.get(targetKey({ type: "file", id: file.id }))?.watched;
  return early?.[watchKey({ type: "main" })] ?? null;
}

/** What the Windows app observed while the player was open. */
export interface PlaybackReport {
  /** How long the player was open. */
  openSeconds: number;
  /** The player closed at once, probably by passing the file to an open window. */
  handedOver: boolean;
  /** The next three are null unless the player tells its position. */
  playedSeconds: number | null;
  /** Furthest point that was really playing, not just jumped over. */
  furthestSeconds: number | null;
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
