/** Finds titles by any of their names, their people, year or files. */
import { withoutArticle, type Catalog, type Item } from "./catalog.ts";
import { episodesIn } from "./search-episodes.ts";

/**
 * Text reduced to what people type: no accents, Hebrew vowel points, case or
 * punctuation. "Amélie’s" becomes "amelies".
 */
export function searchable(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}'’`׳״]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

interface SearchText {
  names: string[];
  /** Names, performer, album and year. The leading space makes every word start with one. */
  about: string;
  /** One for each person, also with a leading space. */
  people: string[];
  files: string | null;
}

const texts = new WeakMap<Item, SearchText>();

function textOf(item: Item): SearchText {
  let text = texts.get(item);
  if (!text) {
    const names = [item.name, withoutArticle(item.name), ...item.otherNames].map(searchable);
    const about = [
      ...names,
      searchable(item.performer ?? ""),
      searchable(item.album ?? ""),
      item.year ?? "",
    ].join(" ");
    const people = [...new Set([...item.directors, ...item.writers, ...item.actors])].map(
      (name) => ` ${searchable(name)}`,
    );
    text = { names: [...new Set(names)], about: ` ${about}`, people, files: null };
    texts.set(item, text);
  }
  return text;
}

function filesText(item: Item, catalog: Catalog): string {
  const text = textOf(item);
  text.files ??= (item.target.type === "title" ? (catalog.filesOf.get(item.target.id) ?? []) : [])
    .map((file) => searchable(`${file.path} ${file.label ?? ""} ${file.edition ?? ""}`))
    .join(" ");
  return text.files;
}

/** Higher is better, and 0 is no match. */
function score(item: Item, catalog: Catalog | null, whole: string, words: string[]): number {
  const { names, about, people } = textOf(item);
  if (names.includes(whole)) return 7;
  if (names.some((name) => name.startsWith(whole))) return 6;
  if (names.some((name) => name.includes(` ${whole}`))) return 5;
  if (words.every((word) => about.includes(` ${word}`))) return 4;
  // All words must be in the name of one person, or "chris evans" finds two others.
  if (people.some((person) => words.every((word) => person.includes(` ${word}`)))) return 4;
  if (words.every((word) => about.includes(word))) return 3;
  // "spiderman" also finds "Spider-Man", and the other way around.
  const joined = whole.replaceAll(" ", "");
  if (joined.length > 3 && names.some((name) => name.replaceAll(" ", "").includes(joined)))
    return 2;
  const files = catalog ? filesText(item, catalog) : "";
  const isSomewhere = (word: string) =>
    about.includes(word) ||
    files.includes(word) ||
    people.some((person) => person.includes(` ${word}`));
  // "matrix reeves" is a title and a person. Two people are told apart by the check above.
  const isAbout = words.some((word) => about.includes(` ${word}`) || files.includes(word));
  if (isAbout && words.every(isSomewhere)) return 1;
  return catalog && episodesIn(item, catalog, whole, words).length > 0 ? 1 : 0;
}

/** Whether a title has a name with these words together in it, so that it is likely the one meant. */
export function isNamed(item: Item, query: string): boolean {
  const whole = searchable(query);
  return whole !== "" && score(item, null, whole, whole.split(" ")) >= 5;
}

/** Best matches first. Nothing typed finds nothing. File names can be left out. */
export function searchCatalog(catalog: Catalog, query: string, withFiles = true): Item[] {
  const whole = searchable(query);
  if (whole === "") return [];
  const words = whole.split(" ");
  return catalog.items
    .map((item) => ({ item, score: score(item, withFiles ? catalog : null, whole, words) }))
    .filter((match) => match.score > 0)
    .toSorted((a, b) => b.score - a.score || Number(b.item.owned) - Number(a.item.owned))
    .map(({ item }) => item);
}
