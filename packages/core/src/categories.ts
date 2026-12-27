/** The categories of the menu that each profile can hide, and what belongs to them. */
import { SECTIONS, type SectionId } from "./browse.ts";
import { isDiscOnly, type Catalog, type Item } from "./catalog.ts";

export type CategoryId = SectionId | "missing" | "discs";

/** Saved in profiles, so these IDs are permanent. */
export const CATEGORIES = [...(Object.keys(SECTIONS) as SectionId[]), "missing", "discs"] as const;

export const isCategory = (id: string): id is CategoryId =>
  (CATEGORIES as readonly string[]).includes(id);

/** Leaves out what a newer version may have added. */
export const readCategories = (ids: readonly string[]): ReadonlySet<CategoryId> =>
  new Set(ids.filter(isCategory));

/** Trailers belong to other titles, so they are the section of none. */
const OWN_SECTIONS = (Object.keys(SECTIONS) as SectionId[]).filter((id) => id !== "trailers");

/** The section whose wall has an item. */
export const sectionOf = (item: Item): SectionId =>
  OWN_SECTIONS.find((id) => SECTIONS[id](item)) ?? "other";

/** What is only on disc belongs to its section and to Discs, and needs both. */
export const isInShownCategory = (item: Item, hidden: ReadonlySet<CategoryId>): boolean =>
  !hidden.has(sectionOf(item)) && !(hidden.has("discs") && isDiscOnly(item));

/**
 * The catalog without the titles of hidden categories. The files stay, because they are only looked
 * up by title. Film series are those of movies.
 */
export function withoutCategories(catalog: Catalog, hidden: ReadonlySet<CategoryId>): Catalog {
  if (hidden.size === 0) return catalog;
  const items = catalog.items.filter((item) => isInShownCategory(item, hidden));
  return {
    ...catalog,
    items,
    byKey: new Map(items.map((item) => [item.key, item])),
    filmSeries: hidden.has("movies") ? new Map() : catalog.filmSeries,
  };
}
