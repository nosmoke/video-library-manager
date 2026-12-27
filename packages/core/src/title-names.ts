/** Which of its names a title is shown under. Nothing here is stored, so a change applies at once. */
import type { TitleEntry } from "./compact-index.ts";
import { DEFAULT_LANGUAGES } from "./format.ts";
import { normalizeName } from "./identify/names.ts";
import { baseLanguage, isInLatinLetters } from "./tracks.ts";

type TitleNames = Pick<
  TitleEntry,
  "name" | "originalName" | "listedName" | "englishName" | "language" | "tmdb" | "tvmaze"
>;

const hasOtherLetters = (name: string | null): name is string =>
  name !== null && /[^\p{Script=Latin}\P{L}]/u.test(name);

/** The name in the original language, or null when none is known for certain. */
function ownName({ name, originalName, listedName, tmdb, tvmaze }: TitleNames, language: string) {
  // The original name can be one that was only written in Latin letters.
  if (!isInLatinLetters(language))
    return [name, originalName, listedName].find(hasOtherLetters) ?? null;
  // What TVmaze alone knows as the original name can be any other name in that country.
  return tvmaze && !tmdb ? listedName : originalName;
}

/**
 * The name to show. That is the English one when there is one, or the original one of a title in a
 * language that the person knows.
 */
export function shownName(
  title: TitleNames,
  languages: readonly string[] = DEFAULT_LANGUAGES,
): string {
  const language = title.language && baseLanguage(title.language);
  // An English title has its usual name already, and the original one is a British one at most.
  if (!language || language === "en" || !languages.includes(language)) return title.name;
  return ownName(title, language) ?? title.name;
}

/** Every other name once, the English one first. Two that differ only in signs or accents count as one. */
export function otherNamesOf(title: TitleNames, shown: string): string[] {
  const keyOf = (one: string) => normalizeName(one) || one;
  const names = new Map([[keyOf(shown), shown]]);
  for (const other of [title.name, title.originalName, title.listedName, title.englishName])
    if (other !== null && !names.has(keyOf(other))) names.set(keyOf(other), other);
  return [...names.values()].slice(1);
}
