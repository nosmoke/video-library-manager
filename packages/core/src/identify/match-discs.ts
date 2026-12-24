/** Finds the movie or series of each disc: first in the library, and then in TMDB. */
import type { TitleEntry } from "../compact-index.ts";
import type { Disc, DiscDoubt, DiscFacts, DiscMatch } from "../disc-collection.ts";
import { namesOnDisc, seriesIn } from "../dvd-profiler.ts";
import { findTitle, type Sources } from "./check.ts";
import type { Answer } from "./claude.ts";
import { normalizeName } from "./names.ts";
import { chooseMatch, LookupError, tmdbKeyOf, type Tmdb } from "./tmdb.ts";

const DAY = 24 * 60 * 60 * 1000;
/** What comes from TMDB may be kept for six months. */
const ASK_AGAIN_DAYS = 150;
/** Discs that are looked up at once. */
const WORKERS = 6;

type Titles = ReadonlyMap<string, TitleEntry>;
const FILM_KINDS = new Set(["movie", "short", "stand-up"]);

/** The titles in the library by their names. */
function namesIn(titles: Titles) {
  const [films, series] = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
  for (const [id, title] of titles) {
    const names = title.kind === "series" ? series : FILM_KINDS.has(title.kind) ? films : null;
    if (!names) continue;
    const { name, originalName, englishName, performer } = title;
    for (const each of [name, originalName, englishName, performer && `${performer} ${name}`]) {
      const key = each && normalizeName(each);
      if (!key) continue;
      const known = names.get(key);
      if (known) known.add(id);
      else names.set(key, new Set([id]));
    }
  }
  return { films, series };
}

/** A clear match in the library, or null. */
function inLibrary(
  disc: DiscFacts,
  titles: Titles,
  { films, series }: ReturnType<typeof namesIn>,
): DiscMatch | null {
  const only = (ids: string[]): DiscMatch | null => {
    const [id] = ids;
    if (id === undefined || ids.length > 1) return null;
    const { tmdb, posterPath } = titles.get(id)!;
    return {
      title: tmdb ?? `title:${id}`,
      // Kept for when the video is gone. Only TMDB's is known to stay valid.
      posterPath: posterPath?.startsWith("/") ? posterPath : null,
      doubt: null,
      lookedOn: null,
    };
  };
  for (const name of namesOnDisc(disc)) {
    const key = normalizeName(name);
    // The year on a disc is that of a season, so it says nothing about when the series began.
    const show = disc.isSeries && only([...(series.get(key) ?? [])]);
    if (show) return show;
    if (disc.year === null) continue;
    // Release years differ by one between countries and festivals.
    for (const allowed of [0, 1]) {
      const near = [...(films.get(key) ?? [])].filter((id) => {
        const { year } = titles.get(id)!;
        return year !== null && Math.abs(year - disc.year!) === allowed;
      });
      const film = only(near);
      if (film) return film;
      if (near.length > 1) break;
    }
  }
  return null;
}

/** There is nothing to compare a season with but its name. */
async function findSeries(tmdb: Pick<Tmdb, "search">, disc: DiscFacts): Promise<Found> {
  const names = [...new Set([seriesIn(disc.title)?.name, ...namesOnDisc(disc)])];
  let weak: Found = NOTHING;
  for (const name of names) {
    if (!name) continue;
    const [match] = chooseMatch(await tmdb.search("tv", name), [name], null);
    const [best] = match?.candidates ?? [];
    if (!best) continue;
    const found = { title: tmdbKeyOf(best), posterPath: best.posterPath };
    if (!match!.doubt) return { ...found, doubt: null };
    if (!weak.title) weak = { ...found, doubt: "several" };
  }
  return weak;
}

type Found = Omit<DiscMatch, "lookedOn">;
const NOTHING: Found = { title: null, posterPath: null, doubt: "not-found" };
const DOUBTS: Partial<Record<string, DiscDoubt>> = {
  several: "several",
  year: "year",
  length: "length",
};

async function findFilm(sources: Sources, disc: DiscFacts, country: string): Promise<Found> {
  let weak: Found = NOTHING;
  for (const title of namesOnDisc(disc)) {
    const answer: Answer = {
      kind: "movie",
      role: "main",
      title,
      ...(disc.originalTitle && { originalTitle: disc.originalTitle }),
      ...(disc.year !== null && { year: disc.year }),
      // A longer cut is no reason for doubt.
      ...(disc.edition && { edition: disc.edition }),
      confidence: 1,
    };
    const file = { id: "", rootId: "", rootName: "", path: "" };
    const durationSeconds = disc.minutes && disc.minutes * 60;
    const item = { files: [{ ...file, durationSeconds }], isSeries: false };
    const { details, doubt } = await findTitle(sources, item, answer, country);
    if (!details?.ref) continue;
    const found = { title: tmdbKeyOf(details.ref), posterPath: details.posterPath };
    // Without a year, a name alone proves too little.
    if (doubt === null && disc.year !== null) return { ...found, doubt: null };
    if (!weak.title) weak = { ...found, doubt: DOUBTS[doubt ?? "several"] ?? "several" };
  }
  return weak;
}

const isSameDisc = (a: DiscFacts, b: DiscFacts) => {
  const key = ({ title, originalTitle, edition, year, minutes, isSeries, isSet }: DiscFacts) =>
    JSON.stringify([title, originalTitle, edition, year, minutes, isSeries, isSet]);
  return key(a) === key(b);
};

export interface MatchedDiscs {
  discs: Map<string, Disc>;
  /** Why some were not looked up in TMDB, or null. The next update looks again. */
  problem: LookupError | null;
  notLookedUp: number;
}

/** Discs that did not change since the last update keep what was found then. */
export async function matchDiscs({
  discs,
  known,
  titles,
  sources,
  country,
  now,
  progress = () => {},
}: {
  discs: ReadonlyMap<string, DiscFacts>;
  /** From the last update. */
  known: ReadonlyMap<string, Disc>;
  /** The whole library. */
  titles: Titles;
  /** Null without a key for TMDB. */
  sources: Sources | null;
  country: string;
  now: number;
  progress?: (done: number, total: number) => void;
}): Promise<MatchedDiscs> {
  const today = Math.floor(now / DAY);
  const names = namesIn(titles);
  const matched = new Map<string, Disc>();
  const waiting: [string, DiscFacts][] = [];
  for (const [id, disc] of discs) {
    const own = disc.isSet ? null : inLibrary(disc, titles, names);
    const old = known.get(id);
    if (own) matched.set(id, { ...disc, match: own });
    else if (disc.isSet)
      // One box can hold several movies, so only a person can say which.
      matched.set(id, {
        ...disc,
        match: { title: null, posterPath: null, doubt: "set", lookedOn: null },
      });
    else {
      const isOld = (old?.match.lookedOn ?? 0) + ASK_AGAIN_DAYS < today;
      const isKept = old && !isOld && isSameDisc(old, disc);
      const nothing = { title: null, posterPath: null, doubt: null, lookedOn: null };
      matched.set(id, { ...disc, match: isKept ? old.match : nothing });
      if (!isKept) waiting.push([id, disc]);
    }
  }

  let problem: LookupError | null = null;
  let done = 0;
  const total = waiting.length;
  const work = async () => {
    if (!sources) return;
    while (!problem) {
      const next = waiting.shift();
      if (!next) return;
      const [id, disc] = next;
      try {
        let found = disc.isSeries ? await findSeries(sources.tmdb, disc) : null;
        // The genre is also that of movies that were made for television.
        if (!found || (found.doubt && disc.seasons.length === 0)) {
          const film = await findFilm(sources, disc, country);
          if (!found || !film.doubt || !found.title) found = film;
        }
        matched.set(id, { ...disc, match: { ...found, lookedOn: today } });
        progress(++done, total);
      } catch (error) {
        waiting.push(next);
        if (!(error instanceof LookupError)) throw error;
        problem ??= error;
      }
    }
  };
  progress(0, total);
  await Promise.all(Array.from({ length: WORKERS }, work));
  return { discs: matched, problem, notLookedUp: waiting.length };
}
