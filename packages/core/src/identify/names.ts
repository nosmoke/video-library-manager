/** What can be read from a file name with certainty, without asking Claude. */

import { isDiscFolder, namedPath } from "../discs.ts";
import { isAudioFile } from "../paths.ts";
import { isSplitSeason, savedSeason, seasonOfFolder } from "../split-seasons.ts";

/** Shows that never had seasons often use the year. */
const EPISODE =
  /(?<![a-z0-9])s(\d{1,2}|(?:19|20)\d{2})[ ._-]*e(\d{1,4})(?:[ ._-]*(?:-|e|-[ ._]*e)(\d{1,4})(?!\d|p))?/i;
const EPISODE_X = /(?<![a-z0-9])(\d{1,2})x(\d{2,3})(?:-(?:\d{1,2}x)?(\d{2,3}))?(?![a-z0-9])/i;
/** The episode numbers in a name, the clearest form first. */
export const EPISODE_NUMBERS: readonly RegExp[] = [EPISODE, EPISODE_X];
/** "Show - 8.13 - Title". It could be a date or a version, so the folder has to name the same season. */
const EPISODE_DOTTED = /(?<=\s[-–—]\s+)(\d{1,2})\.(\d{1,3})(?=\s+[-–—]\s)/;
/** "Show - 1.5x01 - Title". The folder has to name the same season, because "5.1x264" is no episode. */
const EPISODE_SPLIT =
  /(?<![a-z0-9])s?(\d{1,2}\.[1-9])[ ._-]*[xe](\d{1,3})(?:-(?:\d{1,2}\.\dx)?(\d{2,3}))?(?![a-z0-9])/i;
/** The parts of one episode can be numbered as if they were several: "4x23 Part 1", "4x24 Part 2". */
export const withoutEpisodeNumbers = (name: string): string =>
  EPISODE_NUMBERS.reduce((rest, pattern) => rest.replace(pattern, "#"), name);
const SEASON_FOLDER =
  /^(season|series|staffel|saison|temporada|עונה)[ ._-]*\d+$|^s\d{1,2}$|^specials$/i;
const SEASON_NUMBER = /^(?:season|series|staffel|saison|temporada|עונה|s)[ ._-]*(\d+)$/i;
const EXTRA =
  /(?<![\p{L}\d])(trailers?|teasers?|promos?|featurettes?|extras?|bonus|behind[ ._-]the[ ._-]scenes|making[ ._-]of|deleted[ ._-]scenes?|interviews?|bloopers?|gag[ ._-]reel|recap|sample)(?![\p{L}\d])/iu;

/** Whether a folder is only a season, so that the series is named by the folder it is in. */
const isSeasonFolder = (name: string): boolean =>
  SEASON_FOLDER.test(name.trim()) || isSplitSeason(seasonOfFolder(name)?.season ?? 0);

/** Whether the name of a file or folder says that it is an extra. */
export const saysExtra = (name: string): boolean => EXTRA.test(name);

/** Lower case, without accents, punctuation or a leading article. For comparing only. */
export function normalizeName(name: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return plain.replace(/^(the|a|an) (?=.)/, "");
}

export function splitPath(path: string): { folders: string[]; stem: string } {
  const named = namedPath(path);
  const folders = (named || path).split("/");
  const file = folders.pop() ?? "";
  // The name of a folder has no extension, but can end like one: "Movie.2009".
  if (isDiscFolder(path)) return { folders, stem: file };
  return { folders, stem: file.replace(/\.[a-z0-9]{2,5}$/i, "") };
}

export interface EpisodeName {
  season: number;
  episode: number;
  episodeEnd: number | null;
  /** Same for every episode of one series in one place, whatever its season. */
  group: string;
}

/** Where the numbers of an episode are in its file name, or in `name`, which is that name made readable. */
export function episodeNumbersIn(
  path: string,
  name: string = splitPath(path).stem,
): RegExpExecArray | null {
  const split = EPISODE_SPLIT.exec(name);
  if (split) {
    const folder = seasonOfFolder(splitPath(path).folders.at(-1) ?? "");
    if (folder?.season === savedSeason(split[1]!)) return split;
  }
  for (const pattern of EPISODE_NUMBERS) {
    const match = pattern.exec(name);
    if (match) return match;
  }
  const dotted = EPISODE_DOTTED.exec(name);
  if (!dotted) return null;
  const season = SEASON_NUMBER.exec(splitPath(path).folders.at(-1)?.trim() ?? "")?.[1];
  return season !== undefined && Number(season) === Number(dotted[1]) ? dotted : null;
}

/**
 * The last episode in a name with a number for each of its episodes: "1x02 - The Mill - 1x03 - The
 * Barn". `match` is the first number. Null unless all others count on from it. What is in brackets
 * can be the number of the same episode in another list.
 */
function lastNumberIn(name: string, match: RegExpExecArray): number | null {
  const rest = name.slice(match.index + match[0].length).replace(/\([^()]*\)|\[[^[\]]*\]/g, " ");
  for (const pattern of EPISODE_NUMBERS) {
    const first = Number(match[3] ?? match[2]);
    let last = first;
    for (const more of rest.matchAll(new RegExp(pattern, "gi"))) {
      if (Number(more[1]) !== Number(match[1]) || Number(more[2]) !== last + 1) return null;
      last = Number(more[3] ?? more[2]);
    }
    if (last > first) return last;
  }
  return null;
}

/** Whether each episode in a file has a number of its own in its name, unlike "1x02-03". */
export function numbersEach(path: string): boolean {
  const match = episodeNumbersIn(path);
  return match !== null && lastNumberIn(splitPath(path).stem, match) !== null;
}

/** What follows the numbers in a name. The numbers of further episodes become " - ". */
export function textAfterNumbers(name: string, match: RegExpExecArray): string {
  const rest = name.slice(match.index + match[0].length);
  if (lastNumberIn(name, match) === null) return rest;
  return EPISODE_NUMBERS.reduce(
    (text, { source }) => text.replace(new RegExp(`[\\s._–—-]*${source}[\\s._–—-]*`, "gi"), " - "),
    rest,
  );
}

/**
 * Reads names such as "Show.S01E02-E03.mkv", "Show 1x02.avi" and, in the folder of season 1,
 * "Show - 1.02 - Title.mkv". "Show 1.5x01.mkv" needs the folder of season 1.5; see split-seasons.ts.
 * Returns null for anything less clear, for extras, which need a closer look, and for music.
 */
export function parseEpisode(path: string): EpisodeName | null {
  if (isAudioFile(path)) return null;
  const { folders, stem } = splitPath(path);
  const match = episodeNumbersIn(path);
  if (!match) return null;
  const parents = folders.filter((folder) => !isSeasonFolder(folder));
  const show = normalizeName(stem.slice(0, match.index));
  // Only the nearest folder: a whole library may be inside one called "Extras".
  const folder = folders.at(-1) ?? "";
  // The word can also be part of the show's own name.
  const isExtra = EXTRA.test(folder) && normalizeName(folder) !== show;
  if (isExtra || EXTRA.test(stem.slice(match.index))) return null;
  const [season, episode] = [savedSeason(match[1]!)!, Number(match[2])];
  const end = lastNumberIn(stem, match) ?? (match[3] === undefined ? null : Number(match[3]));
  return {
    season,
    episode,
    episodeEnd: end !== null && end > episode && end - episode < 30 ? end : null,
    group: `${parents.join("/").toLowerCase()}|${show}`,
  };
}

/** A readable name for a video that nothing else is known about. */
export function nameFromPath(path: string): string {
  const { stem } = splitPath(path);
  const spaced = stem.includes(" ") ? stem : stem.replace(/[._]+/g, " ");
  return spaced.trim() || path;
}
