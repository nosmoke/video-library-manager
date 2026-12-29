/** Finds the numbers of an episode whose file has only its title, such as "Show - The Big Day". */
import type { EpisodeInfo } from "../format.ts";
import type { EpisodeNumber } from "../viewing.ts";
import { episodesFor, type Sources } from "./check.ts";
import type { Looked } from "./look-again.ts";
import { normalizeName, parseEpisode, splitPath } from "./names.ts";

/** From here on a name describes the copy and not the video. */
export const RELEASE =
  /[\s._[(-]+(?:\d{3,4}[pi]|4k|uhd|web[ ._-]?(?:dl|rip)|hdtv|pdtv|blu-?ray|b[dr]rip|dvd-?rip|[xh][ .]?26[45]|hevc|xvid|divx)(?![\p{L}\d]).*$/iu;
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]/g;
/** A date or a number in front of the title. */
export const LEADING_NUMBER = /^\d+(?:[\s._-]+\d+)*[\s._-]+(?=\S)/;
/** Many shows have several of these, so they say nothing. */
const GENERIC = /^(?:(?:episode|chapter|folge|פרק)?\d+|tba|tbd)$/;
export const SEASON_FOLDER = /^(?:season|series|staffel|saison|temporada|עונה|s)[ ._-]*(\d+)$/i;

/** At the end it is the year of the video. After the name of the show it would be the show's. */
const LAST_YEAR = /\(((?:19|20)\d{2})\)$/;

/** Whether a title says which episode it is, unlike "Episode 3". */
export const isTelling = (key: string): boolean => /\p{L}/u.test(key) && !GENERIC.test(key);

const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Spaces and the word "part" are written in many ways, so they do not count. */
const keyOf = (name: string) =>
  normalizeName(name)
    .replace(/(?<= )(?:part|pt) (?=\S+$)/, "")
    .replaceAll(" ", "");

/** The names of a show, ready for `withoutShow`. The longest comes first. */
export const showsFrom = (names: readonly (string | null | undefined)[]): string[] =>
  [...new Set(names.map((name) => normalizeName(name ?? "").replace(/s$/, "")))]
    .filter(Boolean)
    .toSorted((a, b) => b.length - a.length);

/** Removes the name of the show, also in the plural, from both ends of a name. */
export function withoutShow(name: string, shows: string[]): string {
  const plain = normalizeName(name);
  for (const show of shows) {
    // Most names do not have it, and this is asked very often.
    if (!plain.includes(show)) continue;
    const pattern = `${escape(show)}s?`;
    const rest = plain
      .replace(new RegExp(`^${pattern}(?: |$)`, "u"), "")
      .replace(new RegExp(`(?:^| )${pattern}$`, "u"), "");
    if (rest !== plain) return rest;
  }
  return plain;
}

/** What a title is compared by: all of it, and then without what is in brackets. */
export const titleKeys = (name: string, shows: string[]) => ({
  exact: keyOf(withoutShow(name, shows)),
  loose: keyOf(withoutShow(name.replace(BRACKETS, " "), shows)),
});

type TitleKeys = ReturnType<typeof titleKeys>;
/** Those of the last series, because each of its videos is compared with the same episodes. */
let lastKeys = { shows: "", byName: new Map<string, TitleKeys>() };

function knownTitleKeys(name: string, shows: string[]): TitleKeys {
  const of = shows.join("\n");
  if (lastKeys.shows !== of) lastKeys = { shows: of, byName: new Map() };
  const known = lastKeys.byName.get(name) ?? titleKeys(name, shows);
  lastKeys.byName.set(name, known);
  return known;
}

/** What a file name could have as its title, the most exact first. */
export function fileKeys(path: string, shows: string[]): string[] {
  const { stem } = splitPath(path);
  const short = stem.replace(RELEASE, "");
  const bare = short.replace(BRACKETS, " ");
  const wanted = [stem, short, bare, bare.replace(LEADING_NUMBER, "")].map((name) =>
    withoutShow(name, shows),
  );
  // A number can also stand between the show and the title.
  wanted.push(wanted.at(-1)!.replace(LEADING_NUMBER, ""));
  // So can "in", as in "Show in The Big Day". Last, because a title can begin with it.
  const plain = normalizeName(bare.replace(LEADING_NUMBER, ""));
  for (const show of shows) {
    const title = plain.replace(new RegExp(`^${escape(show)}s? in (?=.)`, "u"), "");
    if (title !== plain) wanted.push(title);
  }
  return [...new Set(wanted.map(keyOf))].filter(isTelling);
}

/** The file name to compare: with what is in brackets, and without it. */
function plainNames(path: string) {
  const short = splitPath(path).stem.replace(RELEASE, "");
  return { whole: normalizeName(short), bare: normalizeName(short.replace(BRACKETS, " ")) };
}

/** Fewer words or files could be parts of titles, such as "Part 2" after several of them. */
const ENDING_WORDS = 3;
const ENDING_FILES = 5;

/** What many files of one show have after their titles, by the names without brackets. */
export interface SharedEndings {
  endings: ReadonlySet<string>;
  /** Shorter ends of those, which files with other words before them have: "Told by Cats". */
  tails: ReadonlySet<string>;
  /** Names that differ only in brackets, such as two films of one name with their years. */
  repeated: ReadonlySet<string>;
}

/**
 * Finds words that end many file names of a show, such as "in 30 Seconds" in "The Big Day in 30
 * Seconds". Such an ending starts where the words before it differ from file to file. The name of the
 * show is none, or "2 Show" would be one after "Kite 2 Show" and "Harbor 2 Show".
 */
export function sharedEndings(
  paths: readonly string[],
  names: readonly (string | null | undefined)[],
): SharedEndings {
  const shows = showsFrom(names);
  const wholes = new Map<string, Set<string>>();
  for (const path of paths) {
    const { whole, bare } = plainNames(path);
    wholes.set(bare, (wholes.get(bare) ?? new Set()).add(whole));
  }
  const before = new Map<string, { files: number; words: Set<string> }>();
  for (const name of wholes.keys()) {
    const words = withoutShow(name, shows).split(" ");
    for (let i = 1; i <= words.length - ENDING_WORDS; i++) {
      const ending = words.slice(i).join(" ");
      const known = before.get(ending) ?? { files: 0, words: new Set() };
      known.files++;
      known.words.add(words[i - 1]!);
      before.set(ending, known);
    }
  }
  const endings = [...before].flatMap(([ending, { files, words }]) =>
    files >= ENDING_FILES && words.size * 2 > files ? [ending] : [],
  );
  return {
    endings: new Set(endings),
    tails: new Set(
      endings.flatMap((ending) => {
        const words = ending.split(" ");
        return words.slice(ENDING_WORDS).map((_, i) => words.slice(i + 1).join(" "));
      }),
    ),
    repeated: new Set([...wholes].flatMap(([bare, { size }]) => (size > 1 ? [bare] : []))),
  };
}

/** The name without words that many files have after the title, or null when it has none of them. */
export function withoutTail(name: string, { tails }: SharedEndings): string | null {
  const words = normalizeName(name).split(" ");
  const at = words.findIndex((_, i) => i > 0 && tails.has(words.slice(i).join(" ")));
  return at < 0 ? null : words.slice(0, at).join(" ");
}

/** Like `fileKeys`, for a name whose ending many files share. */
function keysWithoutEnding(
  path: string,
  shows: string[],
  { endings, repeated }: SharedEndings,
  episodes: readonly EpisodeInfo[],
): string[] {
  const { whole, bare } = plainNames(path);
  const words = bare.split(" ");
  // The shortest: a longer one has the end of a title too, such as "2 in 30 Seconds".
  let ending: string | undefined;
  for (let i = words.length - ENDING_WORDS; i > 0 && ending === undefined; i--) {
    const end = words.slice(i).join(" ");
    if (endings.has(end)) ending = end;
  }
  if (ending === undefined) return [];
  const tail = ` ${ending}`;
  // Then it belongs to the titles.
  if (episodes.some(({ name }) => name && normalizeName(name).endsWith(tail))) return [];
  return (repeated.has(bare) ? [whole] : [whole, bare])
    .filter((name) => name.endsWith(tail))
    .map((name) => keyOf(withoutShow(name.slice(0, -tail.length), shows)))
    .filter(isTelling);
}

/**
 * The episode with the title that the file name has. Null when there is none,
 * or when several have it and neither the folder nor `guess` tells which.
 */
export function episodeByTitle(
  path: string,
  showNames: (string | null | undefined)[],
  episodes: EpisodeInfo[],
  guess: { season?: number | null | undefined; episode?: number | null | undefined } = {},
  shared?: SharedEndings,
): EpisodeNumber | null {
  const shows = showsFrom(showNames);
  const { folders, stem } = splitPath(path);
  // Where seasons are years, the year tells an episode from its later remake with the same title.
  const last = LAST_YEAR.exec(stem.trim()) ?? LAST_YEAR.exec(stem.replace(RELEASE, ""));
  const year = Number(last?.[1]);
  const ofYear = episodes.filter((one) => one.season === year);
  const named = (ofYear.length > 0 ? ofYear : episodes).flatMap(({ season, episode, name }) =>
    name ? [{ season, episode, ...knownTitleKeys(name, shows) }] : [],
  );
  const inFolder = SEASON_FOLDER.exec(folders.at(-1)?.trim() ?? "")?.[1];
  const season = inFolder === undefined ? guess.season : Number(inFolder);

  const keys = fileKeys(path, shows);
  if (shared) keys.push(...keysWithoutEnding(path, shows, shared, episodes));
  for (const key of keys) {
    for (const form of ["exact", "loose"] as const) {
      let same = named.filter((one) => one[form] === key);
      if (same.length > 1) same = same.filter((one) => one.season === season);
      if (same.length > 1) same = same.filter((one) => one.episode === guess.episode);
      if (same.length === 1) return { season: same[0]!.season, episode: same[0]!.episode };
      if (named.some((one) => one[form] === key)) return null;
    }
  }
  return null;
}

/** How sure it is that a video is the episode whose title it has. */
export const TITLE_CONFIDENCE = 0.9;

/**
 * Numbers an episode by its title. That is more certain than numbers from
 * Claude. Names with numbers are compared in episodes-by-name.ts. A title that fits also confirms
 * the show, so it settles what was unsure only for want of the numbers.
 */
export async function withEpisodeTitle(
  sources: Sources,
  { item, answer, found }: Looked,
): Promise<Looked> {
  const same = { item, answer, found };
  const { details } = found;
  const [file] = item.files;
  if (!details || details.ref?.type === "movie" || answer.role !== "main") return same;
  if (answer.kind !== "series" || item.isSeries || !file || parseEpisode(file.path)) return same;
  const number = episodeByTitle(
    file.path,
    [answer.title, answer.originalTitle, ...details.names],
    (await episodesFor(sources, details)) ?? [],
    answer,
  );
  if (!number) return same;
  const { episodeEnd: _, ...rest } = answer;
  return {
    item,
    answer: { ...rest, ...number, confidence: Math.max(answer.confidence, TITLE_CONFIDENCE) },
    found: found.doubt === "episodes" ? { ...found, doubt: null } : found,
  };
}
