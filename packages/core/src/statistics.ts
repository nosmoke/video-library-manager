/**
 * What a profile watched in a year, or in all of them, worked out from its history. Only time that
 * was really played counts as time, so what was skipped or marked by hand adds none.
 */
import { kindLabel } from "./browse.ts";
import type { FileEntry, TitleEntry } from "./compact-index.ts";
import { isExtra, type HistoryEntry } from "./format.ts";
import { episodesOf } from "./viewing.ts";
import { watchKey } from "./ids.ts";

export interface Span {
  /** Both in milliseconds. The end is not in it. */
  from: number;
  to: number;
}

/** A calendar year where the person is, or all time. */
export const spanOf = (year: number | null): Span =>
  year === null
    ? { from: 0, to: Number.MAX_SAFE_INTEGER }
    : { from: new Date(year, 0).getTime(), to: new Date(year + 1, 0).getTime() };

/** The rest of a video that was begun shortly before the year is needed to tell if it was finished. */
export const LEAD_MS = 30 * 24 * 60 * 60_000;

export interface Counted {
  name: string;
  seconds: number;
  /** How many titles. */
  titles: number;
}

export interface TitleTime {
  id: string;
  seconds: number;
  /** Episodes that were finished. */
  episodes: number;
}

export interface Statistics {
  seconds: number;
  /** Different ones, however often each was watched. */
  movies: number;
  episodes: number;
  others: number;
  /** Videos that were only marked by hand. */
  byHand: number;
  /** Days on which something was played. */
  days: number;
  busiest: { at: number; seconds: number } | null;
  /** By month from January, or with all years, by year from the first. */
  periods: { from: number; seconds: number }[];
  kinds: Counted[];
  genres: Counted[];
  actors: Counted[];
  directors: Counted[];
  titles: TitleTime[];
}

/** Of a video, this much must really have been played before it counts as finished. */
const PLAYED_SHARE = 0.5;
/** A shorter look at a title says nothing about what a person likes. */
const LEAST_SECONDS = 5 * 60;

const dayOf = (time: number) => new Date(time).setHours(0, 0, 0, 0);

function add(map: Map<string, Counted>, name: string, seconds: number): void {
  const old = map.get(name) ?? { name, seconds: 0, titles: 0 };
  map.set(name, { name, seconds: old.seconds + seconds, titles: old.titles + 1 });
}

const byTime = (a: Counted, b: Counted) =>
  b.seconds - a.seconds || a.name.localeCompare(b.name, "en");
/** A long series would otherwise put its whole cast above everybody else. */
const byTitles = (a: Counted, b: Counted) => b.titles - a.titles || byTime(a, b);

/** `viewings` are those of the span, and may begin LEAD_MS earlier. */
export function statisticsOf(
  viewings: readonly HistoryEntry[],
  library: {
    titles: ReadonlyMap<string, TitleEntry>;
    files: ReadonlyMap<string, FileEntry>;
  },
  year: number | null,
  watchedThreshold: number,
): Statistics {
  const { from, to } = spanOf(year);
  const days = new Map<number, number>();
  const periods = new Map<number, number>();
  const titles = new Map<string, TitleTime>();
  /** Each video by its title and key, in whichever copy. */
  const videos = new Map<
    string,
    { titleId: string | null; file?: FileEntry; key: string; played: number; reached: boolean; byHand: boolean }
  >(); // prettier-ignore
  let seconds = 0;

  for (const entry of viewings) {
    if (entry.startedAt >= to) continue;
    const file = entry.fileId === null ? undefined : library.files.get(entry.fileId);
    // It may have moved to another title since.
    const titleId = file?.titleId ?? entry.titleId;
    // Without MPC, a pause counts too, but never for more than the whole video.
    const played = Math.min(entry.watchedSeconds ?? 0, file?.durationSeconds || Infinity);
    const isInside = entry.startedAt >= from;

    const id = `${titleId ?? `file ${entry.fileId}`} ${entry.watchKey}`;
    const video = videos.get(id) ?? {
      titleId,
      key: entry.watchKey,
      played: 0,
      reached: false,
      byHand: false,
    };
    video.played += played;
    if (file) video.file = file;
    if (isInside && entry.watchedSeconds === null) video.byHand = true;
    else if (isInside && entry.completed) video.reached = true;
    videos.set(id, video);
    if (!isInside || played <= 0) continue;

    seconds += played;
    const day = dayOf(entry.startedAt);
    days.set(day, (days.get(day) ?? 0) + played);
    const date = new Date(entry.startedAt);
    const period = new Date(date.getFullYear(), year === null ? 0 : date.getMonth()).getTime();
    periods.set(period, (periods.get(period) ?? 0) + played);
    if (titleId !== null) {
      const title = titles.get(titleId) ?? { id: titleId, seconds: 0, episodes: 0 };
      title.seconds += played;
      titles.set(titleId, title);
    }
  }

  let [movies, episodes, others, byHand] = [0, 0, 0, 0];
  const finished = new Set<string>();
  const finishedEpisodes = new Set<string>();
  for (const { titleId, file, key, played, reached, ...video } of videos.values()) {
    if (file && isExtra(file.role)) continue;
    const least = (file?.durationSeconds ?? 0) * Math.min(PLAYED_SHARE, watchedThreshold);
    if (!reached || played <= 0 || played < least) {
      if (video.byHand) byHand++;
      continue;
    }
    const title = titleId === null ? undefined : library.titles.get(titleId);
    if (titleId !== null) finished.add(titleId);
    if (title?.kind === "series" || /^s\d/.test(key)) {
      const keys = file ? episodesOf(file).map((one) => watchKey({ type: "episode", ...one })) : [];
      for (const one of keys.length > 0 ? keys : [key]) {
        const id = `${titleId} ${one}`;
        if (finishedEpisodes.has(id)) continue;
        finishedEpisodes.add(id);
        episodes++;
        const time = titleId === null ? undefined : titles.get(titleId);
        if (time) time.episodes++;
      }
    } else if (title?.kind === "movie" && !title.isConcert && !title.isMusical) movies++;
    else others++;
  }

  const [kinds, genres, actors, directors] = Array.from(
    { length: 4 },
    () => new Map<string, Counted>(),
  ) as [Map<string, Counted>, Map<string, Counted>, Map<string, Counted>, Map<string, Counted>];
  const liked = [...titles.values()].filter(
    (title) => title.seconds >= LEAST_SECONDS || finished.has(title.id),
  );
  let known = 0;
  for (const { id, seconds: time } of titles.values()) {
    const title = library.titles.get(id);
    if (!title) continue;
    known += time;
    add(kinds, kindLabel(title)!, time);
    for (const genre of new Set(title.genres)) add(genres, genre, time);
  }
  // Everything has a kind, or the parts would not add up to the time above.
  if (seconds - known >= 1) add(kinds, "Not identified", seconds - known);
  for (const { id, seconds: time } of liked) {
    const people = library.titles.get(id)?.people;
    for (const name of new Set(people?.actors)) add(actors, name, time);
    for (const name of new Set(people?.directors)) add(directors, name, time);
  }

  const busiest = [...days].toSorted(([, a], [, b]) => b - a)[0];
  return {
    seconds,
    movies,
    episodes,
    others,
    byHand,
    days: days.size,
    busiest: busiest ? { at: busiest[0], seconds: busiest[1] } : null,
    periods: allPeriods(periods, year),
    kinds: [...kinds.values()].toSorted(byTime),
    genres: [...genres.values()].toSorted(byTime),
    actors: [...actors.values()].toSorted(byTitles),
    directors: [...directors.values()].toSorted(byTitles),
    titles: liked.toSorted((a, b) => b.seconds - a.seconds),
  };
}

/** Also those without anything, so that a gap shows as one. */
function allPeriods(found: ReadonlyMap<number, number>, year: number | null) {
  const of = (from: number) => ({ from, seconds: found.get(from) ?? 0 });
  if (year !== null)
    return Array.from({ length: 12 }, (_, month) => of(new Date(year, month).getTime()));
  if (found.size === 0) return [];
  const years = [...found.keys()].map((time) => new Date(time).getFullYear());
  const first = Math.min(...years);
  return Array.from({ length: Math.max(...years) - first + 1 }, (_, index) =>
    of(new Date(first + index, 0).getTime()),
  );
}
