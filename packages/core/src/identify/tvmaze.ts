/**
 * TVmaze, the source for series. Its data is CC BY-SA 4.0, so it needs a credit
 * and may be shown to Claude.
 */
import { z } from "zod";
import type { EpisodeInfo } from "../format.ts";
import {
  LookupError,
  dayFrom,
  list,
  maybeText,
  namesOfPeople,
  remembering,
  yearOf,
  type Candidate,
  type TitleDetails,
} from "./tmdb.ts";

/** What other databases call a show. */
export interface ExternalIds {
  imdb: string | null;
  tvdb: number | null;
}

/** A search result. */
export interface TvmazeShow {
  id: number;
  name: string;
  year: number | null;
  country: string | null;
  /** The English name of the language, as TVmaze gives it. */
  language: string | null;
  genres: string[];
  overview: string | null;
  /** How well known it is, 0 to 100. */
  weight: number;
  posterPath: string | null;
}
export type TvmazeDetails = TitleDetails & {
  tvmaze: { id: number; posterPath: string | null };
  episodes: EpisodeInfo[];
  external: ExternalIds;
  country: string | null;
};

const person = z.object({ name: maybeText });
const place = z.object({ country: z.object({ name: maybeText }).nullish() }).nullish();
const showSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1),
  type: maybeText,
  language: maybeText,
  genres: list(z.string()),
  premiered: maybeText,
  status: maybeText,
  weight: z.number().nullish(),
  network: place,
  webChannel: place,
  externals: z.object({ thetvdb: z.number().int().nullish(), imdb: maybeText }).nullish(),
  image: z.object({ medium: maybeText }).nullish(),
  summary: maybeText,
});
type RawShow = z.infer<typeof showSchema>;
const detailsSchema = showSchema.extend({
  _embedded: z.object({
    images: list(
      z.object({
        type: maybeText,
        main: z.boolean().nullish(),
        resolutions: z.object({ original: z.object({ url: maybeText }).nullish() }).nullish(),
      }),
    ),
    cast: list(z.object({ person })),
    crew: list(z.object({ type: maybeText, person })),
    akas: list(z.object({ name: z.string(), country: z.object({ name: z.string() }).nullish() })),
    episodes: list(
      z.object({
        season: z.number().int().nonnegative(),
        // Specials have none, and other sources number them differently.
        number: z.number().int().nonnegative().nullish(),
        name: maybeText,
        airdate: maybeText,
        runtime: z.number().int().nonnegative().nullish(),
        summary: maybeText,
      }),
    ),
  }),
});

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
}; // prettier-ignore

/** Summaries are HTML. React shows the result as text, so this need not make it safe. */
export const plainText = (html: string | null): string | null =>
  html
    ?.replace(/<[^>]*>/g, " ")
    .replace(/&(?:#(\d{1,6})|(\w+));/g, (all, code?: string, name?: string) =>
      code ? String.fromCodePoint(Number(code)) : (ENTITIES[name!] ?? all),
    )
    .replace(/\s+/g, " ")
    .trim() || null;

let languageCodes: Map<string, string> | null = null;
/** "he" for "Hebrew"; null for a name that the standard list does not have. */
export function languageCode(name: string | null): string | null {
  if (!languageCodes) {
    languageCodes = new Map();
    const names = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
    const letters = "abcdefghijklmnopqrstuvwxyz";
    for (const a of letters)
      for (const b of letters) {
        // Some old codes are other spellings of a newer one.
        const code = Intl.getCanonicalLocales(a + b)[0]!;
        const known = names.of(code)?.toLowerCase();
        if (known && !languageCodes.has(known)) languageCodes.set(known, code);
      }
  }
  return languageCodes.get(name?.toLowerCase() ?? "") ?? null;
}

/** "481/1204342.jpg", the part of an image's address that differs. */
const posterPathOf = (address: string | null | undefined): string | null =>
  /\/(\d+\/\d+\.\w+)$/.exec(address ?? "")?.[1] ?? null;

function genresOf({ type, genres }: RawShow): string[] {
  // "Scripted" says nothing, but "Animation" and "Documentary" do.
  const all = type && type !== "Scripted" ? [type, ...genres] : genres;
  return [
    ...new Set(all.map((genre) => (genre === "Science-Fiction" ? "Science Fiction" : genre))),
  ];
}

const showFrom = (raw: RawShow): TvmazeShow => ({
  id: raw.id,
  name: raw.name,
  year: yearOf(raw.premiered),
  country: raw.network?.country?.name ?? raw.webChannel?.country?.name ?? null,
  language: raw.language,
  genres: genresOf(raw),
  overview: plainText(raw.summary),
  weight: raw.weight ?? 0,
  posterPath: posterPathOf(raw.image?.medium),
});

export const showCandidate = (show: TvmazeShow): Candidate => ({
  type: "tv",
  id: show.id,
  name: show.name,
  originalName: show.name,
  year: show.year,
  votes: show.weight,
  posterPath: show.posterPath,
  overview: show.overview,
});

/**
 * Shows are mostly listed under their original name in Latin letters. Names
 * for no country in particular are English ones.
 */
function namesFrom(
  { name, language, country }: TvmazeShow,
  akas: z.infer<typeof detailsSchema>["_embedded"]["akas"],
) {
  if (language === "English") return { originalName: name, englishName: name };
  const own = akas.filter((aka) => country && aka.country?.name === country);
  const isOtherScript = (aka: { name: string }) => /[^\p{Script=Latin}\P{L}]/u.test(aka.name);
  return {
    originalName: (own.find(isOtherScript) ?? own[0])?.name ?? name,
    englishName: akas.find((aka) => !aka.country && !isOtherScript(aka))?.name ?? name,
  };
}

/** TVmaze allows at least 20 requests in 10 seconds from one address. */
const MOST = 18;
const PERIOD = 10_000;
/** When the latest requests of this app were made, whoever made them. */
const latest: number[] = [];

export type Tvmaze = ReturnType<typeof createTvmaze>;

/** Remembers what it was asked, so use a new one for each piece of work. */
export function createTvmaze({
  fetch: get = (url: string, init: RequestInit) => fetch(url, init),
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
} = {}) {
  /** Null when TVmaze does not have it. */
  async function request(path: string): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      const start = Math.max(now, (latest.at(-MOST) ?? 0) + PERIOD);
      latest.push(start);
      latest.splice(0, latest.length - MOST);
      if (start > now) await wait(start - now);
      let response: Response;
      try {
        response = await get(`https://api.tvmaze.com/${path}`, {
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new LookupError("offline", "TVmaze could not be reached.");
      }
      if (response.ok) return response.json();
      if (response.status === 404) return null;
      const isBusy = response.status === 429 || response.status >= 500;
      if (!isBusy)
        throw new LookupError("failed", `TVmaze answered with error ${response.status}.`);
      if (attempt === 3) throw new LookupError("offline", "TVmaze is too busy to answer.");
      await wait(2 ** attempt * 2000);
    }
  }

  const once = remembering();

  const search = (name: string): Promise<TvmazeShow[]> =>
    once(`search ${name}`, async () => {
      const found = await request(`search/shows?${new URLSearchParams({ q: name }).toString()}`);
      return list(z.unknown())
        .parse(found)
        .flatMap((raw) => {
          const result = z.object({ show: showSchema }).safeParse(raw).data;
          return result ? [showFrom(result.show)] : [];
        });
    });

  /** Everything about a show, with its episodes. */
  const details = (id: number): Promise<TvmazeDetails | null> =>
    once(`show ${id}`, async () => {
      const raw = await request(
        `shows/${id}?embed[]=akas&embed[]=episodes&embed[]=cast&embed[]=crew&embed[]=images`,
      );
      if (raw === null) return null;
      const found = detailsSchema.parse(raw);
      const show = showFrom(found);
      const { akas, cast, crew, images } = found._embedded;
      const backgrounds = images.filter(({ type }) => type === "background");
      const art = backgrounds.find(({ main }) => main) ?? backgrounds[0];
      const language = languageCode(show.language);
      const episodes = found._embedded.episodes.flatMap((episode): EpisodeInfo[] =>
        typeof episode.number === "number"
          ? [
              {
                season: episode.season,
                episode: episode.number,
                name: episode.name,
                airDate: dayFrom(episode.airdate),
                overview: plainText(episode.summary),
                runtimeMinutes: episode.runtime || null,
              },
            ]
          : [],
      );
      const counts = new Map<number, number>();
      for (const { season, episode } of episodes)
        counts.set(season, Math.max(episode, counts.get(season) ?? 0));
      return {
        ref: null,
        tvmaze: { id: show.id, posterPath: show.posterPath },
        name: show.name,
        ...namesFrom(show, akas),
        listedName: null,
        language,
        year: show.year,
        genres: show.genres,
        overview: show.overview,
        minimumAge: null,
        ratingLabel: null,
        posterPath: null,
        artPath: posterPathOf(art?.resolutions?.original?.url),
        people: {
          directors: [],
          // "Developer" is who made it from something else, such as a foreign series.
          writers: namesOfPeople(
            crew
              .filter(({ type }) => type === "Creator" || type === "Developer")
              .map((each) => each.person),
            "writers",
          ),
          actors: namesOfPeople(
            cast.map((each) => each.person),
            "actors",
          ),
        },
        seasons: [...counts.keys()],
        isEnded: found.status === "Ended",
        names: [show.name, ...akas.map((aka) => aka.name)],
        runtimeMinutes: null,
        episodeCounts: counts,
        episodes,
        country: show.country,
        external: { imdb: found.externals?.imdb ?? null, tvdb: found.externals?.thetvdb ?? null },
      };
    });

  /** The number of the show that another database knows by these IDs. */
  async function lookup({ imdb, tvdb }: ExternalIds): Promise<number | null> {
    for (const query of [tvdb && `thetvdb=${tvdb}`, imdb && `imdb=${encodeURIComponent(imdb)}`]) {
      if (!query) continue;
      const found = await once(query, () => request(`lookup/shows?${query}`));
      const id = z.object({ id: z.number().int().positive() }).safeParse(found).data?.id;
      if (id) return id;
    }
    return null;
  }

  return { search, details, lookup };
}
