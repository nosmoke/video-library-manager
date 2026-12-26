/** What a page of posters shows, worked out from its address alone. */
import {
  FACETS,
  CONCERT_LABEL,
  MUSICAL_LABEL,
  MUSIC_SORTS,
  SECTIONS,
  SORTS,
  WEB_SERIES_LABEL,
  facetOptions,
  filterItems,
  gather,
  gatherMusic,
  isGroupView,
  isInMusicView,
  isMusicView,
  musicOf,
  searchCatalog,
  sortItems,
  type Catalog,
  type Facet,
  type Item,
  type MusicView,
  type SectionId,
  type Shown,
  type Selection,
  type SortId,
} from "@vlm/core";
import type { GridShape } from "./grid.tsx";
import type { Route } from "./route.ts";

export interface SectionInfo {
  label: string;
  /** What to call its items: "3 movies". */
  noun: string;
  plural?: string;
  sort: SortId;
  shape: GridShape;
}

export const SECTION_INFO: Record<SectionId, SectionInfo> = {
  movies: { label: "Movies", noun: "movie", sort: "name", shape: "poster" },
  series: { label: "TV series", noun: "series", plural: "series", sort: "name", shape: "poster" },
  "web-series": {
    label: WEB_SERIES_LABEL,
    noun: "web series",
    plural: "web series",
    sort: "name",
    shape: "poster",
  },
  shorts: { label: "Shorts", noun: "short", sort: "name", shape: "poster" },
  trailers: { label: "Trailers", noun: "title", sort: "name", shape: "poster" },
  music: { label: "Music videos", noun: "music video", sort: "performer", shape: "square" },
  musicals: {
    label: `${MUSICAL_LABEL}s`,
    noun: "musical",
    sort: "name",
    shape: "poster",
  },
  "stand-up": { label: "Stand-up", noun: "show", sort: "performer", shape: "poster" },
  "home-videos": { label: "Home videos", noun: "video", sort: "added", shape: "wide" },
  other: { label: "Other", noun: "video", sort: "added", shape: "wide" },
};

/** What a page calls its items, and how it shows them. Music videos can be concerts too. */
export function infoFor(page: string, view: MusicView | null, items: Item[]): SectionInfo | null {
  if (!isSection(page)) return null;
  const info = SECTION_INFO[page];
  if (view === "concerts") return { ...info, noun: CONCERT_LABEL.toLowerCase(), shape: "poster" };
  return view && items.some(({ isConcert }) => isConcert) ? { ...info, noun: "video" } : info;
}

export const isSection = (page: string): page is SectionId => Object.hasOwn(SECTIONS, page);

export const isBrowsing = (page: string): boolean => page === "search" || isSection(page);

/**
 * Whether an address shows its section in full screen, one title at a time. A plain address does. One
 * with filters or a sort shows the wall of posters, unless it says otherwise.
 */
export const isFront = ({ page, query }: Route): boolean =>
  isSection(page) && (query.size === 0 || query.get("show") === "front");

/** The values of the filters in an address, to name what it shows. */
export const filtersIn = ({ query }: Route, facets: Facet[]): string[] =>
  facets.flatMap(({ id }) => query.getAll(id).filter((value) => value !== ANY));

/** In the address, for a filter that was emptied although it starts with a value. */
const ANY = "any";

/** In the address, for search results in order of relevance. */
export const BEST_MATCH = "match";

/** Sections start with what is in the library. Trailers are often all there is of a movie. */
const startsWithOwned = (page: string) => isSection(page) && page !== "trailers";

export interface Browsing {
  /** Before the filters. */
  pool: Item[];
  /** What the filters leave, in order. */
  items: Item[];
  /** In order, with the movies of a film series together, or the videos of an album or performer. */
  shown: Shown[];
  /** What the music videos are shown by. Null in other sections. */
  view: MusicView | null;
  /** How many performers or albums are shown before the videos that have none. */
  groups: number;
  selection: Selection;
  /** Null for search results in order of relevance. */
  sort: SortId | null;
  descending: boolean;
  facets: Facet[];
}

/** `facets` are the filters there are, those of the profile included. `colors` is for sorting. */
export function browse(
  catalog: Catalog,
  { page, query }: Route,
  facets = FACETS,
  colors?: ReadonlyMap<string, number>,
): Browsing {
  const chosenView = query.get("view");
  const view = page !== "music" ? null : isMusicView(chosenView) ? chosenView : "performers";
  const pool = isSection(page)
    ? catalog.items.filter(
        (item) => SECTIONS[page](item) && (view === null || isInMusicView(item, view)),
      )
    : searchCatalog(catalog, query.get("q") ?? "");

  const selection = new Map<string, ReadonlySet<string>>();
  for (const { id } of facets) {
    const values = query.getAll(id);
    if (values.length > 0) selection.set(id, new Set(values.filter((value) => value !== ANY)));
  }
  if (startsWithOwned(page) && !selection.has("library"))
    selection.set("library", new Set(["Yes"]));

  const wanted = query.get("sort") ?? "";
  const chosenSort = Object.hasOwn(SORTS, wanted)
    ? (wanted as SortId)
    : isSection(page)
      ? SECTION_INFO[page].sort
      : null;
  const sort =
    chosenSort && isGroupView(view) && !MUSIC_SORTS[view].includes(chosenSort)
      ? "name"
      : chosenSort;
  const descending =
    sort !== null && (query.has("reverse") ? !SORTS[sort].descending : SORTS[sort].descending);
  const filtered = filterItems(pool, facets, selection);
  // Search results by name need the alphabet, not the order of relevance.
  const base = sort !== null && !isSection(page) ? inOrder(catalog, filtered) : filtered;
  const music = isGroupView(view)
    ? gatherMusic(musicOf(catalog), base, view, sort ?? "name", descending)
    : null;
  return {
    pool,
    items: sort === null ? base : sortItems(base, sort, descending, colors),
    shown: music
      ? [...music.groups, ...music.others]
      : sort === null
        ? base
        : page === "movies" && sort !== "color"
          ? gather(catalog, base, sort, descending)
          : sortItems(base, sort, descending, colors),
    view,
    groups: music?.groups.length ?? 0,
    selection,
    sort,
    descending,
    facets,
  };
}

export const optionsFor = ({ pool, facets, selection }: Browsing) =>
  facetOptions(pool, facets, selection);

/** The address after a filter value is chosen or no longer chosen. */
export function toggled(
  { page, query }: Route,
  { selection }: Browsing,
  facetId: string,
  value: string,
): URLSearchParams {
  const next = new URLSearchParams(query);
  const values = new Set(selection.get(facetId));
  if (!values.delete(value)) values.add(value);
  next.delete(facetId);
  const owned = facetId === "library" && startsWithOwned(page);
  if (owned && values.size === 1 && values.has("Yes")) return next;
  if (owned && values.size === 0) next.set(facetId, ANY);
  for (const each of values) next.append(facetId, each);
  return next;
}

/** The address without any filters. */
export function cleared({ query }: Route, { facets }: Browsing): URLSearchParams {
  const next = new URLSearchParams(query);
  for (const { id } of facets) next.delete(id);
  return next;
}

function inOrder(catalog: Catalog, items: Item[]): Item[] {
  const wanted = new Set(items);
  return catalog.items.filter((item) => wanted.has(item));
}
