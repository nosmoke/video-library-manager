/**
 * Which episodes and movies exist, which of them are missing here, and which come later. What is
 * out depends on the day, so the library keeps dates, and the comparison is made when shown.
 */
import type { Item } from "./catalog.ts";
import type { FileEntry } from "./compact-index.ts";
import type { EpisodeInfo } from "./format.ts";
import { episodesOf, type EpisodeNumber } from "./viewing.ts";

const DAY = 24 * 60 * 60 * 1000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
export const daysAfter = (day: string, days: number): string =>
  dayOf(Date.parse(`${day}T00:00:00Z`) + days * DAY);

/** Episodes older than this lose their date in the outline, which keeps it short. */
const DATED_DAYS = 60;

/**
 * After this long without a new date, a season is over. Its other episodes without a date came out
 * on days that nobody noted, and a new season would have another number.
 */
const SEASON_OVER_DAYS = 365;

/** The day that something comes out, "past" for long ago, or null when no day is known. */
export type ReleaseDate = string | null;
const PAST = "past";
export const isOut = (date: ReleaseDate, today: string): boolean =>
  date === PAST || (date !== null && date <= today);

export interface KnownEpisode extends EpisodeNumber {
  date: ReleaseDate;
}

const inOrder = (a: EpisodeNumber, b: EpisodeNumber) =>
  a.season - b.season || a.episode - b.episode;

/**
 * All episodes of a series in short, without the specials: "1x1-10" for ten that are out,
 * "2x3 2026-12-30" for one with a date, and "2x4-6 ?" for three without one.
 */
export function episodeOutline(
  episodes: readonly Pick<EpisodeInfo, "season" | "episode" | "airDate">[],
  isEnded: boolean,
  now: number,
): string[] {
  const [today, dated] = [dayOf(now), dayOf(now - DATED_DAYS * DAY)];
  const regular = episodes.filter(({ season }) => season > 0).toSorted(inOrder);
  const lastOut = regular.findLastIndex(({ airDate }) => airDate !== null && airDate <= today);
  const newest = new Map<number, string>();
  for (const { season, airDate } of regular)
    if (airDate !== null && airDate > (newest.get(season) ?? "")) newest.set(season, airDate);
  const over = dayOf(now - SEASON_OVER_DAYS * DAY);
  const isOver = (season: number) => (newest.get(season) ?? today) < over;
  const runs: { season: number; from: number; to: number; mark: string }[] = [];
  for (const [i, { season, episode, airDate }] of regular.entries()) {
    // Sources do not know every old date, and announce new episodes without one.
    const isOld = airDate === null ? isEnded || i < lastOut || isOver(season) : airDate < dated;
    const mark = isOld ? "" : ` ${airDate ?? "?"}`;
    const run = runs.at(-1);
    if (run?.season === season && run.to === episode) continue; // listed twice
    if (run?.season === season && run.to + 1 === episode && run.mark === mark) run.to = episode;
    else runs.push({ season, from: episode, to: episode, mark });
  }
  return runs.map(
    ({ season, from, to, mark }) => `${season}x${from}${to > from ? `-${to}` : ""}${mark}`,
  );
}

/** More than any real season, so that a damaged entry cannot stop the app. */
const MOST_IN_RUN = 10_000;

export function readOutline(outline: readonly string[]): KnownEpisode[] {
  return outline.flatMap((run) => {
    const match = /^(\d+)x(\d+)(?:-(\d+))?(?: (\?|\d{4}-\d{2}-\d{2}))?$/.exec(run);
    if (!match) return [];
    const [season, from] = [Number(match[1]), Number(match[2])];
    const length = Math.min(Number(match[3] ?? from) - from + 1, MOST_IN_RUN);
    const date = match[4] === "?" ? null : (match[4] ?? PAST);
    return Array.from({ length: Math.max(length, 0) }, (_, i) => ({
      season,
      episode: from + i,
      date,
    }));
  });
}

export const episodeKey = ({ season, episode }: EpisodeNumber) => `${season}/${episode}`;

/**
 * The episodes of each title that are on disk. Pass the whole library, because what is ignored
 * or hidden from a profile is not missing.
 */
export function heldEpisodes(
  files: ReadonlyMap<string, FileEntry>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const held = new Map<string, Set<string>>();
  for (const file of files.values()) {
    if (file.titleId === null || file.missing) continue;
    for (const number of episodesOf(file)) {
      const known = held.get(file.titleId);
      if (known) known.add(episodeKey(number));
      else held.set(file.titleId, new Set([episodeKey(number)]));
    }
  }
  return held;
}

export interface SeriesReleases {
  /** Out, and not in the library. */
  missing: KnownEpisode[];
  /** Not out yet, and those without a date last. */
  upcoming: KnownEpisode[];
  /** Every episode that is out, to tell whether a whole season is missing. */
  out: KnownEpisode[];
}

/** Null when nothing is known, or when there is not one episode of it in the library. */
export function seriesReleases(
  outline: readonly string[] | null,
  held: ReadonlySet<string> | undefined,
  today: string,
  /** The seasons that are on DVD or Blu-ray, which are not missing. */
  onDisc: readonly number[] = [],
): SeriesReleases | null {
  if (!outline || !held) return null;
  const known = readOutline(outline);
  const out = known.filter(({ date }) => isOut(date, today));
  return {
    out,
    missing: out.filter(
      (episode) => !held.has(episodeKey(episode)) && !onDisc.includes(episode.season),
    ),
    upcoming: known
      .filter((episode) => !isOut(episode.date, today) && !held.has(episodeKey(episode)))
      .toSorted((a, b) => byDate(a.date, b.date) || inOrder(a, b)),
  };
}

/** Those without a date come last. */
export const byDate = (a: ReleaseDate, b: ReleaseDate): number =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;

/** "S1 E3" and "S1 E5 to E7", for episodes in order. */
export function describeRuns(episodes: readonly EpisodeNumber[]): string[] {
  const parts: string[] = [];
  for (let i = 0; i < episodes.length; i++) {
    const { season, episode: from } = episodes[i]!;
    let to = from;
    while (episodes[i + 1]?.season === season && episodes[i + 1]!.episode === to + 1)
      to = episodes[++i]!.episode;
    parts.push(`S${season} E${from}${to > from ? ` to E${to}` : ""}`);
  }
  return parts;
}

/** "season 2", "seasons 4 to 6", "S1 E3" and "S1 E5 to E7", in order. */
export function describeEpisodes({
  missing,
  out,
}: Pick<SeriesReleases, "missing" | "out">): string[] {
  const count = (episodes: readonly KnownEpisode[]) => {
    const counts = new Map<number, number>();
    for (const { season } of episodes) counts.set(season, (counts.get(season) ?? 0) + 1);
    return counts;
  };
  const [all, gone] = [count(out), count(missing)];
  const isWhole = (season: number) => all.get(season) === gone.get(season);
  const seasons = [...gone.keys()];
  const parts: string[] = [];
  for (let i = 0; i < seasons.length; i++) {
    const season = seasons[i]!;
    if (isWhole(season)) {
      let last = season;
      while (seasons[i + 1] === last + 1 && isWhole(last + 1)) last = seasons[++i]!;
      parts.push(
        last > season
          ? `seasons ${season} ${last === season + 1 ? "and" : "to"} ${last}`
          : `season ${season}`,
      );
      continue;
    }
    parts.push(...describeRuns(missing.filter((each) => each.season === season)));
  }
  return parts;
}

/** One movie of a film series, as TMDB lists it. */
export interface FilmPart {
  /** In TMDB. */
  id: number;
  name: string;
  date: string | null;
  posterPath: string | null;
}

/** All movies of a film series in TMDB. The index holds them under the number of the series. */
export interface FilmList {
  fetchedAt: number;
  parts: FilmPart[];
}

export const packFilms = ({ fetchedAt, parts }: FilmList): string =>
  JSON.stringify([
    Math.floor(fetchedAt / 1000),
    ...parts.map(({ id, name, date, posterPath }) => [id, name, date, posterPath]),
  ]);

export function unpackFilms(packed: string): FilmList {
  const [fetchedAt, ...parts] = JSON.parse(packed) as unknown[];
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    fetchedAt: typeof fetchedAt === "number" ? fetchedAt * 1000 : 0,
    parts: parts.flatMap((part): FilmPart[] => {
      if (!Array.isArray(part)) return [];
      const [id, name, date, posterPath] = part as unknown[];
      return typeof id === "number" && typeof name === "string"
        ? [{ id, name, date: text(date), posterPath: text(posterPath) }]
        : [];
    }),
  };
}

/** A movie of a film series that is not in the library. */
export interface OtherMovie extends FilmPart {
  /** Its page, when there is one: it has a trailer here, or is on a wishlist. */
  item: Item | null;
}
