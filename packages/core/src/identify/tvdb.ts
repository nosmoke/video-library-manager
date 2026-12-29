/**
 * TheTVDB: a second list of episodes, for series whose own list lacks some of the videos. Its terms
 * ask for a link wherever its data is shown. Nothing from it goes to Claude. The documentation is at
 * https://github.com/thetvdb/v4-api.
 */
import { z } from "zod";
import type { EpisodeInfo } from "../format.ts";
import { episodeByTitle, sharedEndings } from "./episode-titles.ts";
import { placesByName, type NamedVideo } from "./episodes-by-name.ts";
import { normalizeName } from "./names.ts";
import { LookupError, dayFrom, list, maybeText, remembering } from "./tmdb.ts";

export const TVDB_ADDRESS = "https://thetvdb.com";

/** A search result. */
export interface TvdbSeries {
  id: number;
  /** All of them, in every language. */
  names: string[];
  year: number | null;
}

const resultSchema = z.object({
  tvdb_id: z.coerce.number().int().positive(),
  name: maybeText,
  aliases: list(z.string()),
  translations: z.record(z.string(), z.string()).nullish().catch(null),
  year: maybeText,
});
const episodeSchema = z.object({
  seasonNumber: z.number().int().nonnegative(),
  number: z.number().int().nonnegative(),
  name: maybeText,
  aired: maybeText,
  overview: maybeText,
  runtime: z.number().int().nonnegative().nullish(),
});
const pageSchema = z.object({
  data: z.object({
    series: z.object({ originalLanguage: maybeText }).nullish(),
    episodes: list(z.unknown()),
  }),
  links: z.object({ next: maybeText }).nullish(),
});

/** 10,000 episodes. */
const MOST_PAGES = 20;

const REFUSED =
  "TheTVDB did not accept the key. It may have expired, or TheTVDB may still have to approve it. A " +
  "key for “End-User Subscriptions” does not work here, because it needs a paid PIN.";

export type Tvdb = ReturnType<typeof createTvdb>;

/** Remembers what it was asked, so use a new one for each piece of work. */
export function createTvdb(
  key: string,
  {
    fetch: get = (url: string, init: RequestInit) => fetch(url, init),
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  } = {},
) {
  async function send(path: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await get(`https://api4.thetvdb.com/v4/${path}`, {
          ...init,
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new LookupError("offline", "TheTVDB could not be reached.");
      }
      const isBusy = response.status === 429 || response.status >= 500;
      if (!isBusy || attempt === 3) return response;
      await wait(2 ** attempt * 1000);
    }
  }

  const failure = ({ status }: Response) =>
    status === 401
      ? new LookupError("key", REFUSED)
      : new LookupError("failed", `TheTVDB answered with error ${status}.`);

  const once = remembering();
  /** It lasts for a month, much longer than any piece of work. */
  const token = () =>
    once("token", async () => {
      const response = await send("login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apikey: key }),
      });
      if (!response.ok) throw failure(response);
      const answer = z.object({ data: z.object({ token: z.string().min(1) }) });
      return answer.parse(await response.json()).data.token;
    });

  /** Null when TheTVDB does not have it. */
  async function request(path: string): Promise<unknown> {
    const response = await send(path, { headers: { Authorization: `Bearer ${await token()}` } });
    if (response.ok) return response.json();
    if (response.status === 404) return null;
    throw failure(response);
  }

  async function search(name: string): Promise<TvdbSeries[]> {
    const query = new URLSearchParams({ query: name, type: "series", limit: "20" });
    const found = z
      .object({ data: list(z.unknown()) })
      .parse((await request(`search?${query.toString()}`)) ?? {});
    return found.data.flatMap((raw): TvdbSeries[] => {
      const result = resultSchema.safeParse(raw).data;
      if (!result) return [];
      const { tvdb_id: id, aliases, translations, year } = result;
      const names = [result.name, ...aliases, ...Object.values(translations ?? {})];
      return [{ id, names: names.filter((one) => one !== null), year: Number(year) || null }];
    });
  }

  /** In the order that TheTVDB shows itself. Null when it does not have the series. */
  async function listOf(id: number, language: string) {
    const found: z.infer<typeof episodeSchema>[] = [];
    let original: string | null = null;
    for (let page = 0; page < MOST_PAGES; page++) {
      const raw = await request(`series/${id}/episodes/default${language}?page=${page}`);
      if (raw === null) return null;
      const { data, links } = pageSchema.parse(raw);
      original ??= data.series?.originalLanguage ?? null;
      for (const one of data.episodes) {
        const episode = episodeSchema.safeParse(one).data;
        if (episode) found.push(episode);
      }
      if (!links?.next || data.episodes.length === 0) break;
    }
    return { episodes: found, original };
  }

  async function episodes(id: number): Promise<EpisodeInfo[] | null> {
    const own = await listOf(id, "");
    if (!own) return null;
    const isEnglish = own.original === null || own.original === "eng";
    const english = isEnglish ? null : await listOf(id, "/eng");
    const keyOf = (one: { seasonNumber: number; number: number }) =>
      `${one.seasonNumber}/${one.number}`;
    const translated = new Map(english?.episodes.map((one) => [keyOf(one), one]));
    const found = new Map(
      own.episodes.map((one): [string, EpisodeInfo] => [
        keyOf(one),
        {
          season: one.seasonNumber,
          episode: one.number,
          name: translated.get(keyOf(one))?.name ?? one.name,
          airDate: dayFrom(one.aired),
          overview: translated.get(keyOf(one))?.overview ?? one.overview,
          runtimeMinutes: one.runtime || null,
        },
      ]),
    );
    return [...found.values()];
  }

  return {
    search: (name: string) => once(`search ${name}`, () => search(name)),
    episodes: (id: number) => once(`episodes ${id}`, () => episodes(id)),
    /** Fails when TheTVDB does not accept the key. */
    check: async () => void (await token()),
  };
}

/** What is known about a series in the library, to find it in TheTVDB. */
export interface WantedSeries {
  names: readonly (string | null)[];
  year: number | null;
  isWeb: boolean;
  /** Its numbers in TheTVDB, as TVmaze and TMDB know them. */
  tvdb: readonly (number | null)[];
}

export interface TvdbChoice {
  id: number;
  /** Found by its name alone, so its episodes have to prove that it is the right one. */
  isGuess: boolean;
  /** It also began when the series in the library did. Without that, a title has to prove a guess. */
  isSameYear: boolean;
}

/**
 * Whether the name of a video has the title of an episode in this list. Numbers prove nothing: many
 * series have a first season with five episodes, and series of other countries share names in
 * translation.
 */
export function hasTitleFrom(
  episodes: EpisodeInfo[],
  names: readonly (string | null)[],
  videos: readonly Omit<NamedVideo, "id">[],
): boolean {
  const endings = sharedEndings(
    videos.map(({ path }) => path),
    names,
  );
  if (videos.some(({ path }) => episodeByTitle(path, [...names], episodes, {}, endings)))
    return true;
  // These are compared by their titles too, although they have numbers.
  const places = placesByName(
    names,
    episodes,
    videos.map((video, i) => ({ ...video, id: String(i) })),
  );
  return [...places.values()].some(({ reason }) => reason === null || reason === "other-number");
}

const MOST_GUESSES = 3;

/** The series that it can be in TheTVDB. The other sources mostly know its number there. */
export async function tvdbChoices(
  tvdb: Pick<Tvdb, "search">,
  { names, year, isWeb, tvdb: ids }: WantedSeries,
): Promise<TvdbChoice[]> {
  const known = [...new Set(ids)].flatMap((id) =>
    id ? [{ id, isGuess: false, isSameYear: false }] : [],
  );
  if (known.length > 0) return known;
  const wanted = new Set(names.flatMap((name) => (name && normalizeName(name)) || []));
  const found = new Map<number, boolean>();
  for (const name of new Set(names)) {
    if (!name) continue;
    for (const result of await tvdb.search(name)) {
      if (!result.names.some((one) => wanted.has(normalizeName(one)))) continue;
      // When a web series began is mostly a guess.
      const isKnown = year !== null && result.year !== null;
      const isSameYear = isKnown && Math.abs(year - result.year!) <= 1;
      if (isWeb || !isKnown || isSameYear) found.set(result.id, isSameYear);
    }
  }
  return [...found]
    .slice(0, MOST_GUESSES)
    .map(([id, isSameYear]) => ({ id, isGuess: true, isSameYear }));
}
