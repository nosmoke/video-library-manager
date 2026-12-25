/**
 * OMDb: the scores of IMDb, Rotten Tomatoes and Metacritic, awards and other facts in one answer, by
 * the number of a title in IMDb. A free key allows 1,000 lookups a day. Its content is licensed under CC BY-NC 4.0, so the app
 * credits it, and nothing from it may be used commercially. See https://www.omdbapi.com.
 */
import { z } from "zod";
import { imdbPosterPath } from "../posters.ts";
import { LookupError, list, maybeText } from "./tmdb.ts";

export const OMDB_ADDRESS = "https://www.omdbapi.com";

/** Null and an empty list stand for what OMDb does not know. */
export interface OmdbAnswer {
  imdb: number | null;
  votes: number | null;
  rottenTomatoes: number | null;
  metacritic: number | null;
  awards: string | null;
  boxOffice: number | null;
  /** As printed. American, but not always one of today. */
  rated: string | null;
  genres: string[];
  plot: string | null;
  directors: string[];
  actors: string[];
  posterPath: string | null;
}

/** OMDb writes "N/A" for nothing. */
const known = maybeText.transform((value) => (value === "N/A" ? null : value));

const answerSchema = z.object({
  Response: maybeText,
  Error: maybeText,
  imdbRating: known,
  imdbVotes: known,
  Metascore: known,
  Awards: known,
  BoxOffice: known,
  Rated: known,
  Genre: known,
  Plot: known,
  Director: known,
  Actors: known,
  Poster: known,
  Ratings: list(z.object({ Source: z.string(), Value: z.string() })),
});

/** All lookups of the day are used. */
export class OmdbLimit extends LookupError {
  constructor() {
    super("failed", "Today’s free lookups in OMDb are used.");
  }
}

const REFUSED =
  "OMDb did not accept the key. A new key works only after you open the link in the e-mail that came " +
  "with it.";

/** "N/A" and anything else that is no number in this range is no score. */
function scoreIn(text: string | null | undefined, least: number, most: number): number | null {
  const score = /^\d+(\.\d+)?/.exec(text ?? "")?.[0];
  const value = score === undefined ? NaN : Number(score);
  return value >= least && value <= most ? value : null;
}

/** "$28,767,189" and "3,273,486" */
const countIn = (text: string | null): number | null =>
  /^\$?\d[\d,]*$/.test(text ?? "") ? Number(text!.replace(/[$,]/g, "")) || null : null;

const listIn = (text: string | null): string[] => [
  ...new Set((text ?? "").split(",").flatMap((one) => one.trim() || [])),
];

/** By the names that TMDB uses. How long a video is says "Short" already. */
const GENRES: Readonly<Record<string, string | null>> = {
  "Sci-Fi": "Science Fiction", "Reality-TV": "Reality", "Talk-Show": "Talk", Short: null,
}; // prettier-ignore
const genresIn = (text: string | null): string[] =>
  listIn(text).flatMap((genre) => (genre in GENRES ? (GENRES[genre] ?? []) : genre));

export type Omdb = ReturnType<typeof createOmdb>;

export function createOmdb(
  key: string,
  { fetch: get = (url: string, init: RequestInit) => fetch(url, init) } = {},
) {
  /** Null when OMDb does not have it. */
  async function title(imdbId: string): Promise<OmdbAnswer | null> {
    let response: Response;
    let raw: unknown;
    try {
      const query = new URLSearchParams({ i: imdbId, apikey: key });
      response = await get(`${OMDB_ADDRESS}/?${query.toString()}`, {
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new LookupError("offline", "OMDb could not be reached.");
    }
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    const answer = answerSchema.safeParse(raw).data;
    const problem = answer?.Error ?? "";
    // Both come with the same status.
    if (/limit/i.test(problem)) throw new OmdbLimit();
    if (response.status === 401) throw new LookupError("key", REFUSED);
    if (/not found|incorrect imdb id/i.test(problem)) return null;
    if (!response.ok || answer?.Response !== "True")
      throw new LookupError("failed", `OMDb answered with error ${response.status}.`);
    const from = (source: string) =>
      answer.Ratings.find(({ Source }) => Source === source)?.Value ?? null;
    return {
      imdb: scoreIn(answer.imdbRating, 1, 10),
      rottenTomatoes: scoreIn(from("Rotten Tomatoes"), 0, 100),
      metacritic: scoreIn(answer.Metascore, 0, 100) ?? scoreIn(from("Metacritic"), 0, 100),
      votes: countIn(answer.imdbVotes),
      awards: answer.Awards,
      boxOffice: countIn(answer.BoxOffice),
      rated: answer.Rated,
      genres: genresIn(answer.Genre),
      plot: answer.Plot,
      directors: listIn(answer.Director),
      actors: listIn(answer.Actors),
      posterPath: imdbPosterPath(answer.Poster),
    };
  }

  return {
    title,
    /** Fails when OMDb does not accept the key. It is accepted when only its lookups are used. */
    async check(): Promise<void> {
      try {
        await title("tt0017136");
      } catch (error) {
        if (!(error instanceof OmdbLimit)) throw error;
      }
    },
  };
}
