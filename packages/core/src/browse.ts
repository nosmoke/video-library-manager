/** Sections, filters and sorting for the poster grid. */
import { isDiscOnly, isPurchaseOnly, type Item } from "./catalog.ts";
import type { TitleKind } from "./format.ts";
import { AWARDS, awardsIn, type OmdbFacts } from "./omdb-facts.ts";
import { HDR_NAMES, quality } from "./quality.ts";
import { languageName, SOUNDS, trackLanguages, trackSounds } from "./tracks.ts";

export const SECTIONS = {
  movies: (item: Item) => item.kind === "movie" && !item.isConcert && !item.isMusical,
  series: (item: Item) => item.kind === "series" && !item.isWeb,
  "web-series": (item: Item) => item.isWeb,
  shorts: (item: Item) => item.kind === "short",
  /** The titles that have trailers, here or in YouTube, so that a trailer leads to its movie. */
  trailers: (item: Item) => item.trailers > 0 || item.youtubeTrailers.length > 0,
  music: (item: Item) => item.kind === "music-video" || item.isConcert,
  musicals: (item: Item) => item.isMusical,
  "stand-up": (item: Item) => item.kind === "stand-up",
  "home-videos": (item: Item) => item.kind === "home-video",
  other: (item: Item) => item.kind === "other" || item.kind === null,
} as const;
export type SectionId = keyof typeof SECTIONS;

export const KIND_LABELS: Record<TitleKind, string> = {
  movie: "Movie",
  series: "TV series",
  short: "Short",
  "music-video": "Music video",
  "stand-up": "Stand-up",
  "home-video": "Home video",
  other: "Other",
};
export const WEB_SERIES_LABEL = "Web series";
export const CONCERT_LABEL = "Concert";
export const MUSICAL_LABEL = "Staged musical";

/** What an item is, for people. */
export const kindLabel = ({
  kind,
  isWeb,
  isConcert,
  isMusical,
}: Pick<Item, "kind" | "isWeb" | "isConcert" | "isMusical">): string | null => {
  if (isWeb) return WEB_SERIES_LABEL;
  if (isMusical) return MUSICAL_LABEL;
  return isConcert ? CONCERT_LABEL : kind && KIND_LABELS[kind];
};

function ageGroup(age: number | null): string {
  if (age === null) return "Not rated";
  if (age <= 6) return "Everyone";
  if (age <= 12) return "7 to 12";
  if (age <= 15) return "13 to 15";
  return age <= 17 ? "16 to 17" : "18 and over";
}

/** One filter. An item passes when any of its values is chosen, or has all that are if `every` is set. */
export interface Facet {
  id: string;
  label: string;
  values: (item: Item) => string[];
  /** The order of its values. Without it, the most common comes first. */
  order?: string[] | "descending";
  /** Has too many values to list them all, so a person types a part of one. */
  typed?: boolean;
  /** Each further value narrows the results, instead of adding to them. */
  every?: boolean;
}

const one = (value: string | null): string[] => (value === null ? [] : [value]);

/** What has not been read has no value, so that it never counts as having none. */
const languagesOr = (none: string, tracks: string[] | null): string[] =>
  tracks === null ? [] : tracks.length === 0 ? [none] : trackLanguages(tracks);

/**
 * A score has the value of every step that it reaches, so "IMDb 7+" also finds an 8. Each value names
 * its source, because it is often shown without the name of its filter.
 */
function scoreFacet(
  id: string,
  label: string,
  name: string,
  steps: number[],
  unit: string,
  scoreOf: (omdb: OmdbFacts) => number | null,
): Facet {
  const all = steps.map((least) => ({ least, value: `${name} ${least}${unit}+` }));
  return {
    id,
    label,
    values: ({ omdb }) => {
      const score = omdb && scoreOf(omdb);
      return score === null ? [] : all.flatMap(({ least, value }) => (score >= least ? value : []));
    },
    order: all.map(({ value }) => value),
  };
}

export const FACETS: Facet[] = [
  {
    id: "type",
    label: "Type",
    values: (item) => [kindLabel(item) ?? "Not identified"],
  },
  { id: "genre", label: "Genre", values: (item) => item.genres, every: true },
  {
    id: "language",
    label: "Original language",
    values: (item) => one(item.language && languageName(item.language)),
  },
  {
    id: "decade",
    label: "Decade",
    values: (item) => (item.year === null ? [] : [`${Math.floor(item.year / 10)}0s`]),
    order: "descending",
  },
  scoreFacet("imdb", "IMDb score", "IMDb", [9, 8.5, 8, 7.5, 7, 6, 5], "", ({ imdb }) => imdb),
  scoreFacet(
    "rotten-tomatoes",
    "Rotten Tomatoes score",
    "Rotten Tomatoes",
    [95, 90, 80, 70, 60, 40],
    "%",
    ({ rottenTomatoes }) => rottenTomatoes,
  ),
  scoreFacet(
    "metacritic",
    "Metacritic score",
    "Metacritic",
    [90, 80, 70, 60, 40],
    "",
    ({ metacritic }) => metacritic,
  ),
  {
    id: "awards",
    label: "Awards",
    values: ({ omdb }) => awardsIn(omdb?.awards ?? null),
    order: [...AWARDS],
  },
  { id: "performer", label: "Performer", values: (item) => one(item.performer), typed: true },
  { id: "album", label: "Album", values: (item) => one(item.album), typed: true },
  { id: "director", label: "Director", values: (item) => item.directors, typed: true },
  { id: "writer", label: "Writer or creator", values: (item) => item.writers, typed: true },
  { id: "actor", label: "Actor", values: (item) => item.actors, typed: true },
  {
    id: "quality",
    label: "Quality",
    values: (item) => one(quality(item.height)),
    order: ["4K", "1440p", "1080p", "720p", "SD"],
  },
  {
    id: "hdr",
    label: "HDR",
    // Dolby Vision is a kind of HDR. Without a value for the others, a library that has only one
    // kind would not get this filter.
    values: ({ hdr, hasVideo, isAudioOnly }) =>
      hdr
        ? [...new Set([HDR_NAMES.hdr, HDR_NAMES[hdr]])]
        : hasVideo && !isAudioOnly
          ? ["No HDR"]
          : [],
    order: [...Object.values(HDR_NAMES), "No HDR"],
  },
  {
    id: "audio",
    label: "Audio language",
    values: (item) => languagesOr("No audio", item.audio),
  },
  {
    id: "sound",
    label: "Sound",
    values: (item) => trackSounds(item.audio ?? []),
    order: SOUNDS,
  },
  {
    id: "subtitles",
    label: "Subtitles",
    values: (item) => languagesOr("No subtitles", item.subtitles),
  },
  {
    id: "age",
    label: "Age rating",
    values: (item) => [ageGroup(item.minimumAge)],
    order: ["Everyone", "7 to 12", "13 to 15", "16 to 17", "18 and over", "Not rated"],
  },
  {
    id: "library",
    label: "In your library",
    values: (item) => [item.owned ? "Yes" : "No"],
    order: ["Yes", "No"],
  },
  {
    id: "video",
    label: "Video file",
    values: (item) => [
      item.hasVideo
        ? "Yes"
        : isPurchaseOnly(item)
          ? "Only on YouTube"
          : isDiscOnly(item)
            ? "Only on disc"
            : "No",
    ],
    order: ["Yes", "Only on YouTube", "Only on disc", "No"],
  },
];

/** The chosen values by facet ID. */
export type Selection = ReadonlyMap<string, ReadonlySet<string>>;

function passes(item: Item, facets: Facet[], selection: Selection, except?: string): boolean {
  return facets.every((facet) => {
    const chosen = selection.get(facet.id);
    if (!chosen?.size || facet.id === except) return true;
    const values = facet.values(item);
    return facet.every
      ? [...chosen].every((value) => values.includes(value))
      : values.some((value) => chosen.has(value));
  });
}

export const filterItems = (items: Item[], facets: Facet[], selection: Selection): Item[] =>
  items.filter((item) => passes(item, facets, selection));

export interface FacetOption {
  value: string;
  /** How many items it would show, given the other filters, and the other values where all must fit. */
  count: number;
  chosen: boolean;
}

/** The choices of each filter. One that makes no difference here is left out. */
export function facetOptions(
  items: Item[],
  facets: Facet[],
  selection: Selection,
): { facet: Facet; options: FacetOption[] }[] {
  return facets.flatMap((facet) => {
    const chosen = selection.get(facet.id) ?? new Set<string>();
    const counts = new Map([...chosen].map((value) => [value, 0]));
    for (const item of items) {
      const passing = passes(item, facets, selection, facet.every ? undefined : facet.id);
      for (const value of facet.values(item))
        counts.set(value, (counts.get(value) ?? 0) + (passing ? 1 : 0));
    }
    if (counts.size < 2 && chosen.size === 0) return [];
    const { order } = facet;
    const options = [...counts]
      .map(([value, count]) => ({ value, count, chosen: chosen.has(value) }))
      .toSorted((a, b) =>
        order === "descending"
          ? b.value.localeCompare(a.value, "en", { numeric: true })
          : order
            ? order.indexOf(a.value) - order.indexOf(b.value)
            : b.count - a.count || a.value.localeCompare(b.value, "en"),
      );
    return [{ facet, options }];
  });
}

export const SORTS = {
  name: { label: "Name", descending: false },
  added: { label: "File date", descending: true },
  year: { label: "Year", descending: true },
  length: { label: "Length", descending: true },
  performer: { label: "Performer", descending: false },
  color: { label: "Color", descending: false },
  imdb: { label: "IMDb score", descending: true },
  "rotten-tomatoes": { label: "Rotten Tomatoes score", descending: true },
  metacritic: { label: "Metacritic score", descending: true },
} as const;
export type SortId = keyof typeof SORTS;

const SORT_VALUES: Record<SortId, (item: Item) => number | string | null> = {
  name: () => null, // the catalog is in this order already
  // All discs come at once, and would hide which videos are new.
  added: (item) => (item.owned && !item.hasVideo ? null : item.addedAt),
  year: (item) => item.year,
  length: (item) => item.durationSeconds,
  performer: (item) => item.performer,
  color: () => null, // only the interface sees the posters
  imdb: ({ omdb }) => omdb?.imdb ?? null,
  "rotten-tomatoes": ({ omdb }) => omdb?.rottenTomatoes ?? null,
  metacritic: ({ omdb }) => omdb?.metacritic ?? null,
};

/** The sorts that only some libraries have something for. */
const OPTIONAL_SORTS: SortId[] = ["performer", "imdb", "rotten-tomatoes", "metacritic"];

/** What these items can be sorted by. */
export const sortsFor = (items: readonly Item[]): SortId[] =>
  (Object.keys(SORTS) as SortId[]).filter(
    (id) => !OPTIONAL_SORTS.includes(id) || items.some((item) => SORT_VALUES[id](item) !== null),
  );

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Sorts items that are in catalog order. Items without a value come last in
 * both directions, and equal ones stay alphabetical. `colors` has a number for
 * each poster, by the key of its item.
 */
export function sortItems(
  items: Item[],
  sort: SortId,
  descending: boolean,
  colors?: ReadonlyMap<string, number>,
): Item[] {
  if (sort === "name") return descending ? items.toReversed() : items;
  const direction = descending ? -1 : 1;
  const valueOf =
    sort === "color" ? (item: Item) => colors?.get(item.key) ?? null : SORT_VALUES[sort];
  return items
    .map((item) => ({ item, value: valueOf(item) }))
    .toSorted((a, b) => {
      if (a.value === null || b.value === null)
        return Number(a.value === null) - Number(b.value === null);
      return typeof a.value === "string"
        ? direction * collator.compare(a.value, String(b.value))
        : direction * (a.value - Number(b.value));
    })
    .map(({ item }) => item);
}
