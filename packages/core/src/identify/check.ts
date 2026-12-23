/**
 * Checks TMDB's results against what the names and the scan say. Plain code
 * does this, because TMDB's content must never be sent to Claude.
 */
import type { ReviewReason, TitleKind } from "../format.ts";
import type { Answer, QuestionItem } from "./claude.ts";
import { normalizeName, parseEpisode } from "./names.ts";
import {
  chooseMatch,
  tmdbKeyOf,
  type Match,
  type Tmdb,
  type TmdbDetails,
  type TmdbType,
} from "./tmdb.ts";

export interface Found {
  /** Null when TMDB has nothing that fits. */
  details: TmdbDetails | null;
  /** Why a person should confirm it; null when it is clear. */
  doubt: ReviewReason | null;
  /** The running time or the episode numbers agree too, and not only the name. */
  confirmed: boolean;
}

const NOTHING: Found = { details: null, doubt: "not-found", confirmed: false };

const TYPES: Partial<Record<TitleKind, TmdbType>> = {
  movie: "movie",
  series: "tv",
  short: "movie",
  "stand-up": "movie",
};

/** Everything else is often missing from TMDB, so not finding it means nothing. */
export const mustMatch = (answer: Answer): boolean =>
  answer.kind === "movie" || answer.kind === "series";

/** A copy that is one part of several is naturally shorter. */
const PART = /(?:^|[^a-z])(?:cd|dis[ck]|dvd|part|pt)[ ._-]?\d(?!\d)/i;

type Fit = "good" | "unknown" | "bad";

/** Other cuts and television speed change the length, but not by this much. */
function lengthFit(item: QuestionItem, answer: Answer, details: TmdbDetails): Fit {
  const [file] = item.files;
  const seconds = file?.durationSeconds;
  if (answer.role !== "main" || details.ref.type !== "movie" || !seconds || !details.runtimeMinutes)
    return "unknown";
  const ratio = seconds / 60 / details.runtimeMinutes;
  if (ratio >= 0.94 && ratio <= 1.06) return "good";
  if (ratio < 0.75) return PART.test(file.path) ? "unknown" : "bad";
  return ratio > (answer.edition ? 1.7 : 1.4) ? "bad" : "unknown";
}

/** Most of the files must exist; a few may be new or numbered in another way. */
function episodesFit(item: QuestionItem, answer: Answer, details: TmdbDetails): Fit {
  if (answer.role !== "main" || details.ref.type !== "tv" || details.episodeCounts.size === 0)
    return "unknown";
  const numbered = item.files.flatMap((file) => {
    const { season, episode } = parseEpisode(file.path) ?? answer;
    // Specials are numbered differently everywhere.
    return season && episode ? [{ season, episode }] : [];
  });
  if (numbered.length === 0) return "unknown";
  const existing = numbered.filter(
    ({ season, episode }) => episode <= (details.episodeCounts.get(season) ?? 0),
  );
  if (existing.length === numbered.length) return "good";
  return existing.length * 2 >= numbered.length ? "unknown" : "bad";
}

/** Looks up an answer in TMDB. The year is only a hint, because Claude can be wrong about it. */
export async function findInTmdb(
  tmdb: Pick<Tmdb, "search" | "details">,
  item: QuestionItem,
  answer: Answer,
  country: string,
): Promise<Found> {
  const type = TYPES[answer.kind];
  if (!type) return NOTHING;
  const names = [answer.title, ...(answer.originalTitle ? [answer.originalTitle] : [])];
  if (answer.kind === "stand-up" && answer.performer)
    names.unshift(`${answer.performer}: ${answer.title}`);
  const wanted = new Set(names.map(normalizeName).filter(Boolean));

  const check = async (match: Match): Promise<Found> => {
    const all = (
      await Promise.all(match.candidates.map((candidate) => tmdb.details(candidate, country)))
    ).filter((details) => details !== null);
    const named =
      match.doubt === "other-name"
        ? all.filter((details) => details.names.some((name) => wanted.has(normalizeName(name))))
        : all;
    const judged = named.map((details) => {
      const fits = [lengthFit(item, answer, details), episodesFit(item, answer, details)];
      return { details, good: fits.includes("good"), bad: fits.includes("bad") };
    });
    const good = judged.filter((one) => one.good);
    const possible = judged.filter((one) => !one.bad);
    const best = good[0] ?? possible[0] ?? judged[0];
    if (!best) return NOTHING;
    let doubt: ReviewReason | null = null;
    if (best.bad) doubt = best.details.ref.type === "tv" ? "episodes" : "length";
    else if (match.doubt === "year") doubt = "year";
    else if (judged.length > 1 && good.length !== 1) doubt = "several";
    return { details: best.details, doubt, confirmed: best.good && doubt === null };
  };

  // From a trailer's name it is hard to tell a movie from a series.
  const types: TmdbType[] =
    answer.role === "main" ? [type] : [type, type === "tv" ? "movie" : "tv"];
  const year = answer.year ?? null;
  const checked = new Set<string>();
  let weak: Found = NOTHING;
  for (const wantedType of types) {
    for (const name of names) {
      for (const searchYear of year === null ? [undefined] : [year, undefined]) {
        const results = await tmdb.search(wantedType, name, searchYear);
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
  }
  return weak;
}

/** Whether Claude should look at the names again. */
export const deservesRetry = (answer: Answer, found: Found): boolean =>
  mustMatch(answer) &&
  answer.confidence > 0 &&
  ["not-found", "length", "episodes"].includes(found.doubt ?? "");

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
