/**
 * What OMDb says about a title: its scores, awards and box office, and what nothing else knows about
 * it. Only the index holds this, and only the app puts it together with the rest, so a value from
 * TMDB, TVmaze or a person always wins, also one that comes later.
 */
import type { TitleEntry } from "./compact-index.ts";
import type { Title } from "./format.ts";
import type { OmdbAnswer } from "./identify/omdb.ts";
import { number, pack, text, texts, unpack } from "./packed.ts";
import { isRatedByHand } from "./rating.ts";

export interface OmdbFacts {
  /** What was looked up; see omdbSource. Another one means that the title was corrected since. */
  of: string;
  checkedAt: number;
  /** Such as "tt0017136". Null when nobody knows it, and OMDb was not asked then. */
  imdbId: string | null;
  /** From 1 to 10, with one decimal. Null when there is none, as with the others. */
  imdb: number | null;
  /** How many people voted in IMDb. */
  votes: number | null;
  /** The percentage of critics who liked it. */
  rottenTomatoes: number | null;
  /** From 0 to 100. */
  metacritic: number | null;
  /** "Won 2 Oscars. 21 wins & 43 nominations total" */
  awards: string | null;
  /** In dollars, in the cinemas of the US and Canada. */
  boxOffice: number | null;

  // Only what the title lacked when this was saved.
  /** The American age rating, such as "PG-13". */
  ratingLabel: string | null;
  genres: string[];
  plot: string | null;
  directors: string[];
  actors: string[];
  posterPath: string | null;
}

/** What was looked up, before it is known what the title lacks. */
export type OmdbFound = Pick<OmdbFacts, "of" | "checkedAt" | "imdbId"> & {
  answer: OmdbAnswer | null;
};

/** Which ages the American ratings stand for. Old and vague ones, such as "Approved", say too little. */
const AGES: Readonly<Record<string, number>> = {
  G: 0, PG: 8, "PG-13": 13, R: 17, "NC-17": 18,
  "TV-Y": 0, "TV-Y7": 7, "TV-Y7-FV": 7, "TV-G": 0, "TV-PG": 10, "TV-14": 14, "TV-MA": 17,
}; // prettier-ignore

const orNull = <T>(values: T[]): T[] | null => (values.length > 0 ? values : null);

/** What to keep of an answer. */
export function omdbFacts({ answer, ...found }: OmdbFound, title: Title): OmdbFacts {
  const { kind, minimumAge, genres, overview, people, tmdb, tvmaze, song, userFields } = title;
  const label = answer?.rated ?? null;
  const lacksRating = minimumAge === null && !isRatedByHand(title);
  const lacksPoster =
    !tmdb?.posterPath && !tvmaze?.posterPath && !song?.cover && !userFields.includes("picture");
  return {
    ...found,
    imdb: answer?.imdb ?? null,
    votes: answer?.votes ?? null,
    rottenTomatoes: answer?.rottenTomatoes ?? null,
    metacritic: answer?.metacritic ?? null,
    awards: answer?.awards ?? null,
    boxOffice: answer?.boxOffice ?? null,
    ratingLabel: lacksRating && label !== null && Object.hasOwn(AGES, label) ? label : null,
    genres: genres.length === 0 ? (answer?.genres ?? []) : [],
    plot: overview ? null : (answer?.plot ?? null),
    // Those of a series differ between its episodes.
    directors: kind === "series" || people?.directors.length ? [] : (answer?.directors ?? []),
    actors: people?.actors.length ? [] : (answer?.actors ?? []),
    posterPath: lacksPoster ? (answer?.posterPath ?? null) : null,
  };
}

export const packOmdb = (facts: OmdbFacts): string =>
  pack([
    facts.of,
    Math.floor(facts.checkedAt / 1000),
    facts.imdbId,
    facts.imdb === null ? null : Math.round(facts.imdb * 10),
    facts.votes,
    facts.rottenTomatoes,
    facts.metacritic,
    facts.awards,
    facts.boxOffice,
    facts.ratingLabel,
    orNull(facts.genres),
    facts.plot,
    orNull(facts.directors),
    orNull(facts.actors),
    facts.posterPath,
  ]);

export function unpackOmdb(packed: string): OmdbFacts {
  const at = unpack(packed);
  const imdb = number(at(3));
  return {
    of: text(at(0)) ?? "",
    checkedAt: (number(at(1)) ?? 0) * 1000,
    imdbId: text(at(2)),
    imdb: imdb === null ? null : imdb / 10,
    votes: number(at(4)),
    rottenTomatoes: number(at(5)),
    metacritic: number(at(6)),
    awards: text(at(7)),
    boxOffice: number(at(8)),
    ratingLabel: text(at(9)),
    genres: texts(at(10)) ?? [],
    plot: text(at(11)),
    directors: texts(at(12)) ?? [],
    actors: texts(at(13)) ?? [],
    posterPath: text(at(14)),
  };
}

type Known = Pick<TitleEntry, "tmdb" | "tvmaze">;

/** "m603" or "t1399" in TMDB, or else "v82" in TVmaze. Null for what neither has, such as a song. */
export const omdbSource = ({ tmdb, tvmaze }: Known): string | null =>
  tmdb ?? (tvmaze ? `v${tvmaze}` : null);

/** The facts of this title. Null when nobody looked, or when they are of what it was before. */
export const factsFor = (title: Known, facts: OmdbFacts | undefined): OmdbFacts | null =>
  facts && facts.of === omdbSource(title) ? facts : null;

/** Fills in what a title lacks. */
export function withOmdb(title: TitleEntry, found: OmdbFacts | undefined): TitleEntry {
  const facts = factsFor(title, found);
  if (!facts) return title;
  const { ratingLabel, genres, directors, actors, posterPath } = facts;
  const age = ratingLabel === null || title.isUnrated ? null : (AGES[ratingLabel] ?? null);
  const { people } = title;
  return {
    ...title,
    minimumAge: title.minimumAge ?? age,
    genres: title.genres.length > 0 ? title.genres : genres,
    posterPath: title.posterPath ?? posterPath,
    // Null means that nobody looked in the other sources yet.
    people: people && {
      ...people,
      directors: people.directors.length > 0 ? people.directors : directors,
      actors: people.actors.length > 0 ? people.actors : actors,
    },
  };
}

const DAY = 24 * 60 * 60_000;
/** The scores of a new title change much, and at first there are often none. */
const NEW_AGAIN = 30 * DAY;
const OLD_AGAIN = 180 * DAY;

/**
 * The titles that nobody looked up, or too long ago, and what belongs to no title any more. Those
 * that are not known at all come first, and of these what is in the library.
 */
export function omdbDue(
  titles: ReadonlyMap<string, Known & Pick<TitleEntry, "year">>,
  facts: ReadonlyMap<string, OmdbFacts>,
  owned: ReadonlySet<string>,
  now: number,
): { fetch: string[]; remove: string[] } {
  const thisYear = new Date(now).getUTCFullYear();
  const rank = (id: string) => (facts.has(id) ? 2 : owned.has(id) ? 0 : 1);
  const fetch = [...titles].flatMap(([id, title]) => {
    const source = omdbSource(title);
    if (source === null) return [];
    const known = facts.get(id);
    const again = title.year !== null && title.year >= thisYear - 1 ? NEW_AGAIN : OLD_AGAIN;
    return known?.of === source && now - known.checkedAt < again ? [] : [id];
  });
  return {
    fetch: fetch.toSorted((a, b) => rank(a) - rank(b)),
    remove: [...facts.keys()].filter((id) => {
      const title = titles.get(id);
      return !title || omdbSource(title) === null;
    }),
  };
}

export const hasScore = ({
  imdb,
  rottenTomatoes,
  metacritic,
}: Pick<OmdbFacts, "imdb" | "rottenTomatoes" | "metacritic">): boolean =>
  imdb !== null || rottenTomatoes !== null || metacritic !== null;

/** The awards to filter by. OMDb names only the most important ones of a title. */
export const AWARDS = [
  "Won an Oscar",
  "Nominated for an Oscar",
  "Won an Emmy",
  "Nominated for an Emmy",
  "Won any award",
] as const;

export function awardsIn(awards: string | null): (typeof AWARDS)[number][] {
  if (awards === null) return [];
  const has = (pattern: RegExp) => pattern.test(awards);
  return AWARDS.filter(
    (_, i) =>
      [
        has(/\bwon \d+ oscars?\b/i),
        has(/\bnominated for \d+ oscars?\b/i),
        has(/\bwon \d+ (primetime )?emmys?\b/i),
        has(/\bnominated for \d+ (primetime )?emmys?\b/i),
        has(/\bwon \d/i) || has(/\b[1-9]\d* wins?\b/i),
      ][i],
  );
}
