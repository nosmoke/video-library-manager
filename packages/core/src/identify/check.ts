/**
 * Looks up answers and checks the results against what the names and the scan
 * say. For TMDB only plain code does this, because its content must never be
 * sent to Claude. Claude checks what TVmaze finds, too.
 */
import type { EpisodeInfo, ReviewReason, TitleKind } from "../format.ts";
import type { Answer, QuestionItem } from "./claude.ts";
import { normalizeName, parseEpisode } from "./names.ts";
import {
  chooseMatch,
  tmdbKeyOf,
  type Match,
  type Candidate,
  type TitleDetails,
  type Tmdb,
  type TmdbDetails,
  type TmdbRef,
  type TmdbType,
} from "./tmdb.ts";
import { showCandidate, type Tvmaze, type TvmazeDetails, type TvmazeShow } from "./tvmaze.ts";

export interface Sources {
  tmdb: Pick<Tmdb, "search" | "details" | "episodes" | "findSeries">;
  tvmaze: Pick<Tvmaze, "search" | "details" | "lookup">;
}

export interface Found {
  /** Null when nothing fits. */
  details: TitleDetails | null;
  /** Why a person should confirm it; null when it is clear. */
  doubt: ReviewReason | null;
  /** The running time or the episode numbers agree too, and not only the name. */
  confirmed: boolean;
  /** What TVmaze has under this name, the best first, for Claude to choose from. */
  shows?: TvmazeShow[];
}

const NOTHING: Found = { details: null, doubt: "not-found", confirmed: false };

const TYPES: Partial<Record<TitleKind, TmdbType>> = {
  movie: "movie",
  series: "tv",
  short: "movie",
  "stand-up": "movie",
};

/** Everything else is often missing from the sources, so not finding it means nothing. */
export const mustMatch = (answer: Answer): boolean =>
  answer.kind === "movie" || answer.kind === "series";

/** A copy that is one part of several is naturally shorter. */
const PART = /(?:^|[^a-z])(?:cd|dis[ck]|dvd|part|pt)[ ._-]?\d(?!\d)/i;

type Fit = "good" | "unknown" | "bad";

/** Other cuts and television speed change the length, but not by this much. */
function lengthFit(item: QuestionItem, answer: Answer, details: TitleDetails): Fit {
  const [file] = item.files;
  const seconds = file?.durationSeconds;
  if (
    answer.role !== "main" ||
    details.ref?.type !== "movie" ||
    !seconds ||
    !details.runtimeMinutes
  )
    return "unknown";
  const ratio = seconds / 60 / details.runtimeMinutes;
  if (ratio >= 0.94 && ratio <= 1.06) return "good";
  if (ratio < 0.75) return PART.test(file.path) ? "unknown" : "bad";
  return ratio > (answer.edition ? 1.7 : 1.4) ? "bad" : "unknown";
}

export interface FileNumbers {
  season: number | null;
  episode: number | null;
}

function numbersOf(item: QuestionItem, answer: Answer): FileNumbers[] {
  if (answer.role !== "main") return [];
  return item.files.map((file) => {
    const { season = null, episode = null } = parseEpisode(file.path) ?? answer;
    return { season, episode };
  });
}

/** Most of the files must exist; a few may be new or numbered in another way. */
function episodesFit(numbers: FileNumbers[], { episodeCounts }: TitleDetails): Fit {
  // Specials are numbered differently everywhere.
  const numbered = numbers.filter(({ season, episode }) => season && episode);
  if (numbered.length === 0 || episodeCounts.size === 0) return "unknown";
  const existing = numbered.filter(
    ({ season, episode }) => episode! <= (episodeCounts.get(season!) ?? 0),
  );
  if (existing.length === numbered.length) return "good";
  return existing.length * 2 >= numbered.length ? "unknown" : "bad";
}

function namesOf(answer: Answer): string[] {
  const names = [answer.title, ...(answer.originalTitle ? [answer.originalTitle] : [])];
  if (answer.kind === "stand-up" && answer.performer)
    names.unshift(`${answer.performer}: ${answer.title}`);
  return names;
}

/** One place to look. TVmaze knows neither movies nor the year of a search. */
interface Source {
  search(type: TmdbType, name: string, year?: number): Promise<Candidate[]>;
  details(ref: TmdbRef): Promise<TitleDetails | null>;
}

/** Looks up an answer. The year is only a hint, because Claude can be wrong about it. */
async function findIn(
  source: Source,
  type: TmdbType,
  item: QuestionItem,
  answer: Answer,
): Promise<Found> {
  const names = namesOf(answer);
  const numbers = numbersOf(item, answer);
  const wanted = new Set(names.map(normalizeName).filter(Boolean));

  const check = async (match: Match): Promise<Found> => {
    const all = (
      await Promise.all(match.candidates.map((candidate) => source.details(candidate)))
    ).filter((details) => details !== null);
    const named =
      match.doubt === "other-name"
        ? all.filter((details) => details.names.some((name) => wanted.has(normalizeName(name))))
        : all;
    const judged = named.map((details) => {
      const fits = [
        lengthFit(item, answer, details),
        type === "tv" ? episodesFit(numbers, details) : "unknown",
      ];
      return { details, good: fits.includes("good"), bad: fits.includes("bad") };
    });
    const good = judged.filter((one) => one.good);
    const possible = judged.filter((one) => !one.bad);
    const best = good[0] ?? possible[0] ?? judged[0];
    if (!best) return NOTHING;
    let doubt: ReviewReason | null = null;
    if (best.bad) doubt = type === "tv" ? "episodes" : "length";
    else if (match.doubt === "year") doubt = "year";
    else if (judged.length > 1 && good.length !== 1) doubt = "several";
    return { details: best.details, doubt, confirmed: best.good && doubt === null };
  };

  const year = answer.year ?? null;
  const checked = new Set<string>();
  let weak: Found = NOTHING;
  for (const name of names) {
    for (const searchYear of year === null ? [undefined] : [year, undefined]) {
      const results = await source.search(type, name, searchYear);
      for (const match of chooseMatch(results, names, year)) {
        const key = [match.doubt, ...match.candidates.map(tmdbKeyOf)].join();
        if (checked.has(key)) continue;
        checked.add(key);
        const found = await check(match);
        if (found.doubt === null) return found;
        // A clearer weak match is better than one with the wrong year.
        if (!weak.details || (weak.doubt === "year" && found.details)) weak = found;
      }
    }
  }
  return weak;
}

/** A show from TVmaze, with TMDB's age rating and whatever else TVmaze does not know. */
const fillGaps = (show: TvmazeDetails, tmdb: TmdbDetails | null): TitleDetails => ({
  ...show,
  ...(tmdb && {
    ref: tmdb.ref,
    posterPath: tmdb.posterPath,
    originalName: tmdb.originalName ?? show.originalName,
    englishName: show.englishName === show.name ? tmdb.englishName : show.englishName,
    language: show.language ?? tmdb.language,
    year: show.year ?? tmdb.year,
    genres: show.genres.length > 0 ? show.genres : tmdb.genres,
    overview: show.overview ?? tmdb.overview,
    minimumAge: tmdb.minimumAge,
    ratingLabel: tmdb.ratingLabel,
    names: [...show.names, ...tmdb.names],
  }),
});

const FITS: Fit[] = ["bad", "unknown", "good"];

/** One show as both sources know it. TMDB is used alone if only its numbers fit the files. */
const combine = (
  show: TvmazeDetails,
  tmdb: TmdbDetails | null,
  numbers: FileNumbers[],
): TitleDetails =>
  tmdb && FITS.indexOf(episodesFit(numbers, tmdb)) > FITS.indexOf(episodesFit(numbers, show))
    ? tmdb
    : fillGaps(show, tmdb);

async function withTmdb(
  { tmdb }: Sources,
  show: TvmazeDetails,
  numbers: FileNumbers[],
  country: string,
): Promise<TitleDetails> {
  const ref = await tmdb.findSeries(show.external);
  return combine(show, ref && (await tmdb.details(ref, country)), numbers);
}

async function withTvmaze(
  { tvmaze }: Sources,
  details: TmdbDetails,
  numbers: FileNumbers[],
): Promise<TitleDetails> {
  const id = await tvmaze.lookup(details.external);
  const show = id === null ? null : await tvmaze.details(id);
  return show ? combine(show, details, numbers) : details;
}

function judge(details: TitleDetails, numbers: FileNumbers[]): Found {
  const fit = episodesFit(numbers, details);
  return { details, doubt: fit === "bad" ? "episodes" : null, confirmed: fit === "good" };
}

const MOST_SHOWS = 5;

/** Looks up a series in TVmaze, and in TMDB when nothing there clearly fits. */
async function findShow(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  country: string,
): Promise<Found> {
  const { tmdb, tvmaze } = sources;
  const numbers = numbersOf(item, answer);
  const mine = await findIn(
    {
      search: async (_, name) => (await tvmaze.search(name)).map(showCandidate),
      details: ({ id }) => tvmaze.details(id),
    },
    "tv",
    item,
    answer,
  );
  let found = mine;
  if (mine.doubt === null) {
    const details = await withTmdb(sources, mine.details as TvmazeDetails, numbers, country);
    found = { ...mine, details, confirmed: mine.confirmed || judge(details, numbers).confirmed };
  } else {
    const theirs = await findIn(
      { search: tmdb.search, details: (ref) => tmdb.details(ref, country) },
      "tv",
      item,
      answer,
    );
    if (theirs.details && (theirs.doubt === null || !mine.details))
      found = {
        ...theirs,
        details: await withTvmaze(sources, theirs.details as TmdbDetails, numbers),
      };
    else if (mine.details)
      found = {
        ...mine,
        details: await withTmdb(sources, mine.details as TvmazeDetails, numbers, country),
      };
  }
  // Asked before, so this makes no new requests.
  const all = (await Promise.all(namesOf(answer).map((name) => tvmaze.search(name)))).flat();
  const best = found.details?.tvmaze?.id;
  const shows = [...new Map(all.map((show) => [show.id, show])).values()]
    .toSorted((a, b) => Number(b.id === best) - Number(a.id === best))
    .slice(0, MOST_SHOWS);
  return { ...found, shows };
}

/** Looks up an answer where its kind of title is known best. */
export async function findTitle(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  country: string,
): Promise<Found> {
  const type = TYPES[answer.kind];
  if (!type) return NOTHING;
  const { tmdb } = sources;
  const find = (wanted: TmdbType) =>
    wanted === "tv"
      ? findShow(sources, item, answer, country)
      : findIn(
          { search: tmdb.search, details: (ref) => tmdb.details(ref, country) },
          wanted,
          item,
          answer,
        );
  const found = await find(type);
  // From a trailer's name it is hard to tell a movie from a series.
  if (answer.role === "main" || found.doubt === null) return found;
  const other = await find(type === "tv" ? "movie" : "tv");
  return other.doubt === null || (!found.details && other.details) ? other : found;
}

/** The show that Claude chose from the ones TVmaze found. */
export async function chosenShow(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  id: number,
  country: string,
): Promise<Found> {
  const show = await sources.tvmaze.details(id);
  if (!show) return NOTHING;
  const numbers = numbersOf(item, answer);
  return judge(await withTmdb(sources, show, numbers, country), numbers);
}

/** Where a title in the library came from. */
export interface TitleRefs {
  tmdb: TmdbRef | null;
  tvmaze: { id: number | null } | null;
}

/**
 * Fetches a title again. A series that is only linked to TMDB moves to TVmaze,
 * unless only TMDB's numbers fit its files. Null when no source has it now.
 */
export async function fetchAgain(
  sources: Sources,
  { tmdb: ref, tvmaze }: TitleRefs,
  numbers: FileNumbers[],
  country: string,
): Promise<TitleDetails | null> {
  const show = tvmaze?.id ? await sources.tvmaze.details(tvmaze.id) : null;
  if (show && !ref) return withTmdb(sources, show, [], country);
  const details = ref && (await sources.tmdb.details(ref, country));
  if (show) return fillGaps(show, details);
  return details && details.ref.type === "tv" ? withTvmaze(sources, details, numbers) : details;
}

/** The episodes of a series; null for anything else. */
export async function episodesFor(
  { tmdb }: Sources,
  { ref, episodes, seasons }: TitleDetails,
): Promise<EpisodeInfo[] | null> {
  if (episodes) return episodes;
  return ref?.type === "tv" ? tmdb.episodes(ref.id, seasons) : null;
}

/** Whether Claude should look at the names again. */
export const deservesRetry = (answer: Answer, found: Found): boolean =>
  mustMatch(answer) &&
  answer.confidence > 0 &&
  ["not-found", "length", "episodes"].includes(found.doubt ?? "");

/** Claude checks every series against what TVmaze has under its name. */
export const deservesCheck = (answer: Answer, found: Found): boolean =>
  answer.confidence > 0 && Boolean(found.shows?.length);

export const isSameTitle = (a: Answer, b: Answer): boolean =>
  a.kind === b.kind &&
  a.year === b.year &&
  normalizeName(a.title) === normalizeName(b.title) &&
  normalizeName(a.originalTitle ?? "") === normalizeName(b.originalTitle ?? "");

/**
 * Chooses between the first and the second answer. Asked again, Claude can name
 * another title that merely exists, so the length or the episodes must agree
 * before that is accepted without a person.
 */
export function betterOf(
  first: { answer: Answer; found: Found },
  second: { answer: Answer; found: Found },
): { answer: Answer; found: Found } {
  const { answer, found } = second;
  if (found.confirmed) return second;
  // A first match that is only odd in its length is no worse than a new guess.
  if (first.found.details || !found.details) return first;
  return { answer, found: { ...found, doubt: "second-guess" } };
}

/**
 * Applies what Claude said about TVmaze's shows. The second `found` is the show
 * it named, or null when it named none of them. `isSame` is true when it named
 * the one that was found.
 */
export function afterCheck(
  first: { answer: Answer; found: Found },
  second: { answer: Answer; found: Found | null },
  isSame: boolean,
): { answer: Answer; found: Found } {
  const { answer, found } = first;
  if (isSame) {
    // It is the right show although the name or the year left a doubt. The numbers still count.
    const isSettled = found.doubt === "several" || found.doubt === "year";
    return {
      answer: { ...answer, confidence: second.answer.confidence },
      found: isSettled ? { ...found, doubt: null } : found,
    };
  }
  if (second.found?.details && (second.found.doubt === null || found.doubt !== null))
    return { answer: { ...second.answer, kind: "series" }, found: second.found };
  return found.doubt === null ? { answer, found: { ...found, doubt: "disagreed" } } : first;
}
