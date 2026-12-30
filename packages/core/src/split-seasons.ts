/**
 * Sets of videos that came out between two seasons, such as the shorts in a folder "Season 1.5 -
 * Shorts". Records and marks hold whole numbers only, so season 1.5 is saved as 10015, which no real
 * season has.
 */
import { splitPath } from "./identify/names.ts";

const FIRST = 10_000;
const LAST = FIRST + 999;
const FOLDER =
  /^(?:season|series|staffel|saison|temporada|עונה)[ ._-]*(\d{1,2}(?:\.[1-9])?)(?:\s*[-–—:]\s*(\S.*))?$/i;
/** Nothing sets these apart from the specials that any series has. */
const ORDINARY = /^(?:specials?|extras?|bonus)$/i;

/** Whether this is the saved number of a set between two seasons. */
export const isSplitSeason = (season: number): boolean => season > FIRST && season <= LAST;

/** What a season is called and sorted by: 1.5 for 10015, and any other number as it is. */
export const seasonNumber = (season: number): number =>
  isSplitSeason(season) ? (season - FIRST) / 10 : season;

/** The number to save for "1.5" or "2". Null for anything else. */
export function savedSeason(text: string): number | null {
  const match = /^(\d+)(?:\.(\d))?$/.exec(text.trim());
  if (!match) return null;
  const [whole, part] = [Number(match[1]), Number(match[2] ?? 0)];
  if (part === 0) return whole;
  return whole < 100 ? FIRST + whole * 10 + part : null;
}

/** The season that the name of a folder gives, and what the folder calls it: "Shorts". */
export function seasonOfFolder(name: string): { season: number; label: string | null } | null {
  const match = FOLDER.exec(name.trim());
  const season = match && savedSeason(match[1]!);
  return season === null ? null : { season, label: match![2]?.trim() ?? null };
}

/**
 * What the folder of a video calls its set, when that is not one of the regular seasons: "Shorts" in
 * "Season 0 - Shorts". Null for ordinary specials, and when the folder is about another season.
 */
export function setLabel(path: string, season: number): string | null {
  if (season !== 0 && !isSplitSeason(season)) return null;
  const folder = seasonOfFolder(splitPath(path).folders.at(-1) ?? "");
  if (folder?.season !== season || !folder.label || ORDINARY.test(folder.label)) return null;
  return folder.label;
}
