import type { FileEntry } from "./compact-index.ts";
import type { EpisodeInfo } from "./format.ts";
import { watchKey } from "./ids.ts";
import { isOut, type ReleaseDate } from "./releases.ts";
import { seasonNumber } from "./split-seasons.ts";
import { episodesOf, preferredCopy, type EpisodeNumber } from "./viewing.ts";

export type EpisodeFile = Pick<
  FileEntry,
  "role" | "season" | "episode" | "episodeEnd" | "missing" | "height" | "addedAt"
> & { id: string };

/** An episode that is not in the library. Null means the whole season. */
export interface Gap {
  season: number;
  episode: number | null;
}

export type NextEpisode =
  /** `gaps` are the episodes skipped to get here, so the page can say so. */
  | { state: "play"; episode: EpisodeNumber; fileId: string; gaps: Gap[]; started: boolean }
  /** The same for an episode on a DVD or Blu-ray, which the app cannot play. */
  | { state: "on-disc"; episode: EpisodeNumber; gaps: Gap[]; started: boolean }
  /** Later episodes have been broadcast, but none of them is in the library. */
  | { state: "not-in-library"; episode: EpisodeNumber }
  | { state: "upcoming"; episode: EpisodeNumber; airDate: string | null }
  | { state: "finished" }
  /** The series has no numbered episodes at all. */
  | { state: "none" };

const compare = (a: EpisodeNumber, b: EpisodeNumber) =>
  seasonNumber(a.season) - seasonNumber(b.season) || a.episode - b.episode;
const keyOf = ({ season, episode }: EpisodeNumber) =>
  watchKey({ type: "episode", season, episode });

interface Known extends EpisodeNumber {
  airDate: ReleaseDate;
  /** Listed online, not only seen as a file. */
  listed: boolean;
  files: EpisodeFile[];
}

/**
 * What to watch next in one series: the first unwatched episode after the one
 * watched last. Going by the last one, and not by the first unwatched one,
 * lets a person skip an episode or start in the middle. Specials (season 0)
 * never come up, unless the series has nothing else.
 */
export function nextEpisode(input: {
  files: readonly EpisodeFile[];
  /** All known episodes, when the series has been looked up. */
  episodes?: readonly (Pick<EpisodeInfo, "season" | "episode"> & { airDate: ReleaseDate })[];
  /** Whether a listed episode is on a DVD or Blu-ray. Only asked about those that are out. */
  isOnDisc?: (episode: EpisodeNumber) => boolean;
  /** ProfileItem.watched of the series. */
  watched: Readonly<Record<string, number>>;
  /** Today where the person is, as YYYY-MM-DD. */
  today: string;
}): NextEpisode {
  const known = new Map<string, Known>();
  for (const { season, episode, airDate } of input.episodes ?? [])
    known.set(keyOf({ season, episode }), { season, episode, airDate, listed: true, files: [] });
  for (const file of input.files) {
    for (const number of episodesOf(file)) {
      const key = keyOf(number);
      const entry = known.get(key) ?? { ...number, airDate: null, listed: false, files: [] };
      entry.files.push(file);
      known.set(key, entry);
    }
  }

  const all = [...known.values()].toSorted(compare);
  const regular = all.filter((entry) => entry.season > 0);
  const order = regular.length > 0 ? regular : all;
  if (order.length === 0) return { state: "none" };

  // Marking a whole season gives every episode the same time; the last one counts.
  let last: { position: number; time: number } | null = null;
  for (const [position, entry] of order.entries()) {
    const time = input.watched[keyOf(entry)];
    if (time !== undefined && (last === null || time >= last.time)) last = { position, time };
  }

  const ahead = order
    .slice(last === null ? 0 : last.position + 1)
    .filter((entry) => input.watched[keyOf(entry)] === undefined);

  for (const [position, entry] of ahead.entries()) {
    const file = preferredCopy(entry.files);
    const isOnDisc =
      !file && isOut(entry.airDate, input.today) && (input.isOnDisc?.(entry) ?? false);
    if (!file && !isOnDisc) continue;
    const previous = last === null ? null : order[last.position]!;
    const found = {
      episode: { season: entry.season, episode: entry.episode },
      gaps: gapsBetween(previous, entry, ahead.slice(0, position), input.watched),
      started: last !== null,
    };
    return file ? { state: "play", fileId: file.id, ...found } : { state: "on-disc", ...found };
  }

  // A file that disappeared from the disk is proof that its episode exists.
  const out = ahead.find((entry) =>
    entry.airDate === null ? entry.files.length > 0 : isOut(entry.airDate, input.today),
  );
  if (out)
    return { state: "not-in-library", episode: { season: out.season, episode: out.episode } };
  const upcoming = ahead[0];
  if (upcoming)
    return {
      state: "upcoming",
      episode: { season: upcoming.season, episode: upcoming.episode },
      airDate: upcoming.airDate,
    };
  return { state: "finished" };
}

export interface LateEpisode {
  episode: EpisodeNumber;
  fileId: string;
  /** When its first video came. */
  at: number;
}

/**
 * Episodes that came into the library after a later one had been watched, so the person could not
 * have watched them in their place. One that was here and was skipped is not among them.
 */
export function lateEpisodes(input: {
  files: readonly EpisodeFile[];
  /** As for nextEpisode. */
  watched: Readonly<Record<string, number>>;
  /** ProfileItem.passedEpisodes of the series. */
  passed?: Readonly<Record<string, number>>;
}): LateEpisode[] {
  const seen = Object.entries(input.watched).flatMap(([key, at]) => {
    const [, season, episode] = /^s(\d+)e(\d+)$/.exec(key) ?? [];
    return Number(season) > 0 ? [{ season: Number(season), episode: Number(episode), at }] : [];
  });
  const held = new Map<string, { episode: EpisodeNumber; files: EpisodeFile[] }>();
  for (const file of input.files)
    for (const episode of episodesOf(file)) {
      const key = keyOf(episode);
      if (episode.season === 0 || input.watched[key] !== undefined) continue;
      const known = held.get(key) ?? { episode, files: [] };
      known.files.push(file);
      held.set(key, known);
    }
  const given = new Set<string>();
  return [...held]
    .toSorted(([, a], [, b]) => compare(a.episode, b.episode))
    .flatMap(([key, { episode, files }]) => {
      const file = preferredCopy(files);
      // A better copy of an episode that was here before is no news, also when the old one is gone.
      const at = Math.min(...files.map(({ addedAt }) => addedAt));
      const isLate = seen.some((other) => compare(other, episode) > 0 && other.at < at);
      if (!file || !isLate || input.passed?.[key] !== undefined || given.has(file.id)) return [];
      given.add(file.id);
      return [{ episode, fileId: file.id, at }];
    });
}

/**
 * Everything missing between two episodes: the ones known to exist, plus jumps
 * in the numbering, which are all there is to go by before a series is looked up.
 */
function gapsBetween(
  previous: EpisodeNumber | null,
  next: Known,
  skipped: readonly Known[],
  watched: Readonly<Record<string, number>>,
): Gap[] {
  const gaps: Gap[] = skipped.map(({ season, episode }) => ({ season, episode }));
  // With a list, a jump in the numbering is how the series is numbered.
  if (next.listed) return gaps;
  const has = (season: number, episode: number) =>
    gaps.some((gap) => gap.season === season && gap.episode === episode);

  const sameSeason = previous?.season === next.season;
  if (!sameSeason) {
    // Between seasons 1 and 1.5, or 1.5 and 2, there is none.
    for (
      let season = Math.floor(seasonNumber(previous?.season ?? 0)) + 1;
      season < seasonNumber(next.season);
      season++
    )
      if (!gaps.some((gap) => gap.season === season)) gaps.push({ season, episode: null });
  }
  for (let episode = sameSeason ? previous.episode + 1 : 1; episode < next.episode; episode++) {
    const isWatched = watched[keyOf({ season: next.season, episode })] !== undefined;
    if (!isWatched && !has(next.season, episode)) gaps.push({ season: next.season, episode });
  }
  return gaps.toSorted(
    (a, b) =>
      seasonNumber(a.season) - seasonNumber(b.season) || (a.episode ?? 0) - (b.episode ?? 0),
  );
}
