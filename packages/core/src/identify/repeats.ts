/**
 * Later looks at earlier episodes, such as "The Mill Revisited". Some folders have them as a show of
 * their own, "Mills Revisited", with its own seasons and numbers, while the sources list them among
 * the episodes of "Mills". The names, the years and the order then tell which episode each video is.
 */
import type { EpisodeInfo } from "../format.ts";
import { episodeKey } from "../releases.ts";
import type { EpisodeNumber } from "../viewing.ts";
import { episodeNumbersIn, normalizeName, splitPath } from "./names.ts";

/** A later look at an earlier episode, which has the same name with one of these words. */
export const LATER = /(?<!\p{L})(?:revisit(?:ed|ing|s)?|updated?)(?!\p{L})/iu;

/** "Mills" for "Mills Revisited", and null for any other name. */
export const showOfRepeats = (name: string): string | null =>
  /^(.*[\p{L}\p{N}])[^\p{L}\p{N}]+revisit(?:ed|s)$/iu.exec(name.trim())?.[1] ?? null;

/** Whether a video is numbered among the repeats only. `shows` are as `showsFrom` gives them. */
export function isAmongRepeats(path: string, shows: readonly string[]): boolean {
  const { folders, stem } = splitPath(path);
  const before = stem.slice(0, episodeNumbersIn(path)?.index ?? 0);
  return [before, ...folders].some((name) => {
    const show = showOfRepeats(normalizeName(name))?.replace(/s$/, "");
    return show !== undefined && shows.includes(show);
  });
}

const YEARS_OF_SEASON = /[([]((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)?\d{2}))?[)\]]$/;
/** The years in the name of the folder: "Series 5 (2005-07)". */
function yearsOf(path: string): [first: number, last: number] | null {
  const found = YEARS_OF_SEASON.exec(splitPath(path).folders.at(-1)?.trim() ?? "");
  if (!found) return null;
  const first = Number(found[1]);
  const last = found[2] ? Number(found[1]!.slice(0, 4 - found[2].length) + found[2]) : first;
  return [first, last];
}

/** An episode whose name has something in common with that of a video. */
export interface Likeness {
  at: EpisodeNumber;
  /** The names are the same one, or nearly. */
  isStrong: boolean;
  /** One of them is the whole name or a whole part of the other, such as the place. */
  isTitle: boolean;
  isTouching: boolean;
  score: number;
}

export interface Repeat {
  id: string;
  path: string;
  /** In the file name, where only the repeats are counted. */
  season: number;
  episode: number;
  /** The episode that a person chose. */
  known: EpisodeNumber | null;
}

/** The longest row of anchors that are in the same order in both places. */
function inOrder<T extends { n: number; to: number }>(anchors: T[]): T[] {
  const rows: T[][] = [];
  for (const one of anchors) {
    const before = rows
      .filter((row) => row.at(-1)!.to <= one.to)
      .reduce<T[]>((best, row) => (row.length > best.length ? row : best), []);
    rows.push([...before, one]);
  }
  return rows.reduce<T[]>((best, row) => (row.length > best.length ? row : best), []);
}

/** The episode of each repeat by ID, and whether its name says so. Those that fit none are left out. */
export function placeRepeats(
  videos: readonly Repeat[],
  episodes: readonly EpisodeInfo[],
  likenessesOf: (path: string) => Likeness[],
): Map<string, { at: EpisodeNumber; isSure: boolean }> {
  // Both are in the order in which they came out.
  const listed = episodes
    .filter(({ season }) => season > 0)
    .toSorted((a, b) => a.season - b.season || a.episode - b.episode)
    .map((one) => ({ ...one, isLater: LATER.test(one.name ?? "") }));
  const indexes = new Map(listed.map((one, i) => [episodeKey(one), i]));
  const yearAt = (i: number) => Number(listed[i]!.airDate?.slice(0, 4) ?? 0);

  // Copies of one video share a place.
  const byNumber = new Map<string, Repeat[]>();
  for (const video of videos)
    byNumber.set(episodeKey(video), [...(byNumber.get(episodeKey(video)) ?? []), video]);
  const rows = [...byNumber.values()]
    .toSorted(([a], [b]) => a!.season - b!.season || a!.episode - b!.episode)
    .map((copies, n) => {
      const { path } = copies[0]!;
      const like = likenessesOf(path).flatMap((one) => {
        const to = indexes.get(episodeKey(one.at));
        return to === undefined ? [] : [{ ...one, to }];
      });
      return { n, copies, years: yearsOf(path), like };
    });
  type Row = (typeof rows)[number];
  type Like = Row["like"][number];

  const found = new Map<number, { to: number; isSure: boolean }>();
  const taken = new Set<number>();
  const put = ({ n }: Row, to: number, isSure: boolean) => {
    found.set(n, { to, isSure });
    taken.add(to);
  };
  const fitsYears = ({ years }: Row, to: number) =>
    !years || yearAt(to) === 0 || (yearAt(to) >= years[0] && yearAt(to) <= years[1]);
  const only = (some: Like[]): Like | undefined => {
    const titled = some.filter((one) => one.isTitle);
    const best = (titled.length > 0 ? titled : some).toSorted((a, b) => b.score - a.score);
    return best.length === 1 || (best[0] && best[0].score > best[1]!.score) ? best[0] : undefined;
  };
  /** Between which episodes a row must be, by those around it. */
  let anchors: { n: number; to: number }[] = [];
  const boundsOf = (n: number): [after: number, before: number] => [
    anchors.findLast((one) => one.n < n)?.to ?? -1,
    anchors.find((one) => one.n > n)?.to ?? listed.length,
  ];
  const anchor = () => {
    anchors = inOrder(rows.flatMap(({ n }) => (found.has(n) ? [{ n, to: found.get(n)!.to }] : [])));
    const isAnchor = new Set(anchors.map(({ n }) => n));
    // Without a year, a name that leads out of the order is more likely that of another episode.
    for (const { n, years, copies } of rows) {
      const one = found.get(n);
      if (!one || years || isAnchor.has(n) || copies.some(({ known }) => known)) continue;
      found.delete(n);
      taken.delete(one.to);
    }
  };
  const open = () => rows.filter(({ n }) => !found.has(n));
  /** Places every row that `choose` finds something for, then sees what that says about the rest. */
  const place = (isSure: (row: Row) => boolean, choose: (row: Row) => number | undefined) => {
    const chosen = open().flatMap((row) => {
      const to = choose(row);
      return to === undefined ? [] : [{ row, to }];
    });
    // What two of them want says nothing about either.
    for (const { row, to } of chosen)
      if (chosen.filter((other) => other.to === to).length === 1) put(row, to, isSure(row));
    anchor();
  };
  const isFree = (row: Row, to: number) => {
    const [after, before] = boundsOf(row.n);
    return to > after && to < before && !taken.has(to) && fitsYears(row, to);
  };

  place(
    () => true,
    ({ copies }) => {
      const known = copies.find((one) => one.known)?.known;
      return known ? indexes.get(episodeKey(known)) : undefined;
    },
  );
  // First the names that only one repeat has, which tell where the others can be.
  place(
    () => true,
    (row) => {
      const strong = row.like.filter(
        ({ to, isStrong }) => isStrong && listed[to]!.isLater && fitsYears(row, to),
      );
      return strong.length === 1 && !taken.has(strong[0]!.to) ? strong[0]!.to : undefined;
    },
  );
  const amongFree = (row: Row, fits: (one: Like) => boolean, may = isFree) =>
    only(row.like.filter((one) => may(row, one.to) && fits(one)))?.to;
  place(
    () => true,
    (row) => amongFree(row, ({ to, isStrong }) => listed[to]!.isLater && isStrong),
  );
  // With the right year, a part such as the place is enough.
  place(
    ({ years }) => years !== null,
    (row) => amongFree(row, ({ to, isTouching }) => listed[to]!.isLater && isTouching),
  );
  // The list does not say of every repeat that it is one.
  place(
    ({ years }) => years !== null,
    (row) => amongFree(row, ({ to, isTitle }) => !listed[to]!.isLater && isTitle),
  );
  // Some lists have a few in another order. Then the year has to be known.
  const isOfYear = (row: Row, to: number) =>
    row.years !== null && !taken.has(to) && fitsYears(row, to);
  place(
    () => true,
    (row) => amongFree(row, ({ to, isTouching }) => listed[to]!.isLater && isTouching, isOfYear),
  );
  place(
    () => false,
    (row) => amongFree(row, ({ isTouching }) => isTouching, isOfYear),
  );
  // What is left between two others, or of some years, when it is as many in both places.
  const fillGaps = (may: typeof isFree, keyOf: (row: Row) => string) => {
    for (const row of open()) {
      if (found.has(row.n)) continue;
      const gap = open().filter((other) => keyOf(other) === keyOf(row));
      const free = listed.flatMap((one, to) => (one.isLater && may(row, to) ? [to] : []));
      if (gap.length !== free.length) continue;
      for (const [i, one] of gap.entries()) put(one, free[i]!, false);
    }
  };
  fillGaps(isFree, ({ n, years }) => [...boundsOf(n), ...(years ?? [])].join());
  fillGaps(isOfYear, ({ years }) => (years ?? []).join());
  return new Map(
    rows.flatMap(({ n, copies }) => {
      const one = found.get(n);
      if (!one) return [];
      const { season, episode } = listed[one.to]!;
      return copies.map(({ id }) => [id, { at: { season, episode }, isSure: one.isSure }] as const);
    }),
  );
}
