/** Music videos by album and by performer, and the concerts of a performer. */
import { nameId, performerId } from "./album-folders.ts";
import { SECTIONS, sortItems, type SortId } from "./browse.ts";
import { withoutArticle, type Catalog, type Item } from "./catalog.ts";
import { withoutGuests } from "./identify/wikipedia.ts";
import { albumOfCover } from "./posters.ts";

interface Group {
  /** For lists of posters. Never the same as the key of an item. */
  key: string;
  /** In the address of its page. */
  id: string;
  name: string;
  /** In the order they came out, and those of an album folder first, in the order of their files. */
  videos: Item[];
  /** The one whose cover, or still image, stands for all of them. */
  pictured: Item;
}

export interface Album extends Group {
  type: "album";
  year: number | null;
  /** Null when several performers are on it. */
  performer: string | null;
}

export interface Performer extends Group {
  type: "performer";
}

export type MusicGroup = Album | Performer;
export const isMusicGroup = (shown: object): shown is MusicGroup => "videos" in shown;

export interface Music {
  /** By ID, in alphabetical order. */
  albums: ReadonlyMap<string, Album>;
  performers: ReadonlyMap<string, Performer>;
  /** By the key of a video. */
  albumOf: ReadonlyMap<string, Album>;
  performerOf: ReadonlyMap<string, Performer>;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: { name: string }, b: { name: string }) =>
  collator.compare(withoutArticle(a.name), withoutArticle(b.name));
/** Without a year, last. */
export const byYear = (a: { name: string; year: number | null }, b: typeof a): number =>
  (a.year ?? 9999) - (b.year ?? 9999) || byName(a, b);

const byTrack = (a: Item, b: Item): number =>
  (a.albumFolder?.position ?? 1e9) - (b.albumFolder?.position ?? 1e9) || byYear(a, b);

/** The spelling that most of them have. */
function commonest(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return names.reduce((a, b) => (counts.get(b)! > counts.get(a)! ? b : a));
}

function collect(pairs: [string | null, Item][]): [string, Item[]][] {
  const groups = new Map<string, Item[]>();
  for (const [id, item] of pairs)
    if (id !== null) groups.set(id, [...(groups.get(id) ?? []), item]);
  return [...groups];
}

function inOrder<T extends MusicGroup>(groups: T[]) {
  const sorted = groups.toSorted(byName);
  return {
    byId: new Map(sorted.map((group) => [group.id, group])),
    ofVideo: new Map(sorted.flatMap((group) => group.videos.map(({ key }) => [key, group]))),
  };
}

/** With a poster, and if possible one that is preferred, or else with a still image. */
const bestPicture = (videos: Item[], isPreferred: (video: Item) => unknown): Item =>
  videos.find((video) => video.posterPath && isPreferred(video)) ??
  videos.find((video) => video.posterPath) ??
  videos.find((video) => video.stillFrom) ??
  videos[0]!;

function findMusic(items: readonly Item[]): Music {
  const videos = items.filter((item) => SECTIONS.music(item) && item.owned);
  const nameKey = (item: Item) =>
    item.album === null
      ? null
      : `${(item.albumFolder ? item.albumFolder.performer : performerId(item)) ?? ""}/${nameId(item.album)}`;
  // The cover of a song in a folder can be that of another album or of a single.
  const numberOf = ({ albumFolder, posterPath }: Item) =>
    albumFolder ? albumFolder.releaseGroup : albumOfCover(posterPath);
  // MusicBrainz tells albums of the same name apart, and knows the one that several performers share.
  // The name only serves videos without a cover, which join the others of their album.
  const numbers = new Map<string, string>();
  for (const item of videos) {
    const [number, name] = [numberOf(item), nameKey(item)];
    if (number && name && !numbers.has(name)) numbers.set(name, number);
  }
  const albumId = (item: Item) => {
    const name = nameKey(item);
    return name && (numberOf(item) ?? numbers.get(name) ?? name);
  };
  const albums = inOrder(
    collect(videos.map((item) => [albumId(item), item])).map(([id, own]): Album => {
      const performers = new Set(own.map(performerId));
      const years = own.flatMap(({ albumYear }) => albumYear ?? []);
      return {
        type: "album",
        key: `album_${id}`,
        id,
        name: commonest(own.map(({ album }) => album!)),
        year: years.length > 0 ? Math.min(...years) : null,
        performer:
          performers.size === 1 && own[0]!.performer
            ? commonest(own.map(({ performer }) => withoutGuests(performer!)))
            : null,
        videos: own.toSorted(byTrack),
        pictured: bestPicture(own.toSorted(byYear), (video) =>
          video.hasAlbumText ? albumOfCover(video.posterPath) : null,
        ),
      };
    }),
  );
  const performers = inOrder(
    collect(videos.map((item) => [performerId(item), item])).map(([id, own]): Performer => ({
      type: "performer",
      key: `performer_${id}`,
      id,
      name: commonest(own.map(({ performer }) => withoutGuests(performer!))),
      videos: own.toSorted(byYear),
      // An album that others share, such as a soundtrack, says less about a performer.
      pictured: bestPicture(own.toSorted(byYear), ({ key }) => albums.ofVideo.get(key)?.performer),
    })),
  );
  return {
    albums: albums.byId,
    albumOf: albums.ofVideo,
    performers: performers.byId,
    performerOf: performers.ofVideo,
  };
}

const known = new WeakMap<Catalog, Music>();
/** Worked out once for each catalog. */
export function musicOf(catalog: Catalog): Music {
  const music = known.get(catalog) ?? findMusic(catalog.items);
  known.set(catalog, music);
  return music;
}

/** The videos of a performer by album, the oldest first, those without a known album, and concerts. */
export function discography({ albumOf }: Music, { videos }: Performer) {
  const albums = new Map<Album, Item[]>();
  const others: Item[] = [];
  const concerts: Item[] = [];
  for (const video of videos) {
    const album = albumOf.get(video.key);
    if (video.isConcert) concerts.push(video);
    else if (album) albums.set(album, [...(albums.get(album) ?? []), video]);
    else others.push(video);
  }
  return {
    albums: [...albums]
      .map(([album, own]) => ({ album, videos: own }))
      .toSorted((a, b) => byYear(a.album, b.album)),
    others,
    concerts,
  };
}

export const MUSIC_VIEWS = {
  performers: "Performers",
  albums: "Albums",
  concerts: "Concerts",
  videos: "All videos",
} as const;
export type MusicView = keyof typeof MUSIC_VIEWS;
export const isMusicView = (view: string | null): view is MusicView =>
  view !== null && Object.hasOwn(MUSIC_VIEWS, view);

/** The views that show several videos as one. */
export type GroupView = "performers" | "albums";
export const isGroupView = (view: MusicView | null): view is GroupView =>
  view === "performers" || view === "albums";

/** What each view is about. Concerts are on no album. */
export const isInMusicView = ({ isConcert }: Item, view: MusicView): boolean =>
  view === "concerts" ? isConcert : view !== "albums" || !isConcert;

/** What each of these views can be sorted by. Any other choice sorts it by name. */
export const MUSIC_SORTS: Record<GroupView, SortId[]> = {
  performers: ["name", "added"],
  albums: ["name", "added", "year", "performer"],
};

/**
 * Puts the videos of each performer or album together, and sorts. The videos that have none follow.
 * With filters, a group has only the videos that pass.
 */
export function gatherMusic(
  music: Music,
  items: Item[],
  view: GroupView,
  sort: SortId,
  descending: boolean,
): { groups: MusicGroup[]; others: Item[] } {
  const groupOf: ReadonlyMap<string, MusicGroup> =
    view === "albums" ? music.albumOf : music.performerOf;
  const passing = new Set(items.map(({ key }) => key));
  const groups = [...new Set(items.flatMap((item) => groupOf.get(item.key) ?? []))].map(
    (group) => ({ ...group, videos: group.videos.filter(({ key }) => passing.has(key)) }),
  );
  const direction = descending ? -1 : 1;
  const valueOf = (group: MusicGroup): number | string | null => {
    if (sort === "added") return Math.max(...group.videos.map(({ addedAt }) => addedAt));
    if (group.type === "performer") return 0;
    return sort === "year" ? group.year : sort === "performer" ? group.performer : 0;
  };
  // Those without a value come last in both directions, and equal ones stay alphabetical.
  const byValue = (a: MusicGroup, b: MusicGroup): number => {
    const [x, y] = [valueOf(a), valueOf(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return typeof x === "string"
      ? direction * collator.compare(withoutArticle(x), withoutArticle(String(y)))
      : direction * (x - Number(y));
  };
  const isByName = !MUSIC_SORTS[view].includes(sort) || sort === "name";
  const isReversed = descending && isByName;
  return {
    groups: groups.toSorted((a, b) =>
      isByName ? (isReversed ? byName(b, a) : byName(a, b)) : byValue(a, b) || byName(a, b),
    ),
    others: sortItems(
      items.filter(({ key }) => !groupOf.has(key)),
      sort,
      descending,
    ),
  };
}
