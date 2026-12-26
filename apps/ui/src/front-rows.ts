/** The rows to flick through in Front row, for Home and for each section. */
import {
  SECTIONS,
  isDiscOnly,
  sortItems,
  type Catalog,
  type Item,
  type SectionId,
} from "@vlm/core";
import { SECTION_INFO } from "./browsing.ts";

export interface FrontRowOf {
  /** Stays the same while the library changes. */
  id: string;
  name: string;
  /** At least one. */
  items: Item[];
  /** What to say about an item in this row, such as which episode is next. */
  notes?: ReadonlyMap<string, string[]>;
}

/** The series to go on with. What was stopped in the middle is in a row before it. */
export const CONTINUE_ROW = "continue";

/** The sections that have a row on Home, in this order. Trailers belong to other titles. */
export const HOME_SECTIONS: SectionId[] = [
  "movies",
  "series",
  "web-series",
  "stand-up",
  "music",
  "musicals",
  "shorts",
  "home-videos",
  "other",
];

const MOST_NEW = 40;
/** A genre with fewer titles is no row to flick through. */
const LEAST_IN_GENRE = 3;
const MOST_GENRES = 16;

/** The section whose wall has an item. */
export const sectionOf = (item: Item): SectionId =>
  HOME_SECTIONS.find((id) => SECTIONS[id](item)) ?? "other";

/** What is only on disc comes last. */
const newest = (items: Item[]) => sortItems(items, "added", true);
/** The discs come from DVD Profiler all at once, so none of them is news. */
const newVideos = (items: Item[]) =>
  newest(items.filter((item) => !isDiscOnly(item))).slice(0, MOST_NEW);

const filled = (rows: FrontRowOf[]) => rows.filter(({ items }) => items.length > 0);

/** `personal` are the rows of this profile, such as its favorites, and come first. */
export function homeRows({ items }: Pick<Catalog, "items">, personal: FrontRowOf[]): FrontRowOf[] {
  const owned = newest(items.filter((item) => item.owned));
  const sections = HOME_SECTIONS.map((id) => ({
    id,
    name: SECTION_INFO[id].label,
    items: owned.filter(SECTIONS[id]),
  }));
  const isMixed = sections.filter((row) => row.items.length > 0).length > 1;
  return filled([
    ...personal,
    ...(isMixed ? [{ id: "new", name: "New", items: newVideos(owned) }] : []),
    ...sections,
  ]);
}

/** `pool` is all that the section has, in alphabetical order. */
export function sectionRows(
  section: SectionId,
  pool: Item[],
  personal: FrontRowOf[],
): FrontRowOf[] {
  const items = section === "trailers" ? pool : pool.filter((item) => item.owned);
  const shown = new Set(items);
  const genres = new Map<string, Item[]>();
  for (const item of items)
    for (const genre of item.genres) {
      const known = genres.get(genre);
      if (known) known.push(item);
      else genres.set(genre, [item]);
    }
  const byGenre = [...genres]
    .filter(([, those]) => those.length >= LEAST_IN_GENRE)
    .toSorted(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b, "en"))
    .slice(0, MOST_GENRES);
  return filled([
    ...personal.map((row) => ({ ...row, items: row.items.filter((item) => shown.has(item)) })),
    { id: "new", name: "New", items: newVideos(items) },
    ...byGenre.map(([genre, those]) => ({
      id: `genre ${genre}`,
      name: genre,
      items: sortItems(those, "year", true),
    })),
    { id: "all", name: "A to Z", items },
  ]);
}
