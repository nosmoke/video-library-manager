/** Movies that belong together, such as "Rocky", as one poster and one page. */
import { withoutArticle, type Catalog, type Item } from "./catalog.ts";
import { sortItems, type SortId } from "./browse.ts";

/** One film series with the movies of it that are in the library, always at least two. */
export interface FilmSeries {
  /** For lists of posters. Never the same as the key of an item. */
  key: string;
  /** In the address of its page. */
  id: string;
  name: string;
  posterPath: string | null;
  /** In the order they came out. */
  movies: Item[];
}

/** What a list of posters shows. */
export type Shown = Item | FilmSeries;
export const isFilmSeries = (shown: Shown): shown is FilmSeries => "movies" in shown;
export const itemsOf = (shown: Shown): Item[] => (isFilmSeries(shown) ? shown.movies : [shown]);

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const byRelease = (a: Item, b: Item) =>
  (a.year ?? 9999) - (b.year ?? 9999) || collator.compare(a.name, b.name);

/** The film series of a catalog, by ID. One with a single movie here is not worth a page. */
export function findFilmSeries(items: readonly Item[]): ReadonlyMap<string, FilmSeries> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (item.kind !== "movie" || !item.owned || !item.filmSeries) continue;
    const group = groups.get(item.filmSeries.id);
    if (group) group.push(item);
    else groups.set(item.filmSeries.id, [item]);
  }
  const found = new Map<string, FilmSeries>();
  for (const [id, group] of groups) {
    if (group.length < 2) continue;
    const movies = group.toSorted(byRelease);
    const posters = movies.map((movie) => movie.filmSeries!.posterPath);
    found.set(id, {
      key: `films_${id}`,
      id,
      name: movies[0]!.filmSeries!.name,
      posterPath: posters.find((poster) => poster !== null) ?? null,
      movies,
    });
  }
  return found;
}

/**
 * Puts the movies of each film series together, and sorts. With filters, `items`
 * may have only one movie of a film series, which is then shown by itself.
 */
export function gather(
  { filmSeries }: Pick<Catalog, "filmSeries">,
  items: Item[],
  sort: SortId,
  descending: boolean,
): Shown[] {
  const counts = new Map<string, number>();
  const seriesOf = (item: Item) => filmSeries.get(item.filmSeries?.id ?? "");
  const isMovieOf = (item: Item, series: FilmSeries | undefined): series is FilmSeries =>
    series !== undefined && series.movies.includes(item);
  for (const item of items) {
    const series = seriesOf(item);
    if (isMovieOf(item, series)) counts.set(series.id, (counts.get(series.id) ?? 0) + 1);
  }
  // The first movie in this order stands for all of them, such as the newest by date added.
  const placed = new Set<string>();
  const shown = sortItems(items, sort, descending).flatMap((item): Shown[] => {
    const series = seriesOf(item);
    if (!isMovieOf(item, series) || counts.get(series.id)! < 2) return [item];
    if (placed.has(series.id)) return [];
    placed.add(series.id);
    return [series];
  });
  if (sort !== "name" || placed.size === 0) return shown;
  const direction = descending ? -1 : 1;
  return shown
    .map((each) => ({ each, name: withoutArticle(each.name) }))
    .toSorted((a, b) => direction * collator.compare(a.name, b.name))
    .map(({ each }) => each);
}
