/** Finds the numbers of an episode whose file has only its title, such as "Show - The Big Day". */
import type { EpisodeInfo } from "../format.ts";
import type { EpisodeNumber } from "../viewing.ts";
import { episodesFor, type Sources } from "./check.ts";
import type { Looked } from "./look-again.ts";
import { normalizeName, parseEpisode, splitPath } from "./names.ts";

/** From here on a name describes the copy and not the video. */
const RELEASE =
  /[\s._[(-]+(?:\d{3,4}[pi]|4k|uhd|web[ ._-]?(?:dl|rip)|hdtv|pdtv|blu-?ray|b[dr]rip|dvd-?rip|[xh][ .]?26[45]|hevc|xvid|divx)(?![\p{L}\d]).*$/iu;
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]/g;
/** A date or a number in front of the title. */
const LEADING_NUMBER = /^\d+(?:[\s._-]+\d+)*[\s._-]+(?=\S)/;
/** Many shows have several of these, so they say nothing. */
const GENERIC = /^(?:(?:episode|chapter|folge|פרק)?\d+|tba|tbd)$/;
const SEASON_FOLDER = /^(?:season|series|staffel|saison|temporada|עונה|s)[ ._-]*(\d+)$/i;

/** At the end it is the year of the video. After the name of the show it would be the show's. */
const LAST_YEAR = /\(((?:19|20)\d{2})\)$/;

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
function withoutShow(name: string, shows: string[]): string {
  const plain = normalizeName(name);
  for (const show of shows) {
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
  return [...new Set(wanted.map(keyOf))].filter((key) => /\p{L}/u.test(key) && !GENERIC.test(key));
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
): EpisodeNumber | null {
  const shows = showsFrom(showNames);
  const { folders, stem } = splitPath(path);
  // Where seasons are years, the year tells an episode from its later remake with the same title.
  const last = LAST_YEAR.exec(stem.trim()) ?? LAST_YEAR.exec(stem.replace(RELEASE, ""));
  const year = Number(last?.[1]);
  const ofYear = episodes.filter((one) => one.season === year);
  const named = (ofYear.length > 0 ? ofYear : episodes).flatMap(({ season, episode, name }) =>
    name ? [{ season, episode, ...titleKeys(name, shows) }] : [],
  );
  const inFolder = SEASON_FOLDER.exec(folders.at(-1)?.trim() ?? "")?.[1];
  const season = inFolder === undefined ? guess.season : Number(inFolder);

  for (const key of fileKeys(path, shows)) {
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
 * Claude, but not than those in the file name. A title that fits also confirms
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
