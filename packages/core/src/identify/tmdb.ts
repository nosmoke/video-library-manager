/**
 * The Movie Database. Its content must never be sent to Claude and must be
 * refreshed within six months; see "Settled choices" in ROADMAP.md.
 */
import { z } from "zod";
import type { EpisodeInfo, Title } from "../format.ts";
import { normalizeName } from "./names.ts";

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

const maybeText = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v ?? []);
const yearOf = (date: string | null) =>
  date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;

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
  overview: maybeText,
});

const detailsSchema = candidateSchema.extend({
  original_language: maybeText,
  genres: list(z.object({ name: z.string() })),
  seasons: list(z.object({ season_number: z.number().int().nonnegative() })),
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

export type TmdbDetails = Pick<
  Title,
  | "name"
  | "originalName"
  | "englishName"
  | "language"
  | "year"
  | "genres"
  | "overview"
  | "minimumAge"
  | "ratingLabel"
> & { ref: TmdbRef; posterPath: string | null; seasons: number[] };

export class TmdbError extends Error {
  readonly reason: "key" | "offline" | "failed";
  constructor(reason: "key" | "offline" | "failed", message: string) {
    super(message);
    this.reason = reason;
  }
}

export type Tmdb = ReturnType<typeof createTmdb>;

/** `key` is either of the two that TMDB shows: the short API key or the long read access token. */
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
        throw new TmdbError("offline", "TMDB could not be reached.");
      }
      if (response.ok) return response.json();
      if (response.status === 404) return null;
      if (response.status === 401) throw new TmdbError("key", "TMDB did not accept the key.");
      if (attempt === 3 || (response.status !== 429 && response.status < 500))
        throw new TmdbError("failed", `TMDB answered with error ${response.status}.`);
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

  async function details(ref: TmdbRef, country: string): Promise<TmdbDetails | null> {
    const ratings = ref.type === "tv" ? "content_ratings" : "release_dates";
    const raw = await request(`${ref.type}/${ref.id}`, { append_to_response: ratings });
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
      language: found.original_language,
      year: yearOf(found.release_date ?? found.first_air_date),
      genres: found.genres.map((genre) => genre.name),
      overview: found.overview,
      ...ratingFor(labels, country),
      posterPath: found.poster_path,
      seasons: found.seasons.map((season) => season.season_number),
    };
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
            airDate: /^\d{4}-\d{2}-\d{2}$/.test(episode.air_date ?? "") ? episode.air_date : null,
            overview: episode.overview,
            runtimeMinutes: episode.runtime || null,
          });
      }
    }
    return all;
  }

  return { search, details, episodes };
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
  candidate: Candidate;
  /** False when a person should confirm it. */
  certain: boolean;
}

/** Chooses the search result that is the wanted title, or null if none is close. */
export function chooseMatch(
  candidates: Candidate[],
  names: string[],
  year: number | null,
): Match | null {
  const wanted = new Set(names.map(normalizeName).filter(Boolean));
  const distance = (c: Candidate) =>
    year === null || c.year === null ? Infinity : Math.abs(c.year - year);
  const exact = candidates
    .filter((c) => wanted.has(normalizeName(c.name)) || wanted.has(normalizeName(c.originalName)))
    .toSorted((a, b) => b.votes - a.votes);

  if (year !== null) {
    // Release years differ by one between countries and festivals.
    for (const allowed of [0, 1]) {
      const [best, next] = exact.filter((c) => distance(c) === allowed);
      if (best) return { candidate: best, certain: !next || dominates(best, next) };
    }
    // TMDB also searches translated names, which its results do not show.
    const sameYear = candidates.filter((c) => distance(c) === 0);
    if (sameYear.length === 1) return { candidate: sameYear[0]!, certain: false };
    if (exact[0]) return { candidate: exact[0], certain: false };
    return null;
  }
  const [best, next] = exact;
  return best ? { candidate: best, certain: !next || dominates(best, next) } : null;
}

const dominates = (best: Candidate, next: Candidate) =>
  best.votes >= 50 && best.votes >= next.votes * 10;
