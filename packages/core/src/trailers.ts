/**
 * Trailers in YouTube, for titles without a trailer file. Which ones comes from TMDB, or from a search
 * in YouTube where TMDB has none. Only the index holds them, because they are looked up again anyway.
 */
import type { TitleEntry } from "./compact-index.ts";
import type { TitleKind } from "./format.ts";
import { normalizeName } from "./identify/names.ts";
import type { TrailerCandidate } from "./identify/tmdb.ts";
import type { Youtube } from "./identify/youtube.ts";
import { omdbSource } from "./omdb-facts.ts";
import { number, pack, text, texts, unpack } from "./packed.ts";

export interface TrailerFacts {
  /** What was looked up; see trailerSource. Another one means that the title was corrected since. */
  of: string;
  /** 0 when none of them plays any more, so that others are looked for soon. */
  checkedAt: number;
  /** The videos in YouTube, the best one first. The others are for when it does not play. */
  ids: string[];
  /** They are from a search in YouTube and not from TMDB, so its rule of 30 days applies. */
  isFromSearch: boolean;
  /** When YouTube was searched, or 0. */
  searchedAt: number;
  /** Those that did not play here. */
  broken: string[];
}

export const packTrailers = (facts: TrailerFacts): string =>
  pack([
    facts.of,
    Math.floor(facts.checkedAt / 1000),
    facts.ids,
    facts.isFromSearch ? 1 : null,
    Math.floor(facts.searchedAt / 1000) || null,
    facts.broken.length > 0 ? facts.broken : null,
  ]);

export const isVideoId = (id: string): boolean => /^[\w-]{11}$/.test(id);

export function unpackTrailers(packed: string): TrailerFacts {
  const at = unpack(packed);
  return {
    of: text(at(0)) ?? "",
    checkedAt: (number(at(1)) ?? 0) * 1000,
    ids: (texts(at(2)) ?? []).filter(isVideoId),
    isFromSearch: at(3) === 1,
    searchedAt: (number(at(4)) ?? 0) * 1000,
    broken: texts(at(5)) ?? [],
  };
}

/** What can have a trailer. A concert is a movie here. */
const KINDS: ReadonlySet<TitleKind> = new Set(["movie", "series", "short", "stand-up"]);

type Known = Pick<TitleEntry, "kind" | "tmdb" | "tvmaze" | "name" | "year">;

/** Its number in a source, or else its name. */
export const trailerSource = (title: Known): string =>
  omdbSource(title) ?? `n${title.year ?? ""} ${title.name}`;

const DAY = 24 * 60 * 60_000;
/** Well within the 30 days that YouTube allows, because the app is not open every day. */
const FOUND_AGAIN = 21 * DAY;
const KEEP_SEARCHED = 30 * DAY;
/** The trailer of a new title often comes later. */
const NONE_AGAIN = { recent: 7 * DAY, old: 60 * DAY };
/** Each search is one of 100 in a day. */
const SEARCH_AGAIN = { recent: 21 * DAY, old: 120 * DAY };

/** Whether those from a search may not be kept any longer. */
export const isTooOld = (
  { isFromSearch, checkedAt }: Pick<TrailerFacts, "isFromSearch" | "checkedAt">,
  now: number,
): boolean => isFromSearch && now - checkedAt >= KEEP_SEARCHED;

/** The videos to offer for a title. */
export const trailersFor = (
  title: Known,
  facts: TrailerFacts | undefined,
  now: number,
): readonly string[] =>
  facts && KINDS.has(title.kind) && facts.of === trailerSource(title) && !isTooOld(facts, now)
    ? facts.ids
    : [];

export interface TrailersDue {
  /** `searchOnly`: TMDB had none not long ago, but YouTube was not searched. */
  fetch: { id: string; searchOnly: boolean }[];
  /** What belongs to no title any more, or to one that has a trailer file by now. */
  remove: string[];
}

/**
 * The titles whose trailer nobody looked for, or too long ago. Those whose trailer stopped playing come
 * first, then what nobody looked for, and of that what is in the library.
 */
export function trailersDue(
  titles: ReadonlyMap<string, Known>,
  facts: ReadonlyMap<string, TrailerFacts>,
  files: { withTrailer: ReadonlySet<string>; owned: ReadonlySet<string> },
  canSearch: boolean,
  now: number,
): TrailersDue {
  const thisYear = new Date(now).getUTCFullYear();
  const isWanted = (id: string) => {
    const title = titles.get(id);
    return title !== undefined && KINDS.has(title.kind) && !files.withTrailer.has(id);
  };
  const fetch = [...titles].flatMap(([id, title]) => {
    if (!isWanted(id)) return [];
    const known = facts.get(id);
    if (known?.of !== trailerSource(title))
      return [{ id, searchOnly: false, rank: files.owned.has(id) ? 1 : 2 }];
    const age = title.year !== null && title.year >= thisYear - 1 ? "recent" : "old";
    const again = known.ids.length > 0 ? FOUND_AGAIN : NONE_AGAIN[age];
    if (now - known.checkedAt >= again)
      return [{ id, searchOnly: false, rank: known.checkedAt === 0 ? 0 : 4 }];
    if (canSearch && known.ids.length === 0 && now - known.searchedAt >= SEARCH_AGAIN[age])
      return [{ id, searchOnly: true, rank: files.owned.has(id) ? 3 : 5 }];
    return [];
  });
  return {
    fetch: fetch
      .toSorted((a, b) => a.rank - b.rank)
      .map(({ id, searchOnly }) => ({ id, searchOnly })),
    remove: [...facts.keys()].filter((id) => !isWanted(id)),
  };
}

/** Whether another search is worth it, also for a title that is looked up for another reason. */
export const maySearchAgain = (
  { year }: Pick<TitleEntry, "year">,
  searchedAt: number,
  now: number,
): boolean => {
  const isRecent = year !== null && year >= new Date(now).getUTCFullYear() - 1;
  return now - searchedAt >= SEARCH_AGAIN[isRecent ? "recent" : "old"];
};

/** After videos did not play. The rest stay, and without a rest others are looked for soon. */
export function withoutBroken(facts: TrailerFacts, broken: readonly string[]): TrailerFacts {
  const ids = facts.ids.filter((id) => !broken.includes(id));
  return {
    ...facts,
    ids,
    checkedAt: ids.length > 0 ? facts.checkedAt : 0,
    broken: [...new Set([...facts.broken, ...broken])].slice(-10),
  };
}

/** How many are kept for one title. */
export const MOST_TRAILERS = 3;

const TRAILER = /(?<!\p{L})(trailer|teaser|טריילר)(?!\p{L})/iu;
/** What people make about a trailer, or in place of one. */
const NOT_ONE =
  /(?<!\p{L})(reactions?|reacts?|reacting|review|breakdown|explained|analysis|parody|spoof|fan[ -]?made|concept|recut|remake of|honest trailers?|side by side|comparison|game ?play|video game|behind the scenes|music from|soundtrack)(?!\p{L})/iu;
/** A whole movie, or something that only starts with a trailer. */
const LONGEST_SECONDS = 8 * 60;

/** Whether a video in YouTube is the trailer of this title, by its name. */
export function isTrailerOf(
  videoName: string,
  names: readonly (string | null)[],
  year: number | null,
): boolean {
  if (!TRAILER.test(videoName)) return false;
  const all = ` ${normalizeName(videoName)} `;
  const years = new Set((videoName.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? []).map(Number));
  return names.some((name) => {
    const plain = name === null ? "" : normalizeName(name);
    if (!plain || !all.includes(` ${plain} `)) return false;
    // The name of the title may have such a word or a year itself.
    if (NOT_ONE.test(videoName) && !NOT_ONE.test(name!)) return false;
    const others = [...years].filter((one) => !name!.includes(String(one)));
    // Some name the year of the trailer, which is often the one before.
    const fits = year !== null && others.some((one) => Math.abs(one - year) <= 1);
    if (others.length > 0 && year !== null && !fits) return false;
    // "Up" and "Heat" are in many names, so more has to fit.
    return plain.includes(" ") || (fits && all.startsWith(` ${plain} `));
  });
}

/** Words that say little about whose channel it is: "Sony Pictures Entertainment" is Sony. */
const GENERAL =
  /(?<!\p{L})(the|pictures?|studios?|entertainment|films?|movies?|productions?|company|co|inc|ltd|llc|corporation|group|media|television|tv|network|official|channel|animation|international|global|usa?|uk|canada|australia|india|deutschland|germany|france|italia|espana)(?!\p{L})/gu;
const ownName = (name: string): string =>
  normalizeName(name).replace(GENERAL, " ").replace(/\s+/g, " ").trim();

/** Who releases trailers for others. TMDB names the companies that made a title, and not always these. */
const STUDIOS: ReadonlySet<string> = new Set(
  [
    "Warner Bros.", "Universal Pictures", "Sony Pictures", "Columbia Pictures", "Paramount Pictures", "Paramount Plus",
    "20th Century Studios", "20th Century Fox", "Walt Disney Studios", "Disney", "Disney Plus", "Pixar", "Marvel", "Star Wars",
    "Lionsgate", "Metro Goldwyn Mayer", "MGM", "Amazon MGM Studios", "Prime Video", "Netflix", "Apple TV", "HBO", "HBO Max",
    "Hulu", "Peacock", "BBC", "Channel 4", "ITV", "FX Networks", "AMC", "Showtime", "Starz", "A24", "NEON",
    "Focus Features", "Searchlight Pictures", "Fox Searchlight", "StudioCanal", "StudiocanalUK", "Miramax", "DreamWorks",
    "Illumination", "Blumhouse", "New Line Cinema", "Summit Entertainment", "Bleecker Street", "Magnolia Pictures",
    "IFC Films", "Roadside Attractions", "Pathe", "Gaumont", "Janus Films", "Criterion Collection", "GKIDS", "Studio Ghibli",
  ].map(ownName),
); // prettier-ignore

/** 0 for the channel of a company that made the title, 1 for that of a known studio, and 2 for any other. */
function strangeness(channel: string | null, companies: readonly string[]): 0 | 1 | 2 {
  const own = channel === null ? "" : ownName(channel);
  if (!own) return 2;
  const isSame = (name: string) => ownName(name).replaceAll(" ", "") === own.replaceAll(" ", "");
  return companies.some(isSame) ? 0 : [...STUDIOS].some(isSame) ? 1 : 2;
}

type Playable = Awaited<ReturnType<Youtube["playable"]>>;

/**
 * The best first: from the channel of whoever made the title, then from that of another studio, then what
 * TMDB calls official, and only then any other. Among equals, trailers come before teasers and English
 * ones before others. What YouTube does not play is left out; without its answer, `playable` is undefined.
 */
export function bestTrailers(
  videos: readonly TrailerCandidate[],
  companies: readonly string[],
  playable: Playable | undefined,
): string[] {
  const rank = ({ id, isOfficial, isTeaser, isEnglish }: TrailerCandidate) => {
    const video = playable?.get(id);
    const from = strangeness(video?.channel ?? null, companies);
    return [
      from < 2 ? from : isOfficial ? 2 : 3,
      Number(isTeaser),
      Number(!isEnglish),
      Number(video?.isLimited ?? false),
    ].reduce((all, one) => all * 4 + one, 0);
  };
  return videos
    .filter(({ id }) => !playable || playable.has(id))
    .toSorted((a, b) => rank(a) - rank(b))
    .slice(0, MOST_TRAILERS)
    .map(({ id }) => id);
}

/** Searches YouTube for the trailer of a title. That costs one of the 100 searches of a day. */
export async function findTrailers(
  youtube: Pick<Youtube, "searchVideos" | "playable">,
  { name, originalName, englishName, year, kind }: TitleEntry,
  companies: readonly string[],
  broken: readonly string[] = [],
): Promise<string[]> {
  const words = [name, year, kind === "series" ? "series" : null, "official trailer"];
  const found = await youtube.searchVideos(words.filter((word) => word !== null).join(" "));
  const fitting = found.filter(
    (video) =>
      isTrailerOf(video.name, [name, originalName, englishName], year) &&
      !broken.includes(video.id),
  );
  if (fitting.length === 0) return [];
  const playable = await youtube.playable(fitting.map(({ id }) => id));
  return bestTrailers(
    fitting
      .filter(({ id }) => (playable.get(id)?.seconds ?? 0) <= LONGEST_SECONDS)
      // Anyone can write "official" in a name, so only the channel counts.
      .map(({ id, name: called }) => ({
        id,
        isOfficial: false,
        isTeaser: !/trailer|טריילר/iu.test(called),
        isEnglish: true,
      })),
    companies,
    playable,
  );
}
