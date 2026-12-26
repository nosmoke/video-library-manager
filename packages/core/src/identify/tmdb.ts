/**
 * The Movie Database: the source for movies, and for what TVmaze lacks. Its content must be
 * refreshed within six months; see "Settled choices" in ROADMAP.md.
 */
import { z } from "zod";
import type { EpisodeInfo, People, Title } from "../format.ts";
import type { FilmPart } from "../releases.ts";
import { normalizeName } from "./names.ts";
import type { ExternalIds } from "./tvmaze.ts";

export type TmdbType = "movie" | "tv";
export interface TmdbRef {
  type: TmdbType;
  id: number;
}

/** "m603" or "t1399", as kept in the compact index. */
export const tmdbKeyOf = (ref: TmdbRef): string => `${ref.type === "tv" ? "t" : "m"}${ref.id}`;

export interface Candidate extends TmdbRef {
  name: string;
  originalName: string;
  year: number | null;
  votes: number;
  posterPath: string | null;
  overview: string | null;
}

export const maybeText = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
export const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v ?? []);
export const yearOf = (date: string | null) =>
  date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;

/** A whole day, or null for anything less exact. */
export const dayFrom = (date: string | null): string | null =>
  date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;

const person = z.object({ name: maybeText });

const MOST_PEOPLE = { directors: 5, writers: 5, actors: 15 };

/** Everyone once, and only as many as the index has room for. */
export const namesOfPeople = (
  people: { name: string | null }[],
  most: keyof typeof MOST_PEOPLE,
): string[] => [...new Set(people.flatMap(({ name }) => name ?? []))].slice(0, MOST_PEOPLE[most]);

/** Whoever wrote the movie itself, and not the novel or the characters it is based on. */
const WRITING = new Set(["Writer", "Co-Writer", "Screenplay", "Story", "Teleplay"]);

const candidateSchema = z.object({
  id: z.number().int().positive(),
  title: maybeText,
  name: maybeText,
  original_title: maybeText,
  original_name: maybeText,
  release_date: maybeText,
  first_air_date: maybeText,
  vote_count: z.number().nullish(),
  poster_path: maybeText,
  backdrop_path: maybeText,
  overview: maybeText,
});

const detailsSchema = candidateSchema.extend({
  original_language: maybeText,
  genres: list(z.object({ name: z.string() })),
  runtime: z.number().nullish(),
  status: maybeText,
  belongs_to_collection: z
    .object({ id: z.number().int().positive(), name: maybeText, poster_path: maybeText })
    .nullish(),
  /** Of a series, the cast is that of its newest season. */
  credits: z
    .object({
      cast: list(person.extend({ order: z.number().nullish() })),
      crew: list(person.extend({ job: maybeText })),
    })
    .nullish(),
  created_by: list(person),
  seasons: list(
    z.object({
      season_number: z.number().int().nonnegative(),
      episode_count: z.number().int().nonnegative().nullish(),
    }),
  ),
  // Movies have them under `titles`, series under `results`.
  alternative_titles: z
    .object({
      titles: list(z.object({ title: maybeText })),
      results: list(z.object({ title: maybeText })),
    })
    .nullish(),
  translations: z
    .object({
      translations: list(
        z.object({ data: z.object({ title: maybeText, name: maybeText }).nullish() }),
      ),
    })
    .nullish(),
  release_dates: z
    .object({
      results: list(
        z.object({
          iso_3166_1: z.string(),
          release_dates: list(z.object({ certification: maybeText })),
        }),
      ),
    })
    .nullish(),
  external_ids: z.object({ imdb_id: maybeText, tvdb_id: z.number().int().nullish() }).nullish(),
  content_ratings: z
    .object({ results: list(z.object({ iso_3166_1: z.string(), rating: maybeText })) })
    .nullish(),
});

const seasonSchema = z.object({
  episodes: list(
    z.object({
      season_number: z.number().int().nonnegative(),
      episode_number: z.number().int().nonnegative(),
      name: maybeText,
      air_date: maybeText,
      overview: maybeText,
      runtime: z.number().int().nonnegative().nullish(),
    }),
  ),
});

const videoSchema = z.object({
  key: z.string(),
  site: maybeText,
  type: maybeText,
  official: z.boolean().nullish(),
  iso_639_1: maybeText,
});
const withVideosSchema = z.object({
  production_companies: list(z.object({ name: maybeText })),
  /** Of a series, such as HBO. */
  networks: list(z.object({ name: maybeText })),
  videos: z.object({ results: list(z.unknown()) }).nullish(),
});

export interface TrailerCandidate {
  /** In YouTube. */
  id: string;
  /** TMDB says that it was published by whoever made or released the title. */
  isOfficial: boolean;
  isTeaser: boolean;
  isEnglish: boolean;
}

/** What a source knows about a title. */
export type TitleDetails = Pick<
  Title,
  | "name"
  | "originalName"
  | "englishName"
  | "listedName"
  | "language"
  | "year"
  | "genres"
  | "overview"
  | "minimumAge"
  | "ratingLabel"
> & {
  /** Null for a show that only TVmaze has. */
  ref: TmdbRef | null;
  /** TMDB's own. */
  posterPath: string | null;
  /** A wide picture without words. */
  artPath?: string | null;
  /** Only for a show that is in TVmaze. */
  tvmaze?: { id: number; posterPath: string | null } | null;
  /** The film series of a movie; null or missing when TMDB has none. */
  filmSeries?: Title["filmSeries"];
  people?: People;
  /** Null or missing when they still have to be fetched from TMDB. */
  episodes?: EpisodeInfo[] | null;
  seasons: number[];
  /** True for a series that will have no more episodes. */
  isEnded?: boolean;
  /** Everything below serves only to check a match, and is not saved. */
  names: string[];
  runtimeMinutes: number | null;
  /** Number of episodes by season; a season without a known number is left out. */
  episodeCounts: ReadonlyMap<number, number>;
};
export type TmdbDetails = TitleDetails & { ref: TmdbRef; external: ExternalIds };

export class LookupError extends Error {
  readonly reason: "key" | "offline" | "failed";
  constructor(reason: "key" | "offline" | "failed", message: string) {
    super(message);
    this.reason = reason;
  }
}

/** A movie and its extras need the same answers, and a source should be asked only once. */
export function remembering(): <T>(key: string, ask: () => Promise<T>) => Promise<T> {
  const asked = new Map<string, Promise<unknown>>();
  return <T>(key: string, ask: () => Promise<T>) => {
    const known = asked.get(key) as Promise<T> | undefined;
    if (known) return known;
    const answer = ask();
    asked.set(key, answer);
    answer.catch(() => asked.delete(key));
    return answer;
  };
}

export type Tmdb = ReturnType<typeof createTmdb>;

/**
 * Remembers what it was asked, so use a new one for each piece of work.
 * `key` is either of the two that TMDB shows: the short API key or the long read access token.
 */
export function createTmdb(
  key: string,
  {
    fetch: get = (url: string, init: RequestInit) => fetch(url, init),
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  } = {},
) {
  const isShort = /^[0-9a-f]{32}$/i.test(key);

  /** Null when TMDB does not have it. */
  async function request(path: string, parameters: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(`https://api.themoviedb.org/3/${path}`);
    url.search = new URLSearchParams({
      language: "en-US",
      ...parameters,
      ...(isShort ? { api_key: key } : {}),
    }).toString();
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await get(url.href, {
          headers: isShort ? {} : { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new LookupError("offline", "TMDB could not be reached.");
      }
      if (response.ok) return response.json();
      if (response.status === 404) return null;
      if (response.status === 401) throw new LookupError("key", "TMDB did not accept the key.");
      if (attempt === 3 || (response.status !== 429 && response.status < 500))
        throw new LookupError("failed", `TMDB answered with error ${response.status}.`);
      await wait((Number(response.headers.get("Retry-After")) || 2 ** attempt) * 1000);
    }
  }

  async function search(type: TmdbType, name: string, year?: number): Promise<Candidate[]> {
    const parameters: Record<string, string> = { query: name, include_adult: "false" };
    if (year) parameters[type === "tv" ? "first_air_date_year" : "year"] = String(year);
    const body = z
      .object({ results: list(z.unknown()) })
      .parse((await request(`search/${type}`, parameters)) ?? {});
    return body.results.flatMap((raw) => {
      const found = candidateSchema.safeParse(raw).data;
      const shown = found?.title ?? found?.name;
      if (!found || !shown) return [];
      return {
        type,
        id: found.id,
        name: shown,
        originalName: found.original_title ?? found.original_name ?? shown,
        year: yearOf(found.release_date ?? found.first_air_date),
        votes: found.vote_count ?? 0,
        posterPath: found.poster_path,
        overview: found.overview,
      };
    });
  }

  async function details({ type, id }: TmdbRef, country: string): Promise<TmdbDetails | null> {
    // A search result has more than these, which must not end up in the library.
    const ref = { type, id };
    const ratings = ref.type === "tv" ? "content_ratings,external_ids" : "release_dates";
    const raw = await request(`${ref.type}/${ref.id}`, {
      append_to_response: `${ratings},credits,alternative_titles,translations`,
    });
    if (raw === null) return null;
    const found = detailsSchema.parse(raw);
    const name = found.title ?? found.name;
    if (!name) return null;
    const labels = new Map<string, string>();
    for (const { iso_3166_1, release_dates } of found.release_dates?.results ?? []) {
      const label = release_dates.find((release) => release.certification)?.certification;
      if (label) labels.set(iso_3166_1, label);
    }
    for (const { iso_3166_1, rating } of found.content_ratings?.results ?? [])
      if (rating) labels.set(iso_3166_1, rating);
    return {
      ref,
      name,
      originalName: found.original_title ?? found.original_name,
      englishName: name,
      listedName: null,
      language: found.original_language,
      year: yearOf(found.release_date ?? found.first_air_date),
      genres: found.genres.map((genre) => genre.name),
      overview: found.overview,
      ...ratingFor(labels, country),
      posterPath: found.poster_path,
      artPath: found.backdrop_path,
      filmSeries: filmSeriesFrom(found.belongs_to_collection),
      people: peopleFrom(found, type),
      external: {
        imdb: found.external_ids?.imdb_id ?? null,
        tvdb: found.external_ids?.tvdb_id ?? null,
      },
      seasons: found.seasons.map((season) => season.season_number),
      isEnded: found.status === "Ended" || found.status === "Canceled",
      names: [
        name,
        found.original_title ?? found.original_name,
        ...(found.alternative_titles?.titles ?? []).map(({ title }) => title),
        ...(found.alternative_titles?.results ?? []).map(({ title }) => title),
        ...(found.translations?.translations ?? []).map(({ data }) => data?.title ?? data?.name),
      ].filter((other): other is string => Boolean(other)),
      runtimeMinutes: found.runtime || null,
      episodeCounts: new Map(
        found.seasons.flatMap(({ season_number, episode_count }) =>
          episode_count ? [[season_number, episode_count] as const] : [],
        ),
      ),
    };
  }

  /** Its number in IMDb, such as "tt0017136". */
  async function imdbId({ type, id }: TmdbRef): Promise<string | null> {
    const found = await request(`${type}/${id}/external_ids`);
    return z.object({ imdb_id: maybeText }).safeParse(found).data?.imdb_id ?? null;
  }

  /** Its trailers and teasers in YouTube, and the companies whose own channel would have them. */
  async function trailers(
    { type, id }: TmdbRef,
    language: string | null,
  ): Promise<{ videos: TrailerCandidate[]; companies: string[] }> {
    const languages = [...new Set(["en", language, "null"])].filter((one) => one !== null);
    const found = withVideosSchema.parse(
      (await request(`${type}/${id}`, {
        append_to_response: "videos",
        include_video_language: languages.join(","),
      })) ?? {},
    );
    return {
      companies: [...found.production_companies, ...found.networks].flatMap(
        ({ name }) => name ?? [],
      ),
      videos: (found.videos?.results ?? []).flatMap((raw): TrailerCandidate[] => {
        const video = videoSchema.safeParse(raw).data;
        if (video?.site !== "YouTube" || !/^[\w-]{11}$/.test(video.key)) return [];
        if (video.type !== "Trailer" && video.type !== "Teaser") return [];
        return [
          {
            id: video.key,
            isOfficial: video.official ?? false,
            isTeaser: video.type === "Teaser",
            isEnglish: video.iso_639_1 === "en",
          },
        ];
      }),
    };
  }

  /** The series that another database knows by these IDs. */
  async function findSeries({ imdb, tvdb }: ExternalIds): Promise<TmdbRef | null> {
    for (const [source, id] of [
      ["tvdb_id", tvdb],
      ["imdb_id", imdb],
    ] as const) {
      if (!id) continue;
      const found = await request(`find/${encodeURIComponent(id)}`, { external_source: source });
      const result = z
        .object({ tv_results: list(z.object({ id: z.number().int().positive() })) })
        .safeParse(found).data?.tv_results[0];
      if (result) return { type: "tv", id: result.id };
    }
    return null;
  }

  /** TMDB returns at most 20 seasons with one request. */
  async function episodes(id: number, seasons: number[]): Promise<EpisodeInfo[]> {
    const all: EpisodeInfo[] = [];
    for (let start = 0; start < seasons.length; start += 20) {
      const part = seasons.slice(start, start + 20).map((season) => `season/${season}`);
      const body = z
        .record(z.string(), z.unknown())
        .parse((await request(`tv/${id}`, { append_to_response: part.join(",") })) ?? {});
      for (const season of part) {
        for (const episode of seasonSchema.safeParse(body[season]).data?.episodes ?? [])
          all.push({
            season: episode.season_number,
            episode: episode.episode_number,
            name: episode.name,
            airDate: dayFrom(episode.air_date),
            overview: episode.overview,
            runtimeMinutes: episode.runtime || null,
          });
      }
    }
    return all;
  }

  /** Every movie of a film series, also those that are only announced. */
  async function films(id: number): Promise<FilmPart[]> {
    const body = z
      .object({ parts: list(z.unknown()) })
      .parse((await request(`collection/${id}`)) ?? {});
    return body.parts.flatMap((raw): FilmPart[] => {
      const found = candidateSchema.safeParse(raw).data;
      const name = found?.title ?? found?.name;
      if (!found || !name) return [];
      return [
        { id: found.id, name, date: dayFrom(found.release_date), posterPath: found.poster_path },
      ];
    });
  }

  const once = remembering();
  return {
    search: (type: TmdbType, name: string, year?: number) =>
      once(`search ${type} ${year} ${name}`, () => search(type, name, year)),
    details: (ref: TmdbRef, country: string) =>
      once(`details ${tmdbKeyOf(ref)} ${country}`, () => details(ref, country)),
    findSeries: (ids: ExternalIds) => once(`find ${ids.tvdb} ${ids.imdb}`, () => findSeries(ids)),
    imdbId,
    trailers,
    films: (id: number) => once(`films ${id}`, () => films(id)),
    episodes,
  };
}

function peopleFrom(
  { credits, created_by }: z.infer<typeof detailsSchema>,
  type: TmdbType,
): People {
  const { cast = [], crew = [] } = credits ?? {};
  const isMovie = type === "movie";
  return {
    directors: isMovie
      ? namesOfPeople(
          crew.filter(({ job }) => job === "Director"),
          "directors",
        )
      : [],
    writers: namesOfPeople(
      isMovie ? crew.filter(({ job }) => job !== null && WRITING.has(job)) : created_by,
      "writers",
    ),
    actors: namesOfPeople(
      cast.toSorted((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0),
      "actors",
    ),
  };
}

/** "Rocky" for "Rocky Collection". */
function filmSeriesFrom(
  found: z.infer<typeof detailsSchema>["belongs_to_collection"],
): TitleDetails["filmSeries"] {
  const name = found?.name?.replace(/ (?:film )?collection$/i, "").trim();
  return found && name ? { name, tmdbId: found.id, posterPath: found.poster_path } : null;
}

/** Ages for ratings that are not simply a number. */
const AGES: Record<string, number> = {
  G: 0, PG: 8, "PG-13": 13, R: 17, "NC-17": 18,
  "TV-Y": 0, "TV-Y7": 7, "TV-Y7-FV": 7, "TV-G": 0, "TV-PG": 10, "TV-14": 14, "TV-MA": 17,
  U: 0, UC: 0, A: 0, AL: 0, ALL: 0, TP: 0, T: 0, TE: 0, L: 0, BTL: 0, M: 15,
}; // prettier-ignore

/** "12A", "FSK 16", "16+" and "K-7" all carry the age as a number. */
export function ageOf(label: string): number | null {
  const known = AGES[label.toUpperCase()];
  if (known !== undefined) return known;
  const age = /\d+/.exec(label)?.[0];
  return age !== undefined && Number(age) <= 21 ? Number(age) : null;
}

function ratingFor(labels: Map<string, string>, country: string) {
  // Many titles have no rating in smaller countries; the American one is nearly always there.
  for (const code of new Set([country, "US"])) {
    const label = labels.get(code);
    const age = label === undefined ? null : ageOf(label);
    if (label !== undefined && age !== null) return { ratingLabel: label, minimumAge: age };
  }
  return { ratingLabel: null, minimumAge: null };
}

export interface Match {
  /** The best one first. Several only if they cannot be told apart by name and year. */
  candidates: Candidate[];
  /**
   * What is wrong with it, or null if nothing is. `other-name` means that only
   * the year fits, so the name must still be found among the other titles.
   */
  doubt: null | "several" | "year" | "other-name";
}

/** Most candidates that are looked at closely, each with a request. */
const MOST = 4;

/** Chooses the search results that can be the wanted title, the best choice first. */
export function chooseMatch(
  candidates: Candidate[],
  names: string[],
  year: number | null,
): Match[] {
  const wanted = new Set(names.map(normalizeName).filter(Boolean));
  const distance = (c: Candidate) =>
    year === null || c.year === null ? Infinity : Math.abs(c.year - year);
  const exact = candidates
    .filter((c) => wanted.has(normalizeName(c.name)) || wanted.has(normalizeName(c.originalName)))
    .toSorted((a, b) => b.votes - a.votes);
  const oneOf = (equal: Candidate[]): Match =>
    equal.length === 1 || dominates(equal[0]!, equal[1]!)
      ? { candidates: [equal[0]!], doubt: null }
      : { candidates: equal.slice(0, MOST), doubt: "several" };

  if (year === null) return exact.length > 0 ? [oneOf(exact)] : [];
  // Release years differ by one between countries and festivals.
  for (const allowed of [0, 1]) {
    const equal = exact.filter((c) => distance(c) === allowed);
    if (equal.length > 0) return [oneOf(equal)];
  }
  // TMDB also searches translated names, which its results do not show.
  const near = candidates.filter((c) => distance(c) <= 1);
  return [
    ...(near.length > 0 ? [{ candidates: near.slice(0, MOST), doubt: "other-name" as const }] : []),
    ...(exact[0] ? [{ candidates: [exact[0]], doubt: "year" as const }] : []),
  ];
}

const dominates = (best: Candidate, next: Candidate) =>
  best.votes >= 50 && best.votes >= next.votes * 10;
