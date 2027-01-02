/**
 * Looks up answers and checks the results against what the names and the scan
 * say. Claude then checks what this plain code could not settle; see choices.ts.
 */
import { isInLatinLetters } from "../tracks.ts";
import type { EpisodeInfo, People, ReviewReason, TitleKind } from "../format.ts";
import { choiceFromShow, choiceFromTmdb, choiceKeysOf, type Choice } from "./choices.ts";
import type { Answer, QuestionItem } from "./claude.ts";
import { isSplitSeason } from "../split-seasons.ts";
import { normalizeName, parseEpisode } from "./names.ts";
import {
  chooseMatch,
  LookupError,
  tmdbKeyOf,
  type Match,
  type Candidate,
  type TitleDetails,
  type Tmdb,
  type TmdbDetails,
  type TmdbRef,
  type TmdbType,
} from "./tmdb.ts";
import { withOwnOverviews } from "./overviews.ts";
import { LATER, showOfRepeats } from "./repeats.ts";
import { withRevival } from "./revival.ts";
import type { Tvdb } from "./tvdb.ts";
import { showCandidate, type Tvmaze, type TvmazeDetails } from "./tvmaze.ts";

export interface Sources {
  tmdb: Pick<
    Tmdb,
    "search" | "details" | "episodes" | "findSeries" | "films" | "imdbId" | "trailers"
  >;
  tvmaze: Pick<Tvmaze, "search" | "details" | "lookup">;
  /** For the texts of episodes. Left out without a key. */
  tvdb?: Pick<Tvdb, "episodes"> | null;
  /** Whether Claude may see the titles and years that TMDB found. */
  tmdbForClaude: boolean;
}

export interface Found {
  /** Null when nothing fits. */
  details: TitleDetails | null;
  /** Why a person should confirm it; null when it is clear. */
  doubt: ReviewReason | null;
  /** The running time or the episode numbers agree too, and not only the name. */
  confirmed: boolean;
  /** What there is under this name, the best first, for Claude to choose from. */
  choices?: Choice[];
}

export const NOTHING: Found = { details: null, doubt: "not-found", confirmed: false };

const TYPES: Partial<Record<TitleKind, TmdbType>> = {
  movie: "movie",
  series: "tv",
  short: "movie",
  "stand-up": "movie",
};

/** Everything else is often missing from the sources, so not finding it means nothing. */
export const mustMatch = (answer: Answer): boolean =>
  answer.kind === "movie" || (answer.kind === "series" && !answer.web);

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
export function episodesFit(
  numbers: readonly FileNumbers[],
  { episodeCounts }: Pick<TitleDetails, "episodeCounts">,
): Fit {
  // Specials are numbered differently everywhere, and no list has seasons such as 1.5.
  const numbered = numbers.filter(
    ({ season, episode }) => season && !isSplitSeason(season) && episode,
  );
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

type Names = Pick<TitleDetails, "name" | "englishName" | "listedName">;

/**
 * The names of a show from TVmaze, which lists many under their original name in Latin letters, with
 * the English one first. Its other names are often not the usual one: Squid Game is also "Round Six"
 * there. So the name in TMDB decides, which is the original one when TMDB has none in English.
 */
export function englishFirst(
  { name, englishName, language }: Pick<TitleDetails, "name" | "englishName" | "language">,
  tmdb: Pick<TitleDetails, "name" | "originalName" | "language"> | null,
): Names {
  const spoken = language ?? tmdb?.language ?? null;
  if (spoken === null || spoken === "en") return { name, englishName, listedName: null };
  let english: string | null = null;
  if (tmdb && tmdb.name !== tmdb.originalName) english = tmdb.name;
  // Shows in other letters are listed in English as often as not, and nothing tells which.
  else if (isInLatinLetters(spoken)) english = englishName;
  if (english === null) return { name, englishName, listedName: null };
  return { name: english, englishName: english, listedName: english === name ? null : name };
}

/** A show from TVmaze, with TMDB's age rating and whatever else TVmaze does not know. */
const fillGaps = (show: TvmazeDetails, tmdb: TmdbDetails | null): TitleDetails => ({
  ...show,
  ...englishFirst(show, tmdb),
  ...(tmdb && {
    ref: tmdb.ref,
    posterPath: tmdb.posterPath,
    artPath: tmdb.artPath ?? show.artPath ?? null,
    originalName: tmdb.originalName ?? show.originalName,
    language: show.language ?? tmdb.language,
    year: show.year ?? tmdb.year,
    genres: show.genres.length > 0 ? show.genres : tmdb.genres,
    overview: show.overview ?? tmdb.overview,
    minimumAge: tmdb.minimumAge,
    ratingLabel: tmdb.ratingLabel,
    people: joinPeople(show.people, tmdb.people),
    names: [...show.names, ...tmdb.names],
  }),
});

/** Whoever TVmaze does not name comes from TMDB. */
function joinPeople(show: People | undefined, tmdb: People | undefined): People {
  const either = (role: "directors" | "writers" | "actors") =>
    show?.[role].length ? show[role] : (tmdb?.[role] ?? []);
  return {
    directors: either("directors"),
    writers: either("writers"),
    actors: either("actors"),
  };
}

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

const MOST_CHOICES = 6;

function choicesFor({ details }: Found, all: Choice[]): Choice[] {
  const best = details ? choiceKeysOf(details) : [];
  const isBest = ({ key }: Choice) => Number(best.includes(key));
  return [...new Map(all.map((choice) => [choice.key, choice])).values()]
    .toSorted((a, b) => isBest(b) - isBest(a))
    .slice(0, MOST_CHOICES);
}

/** Every name was looked up before, or is needed now because the first look settled nothing. */
async function tmdbChoices(
  { tmdb, tmdbForClaude }: Sources,
  type: TmdbType,
  answer: Answer,
): Promise<Choice[]> {
  if (!tmdbForClaude) return [];
  const year = answer.year;
  const searches = namesOf(answer).flatMap((name) => [
    ...(year ? [tmdb.search(type, name, year)] : []),
    tmdb.search(type, name),
  ]);
  return (await Promise.all(searches)).flat().map(choiceFromTmdb);
}

/**
 * "Mills Revisited" is mostly no show of its own: the sources have those episodes among the ones of
 * "Mills". Null when the list of that show has none.
 */
export async function findRepeats(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  country: string,
): Promise<Found | null> {
  const title = answer.kind === "series" && answer.role === "main" && showOfRepeats(answer.title);
  if (!title) return null;
  // The year and the numbers are those of the repeats.
  const { originalTitle: _, year: __, season: ___, episode: ____, ...rest } = answer;
  const { details, doubt } = await findShow(
    sources,
    { ...item, files: [] },
    { ...rest, title },
    country,
  );
  const hasRepeats = details?.episodes?.some(({ name }) => LATER.test(name ?? ""));
  return doubt === null && hasRepeats ? { details, doubt, confirmed: true } : null;
}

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
  const shows = (await Promise.all(namesOf(answer).map((name) => tvmaze.search(name)))).flat();
  const choices = shows.slice(0, MOST_CHOICES).map(choiceFromShow);
  if (found.doubt !== null) choices.push(...(await tmdbChoices(sources, "tv", answer)));
  return { ...found, choices: choicesFor(found, choices) };
}

/** Looks up a movie in TMDB. */
async function findMovie(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  country: string,
): Promise<Found> {
  const { tmdb } = sources;
  const found = await findIn(
    { search: tmdb.search, details: (ref) => tmdb.details(ref, country) },
    "movie",
    item,
    answer,
  );
  // A name, a year and a length that agree need no second opinion.
  if (found.confirmed || (found.doubt === null && answer.role !== "main")) return found;
  const choices = choicesFor(found, await tmdbChoices(sources, "movie", answer));
  const isSettled = found.doubt === null && choices.length === 1;
  return isSettled ? found : { ...found, choices };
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
  const find = (wanted: TmdbType) =>
    (wanted === "tv" ? findShow : findMovie)(sources, item, answer, country);
  const first = await find(type);
  const found =
    (first.doubt !== null && (await findRepeats(sources, item, answer, country))) || first;
  // From a trailer's name it is hard to tell a movie from a series.
  if (answer.role === "main" || found.doubt === null) return found;
  const other = await find(type === "tv" ? "movie" : "tv");
  return other.doubt === null || (!found.details && other.details) ? other : found;
}

/** The title that Claude chose, by the key of its choice. */
export async function chosenTitle(
  sources: Sources,
  item: QuestionItem,
  answer: Answer,
  key: string,
  country: string,
): Promise<Found> {
  const id = Number(key.slice(1));
  const numbers = numbersOf(item, answer);
  if (key.startsWith("v")) {
    const show = await sources.tvmaze.details(id);
    return show ? judge(await withTmdb(sources, show, numbers, country), numbers) : NOTHING;
  }
  const type = key.startsWith("t") ? "tv" : "movie";
  const details = await sources.tmdb.details({ type, id }, country);
  if (!details) return NOTHING;
  if (type === "tv") return judge(await withTvmaze(sources, details, numbers), numbers);
  const fit = lengthFit(item, answer, details);
  return { details, doubt: fit === "bad" ? "length" : null, confirmed: fit === "good" };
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
  refs: TitleRefs,
  numbers: FileNumbers[],
  country: string,
): Promise<TitleDetails | null> {
  const details = await fetchOne(sources, refs, numbers, country);
  return details && withRevival(sources, details, numbers);
}

async function fetchOne(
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
  { tmdb, tvmaze, tvdb }: Sources,
  { ref, tvmaze: link, episodes, seasons }: TitleDetails,
): Promise<EpisodeInfo[] | null> {
  const id = ref?.type === "tv" ? ref.id : null;
  const list = episodes ?? (id === null ? null : await tmdb.episodes(id, seasons));
  /** One text is not worth failing for. The next refresh asks again. */
  const maybe = async (ask: () => Promise<EpisodeInfo[] | null>) => {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof LookupError) return null;
      throw error;
    }
  };
  return (
    list &&
    withOwnOverviews(list, [
      (some) => maybe(async () => (episodes && id !== null ? tmdb.episodes(id, some) : null)),
      () =>
        maybe(async () => {
          const number = tvdb && link && (await tvmaze.details(link.id))?.external.tvdb;
          return number ? tvdb.episodes(number) : null;
        }),
    ])
  );
}

/** Whether Claude should look at the names again. */
export const deservesRetry = (answer: Answer, found: Found): boolean =>
  mustMatch(answer) &&
  answer.confidence > 0 &&
  ["not-found", "length", "episodes"].includes(found.doubt ?? "");

/** Claude checks every series, and the movies that were not settled. */
export const deservesCheck = (answer: Answer, found: Found): boolean =>
  answer.confidence > 0 && Boolean(found.choices?.length);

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

/** Codes that sources use for what others give as one language. TMDB has "cn" for Cantonese. */
const SAME_LANGUAGE: Record<string, string> = {
  cn: "zh",
  yue: "zh",
  cmn: "zh",
  nb: "no",
  nn: "no",
};
function baseLanguage(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    const { language } = new Intl.Locale(code);
    return SAME_LANGUAGE[language] ?? language;
  } catch {
    return null; // Claude wrote something else
  }
}

/**
 * Whether what was found is the show of another country, such as the first version of a format that
 * many countries have made. False where a language is not known.
 */
export function isForeignVersion(answer: Answer, { details }: Found): boolean {
  if (answer.kind !== "series" || !details) return false;
  const [said, listed] = [baseLanguage(answer.language), baseLanguage(details.language)];
  return said !== null && listed !== null && said !== listed;
}

const isMovie = ({ ref }: TitleDetails) => ref?.type === "movie";
/** Short films and stand-up are movies in TMDB. */
const movieKind = ({ kind }: Answer): TitleKind => (TYPES[kind] === "movie" ? kind : "movie");

/**
 * Applies what Claude said about the choices. The second `found` is the title
 * it chose, or null when it chose none of them. `isSame` is true when it chose
 * the one that was found.
 */
export function afterCheck(
  first: { answer: Answer; found: Found },
  second: { answer: Answer; found: Found | null },
  isSame: boolean,
): { answer: Answer; found: Found } {
  const { answer, found } = first;
  if (isSame) {
    // It is the right title although the name or the year left a doubt. The episodes and the length still count.
    const isSettled = found.doubt === "several" || found.doubt === "year";
    return {
      answer: { ...answer, confidence: second.answer.confidence },
      found: isSettled ? { ...found, doubt: null } : found,
    };
  }
  if (second.found?.details && (second.found.doubt === null || found.doubt !== null))
    return {
      answer: {
        ...second.answer,
        kind: isMovie(second.found.details) ? movieKind(answer) : "series",
      },
      found: second.found,
    };
  return found.doubt === null ? { answer, found: { ...found, doubt: "disagreed" } } : first;
}
