/**
 * The library as people see it: one item for every title, with what its files
 * say about it, and one for every file that has not been identified yet.
 */
import {
  albumsBySong,
  folderAlbums,
  type AlbumCheck,
  type AlbumFolder,
  type SongAlbum,
} from "./album-folders.ts";
import type { FileEntry, TitleEntry } from "./compact-index.ts";
import { namedPath } from "./discs.ts";
import { findFilmSeries, type FilmSeries } from "./film-series.ts";
import { DEFAULT_LANGUAGES, HDR_KINDS, isExtra, type Hdr, type TitleKind } from "./format.ts";
import { normalizeName } from "./identify/names.ts";
import { targetKey, type ItemTarget } from "./ids.ts";
import type { FilmList } from "./releases.ts";
import { factsFor, type OmdbFacts } from "./omdb-facts.ts";
import { setLabel } from "./split-seasons.ts";
import { otherNamesOf, shownName } from "./title-names.ts";
import { trailersFor, type TrailerFacts } from "./trailers.ts";
import { isAudioFile } from "./paths.ts";
import { episodesOf, isGroup } from "./viewing.ts";

/** What is known about all discs of one title together. */
export interface Physical {
  /** The best first. Empty when DVD Profiler names none. */
  formats: string[];
  /** Of a series. Empty when no season is named. */
  seasons: number[];
  minutes: number | null;
}

/** What is known about all purchases of one title on YouTube together; see purchases.ts. */
export interface Purchased {
  /** The videos on YouTube, the one to play first. */
  videos: { id: string; name: string }[];
  minutes: number | null;
}

export interface CatalogFile extends FileEntry {
  id: string;
}

export interface Item {
  target: ItemTarget;
  /** targetKey(target) */
  key: string;
  name: string;
  /** Its names in other languages, where they differ from the shown one. */
  otherNames: string[];
  /** Null for a file that has not been identified yet. */
  kind: TitleKind | null;
  /** A series made for the internet. */
  isWeb: boolean;
  /** A recorded concert, which is of the kind "movie". */
  isConcert: boolean;
  /** A recorded musical on a stage, which is of the kind "movie". */
  isMusical: boolean;
  /** Music without a picture: none of its files is a video. */
  isAudioOnly: boolean;
  performer: string | null;
  /** The album of a song, by the folder of its music file or else by Wikipedia. */
  album: string | null;
  albumYear: number | null;
  /** Null when its folder is not that of an album. */
  albumFolder: AlbumFolder | null;
  /** The record of the song is about this very album, and may have a text about it. */
  hasAlbumText: boolean;
  year: number | null;
  language: string | null;
  genres: string[];
  /** Empty where nothing is known. */
  directors: string[];
  writers: string[];
  actors: string[];
  minimumAge: number | null;
  posterPath: string | null;
  /** A wide picture without words. */
  artPath: string | null;
  /** The movies it belongs with, also when no others are in the library. */
  filmSeries: {
    id: string;
    name: string;
    posterPath: string | null;
    /** Null when TMDB does not have it. */
    tmdbId: number | null;
  } | null;
  /** Its scores and awards. Null when nobody looked. */
  omdb: OmdbFacts | null;
  /** "m603" or "t1399"; see tmdbKeyOf. */
  tmdb: string | null;
  /** The file whose still image stands in for a poster. */
  stillFrom: string | null;
  /** When that image last changed, or 0. A device may have kept an older one. */
  stillChangedAt: number;
  /** True when it is there as a video or on a disc or was bought, and not only with extras. */
  owned: boolean;
  /** True when the movie, episode or video itself is there as a file, so that it can be played. */
  hasVideo: boolean;
  /** Its DVDs and Blu-rays. Null when there are none. */
  physical: Physical | null;
  /** What the person bought of it on YouTube. Null when nothing. */
  purchased: Purchased | null;
  /** When its newest video came, by the dates of the files; see cameAt. */
  addedAt: number;
  /** Of the longest copy. For a series this is null. */
  durationSeconds: number | null;
  /** Of the best copy. */
  height: number | null;
  /** The best that any copy has. */
  hdr: Hdr | null;
  /**
   * The tracks of all copies and episodes, as in the index. Empty when every
   * one is known to have none, and null when some have not been read.
   */
  audio: string[] | null;
  subtitles: string[] | null;
  episodes: number;
  seasons: number;
  /** The names of all episodes of a series; see readEpisodeNames. */
  episodeNames: readonly string[];
  /** The videos of a series whose episode is not known, or all of a group; see isGroup. */
  unnumbered: number;
  trailers: number;
  /** Videos in YouTube, the best one first. Empty for a title that has a trailer file. */
  youtubeTrailers: readonly string[];
  /** Trailers included. */
  extras: number;
}

export interface Catalog {
  /** In alphabetical order. */
  items: Item[];
  byKey: ReadonlyMap<string, Item>;
  /** By ID. Only those with several movies, here or elsewhere. */
  filmSeries: ReadonlyMap<string, FilmSeries>;
  /** The present files of every title, by path. Missing files are left out. */
  filesOf: ReadonlyMap<string, CatalogFile[]>;
}

export const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** How many videos to name for a title that has no episodes: a web series, or a group. */
export const videosIn = ({
  kind,
  isWeb,
  unnumbered,
}: Pick<Item, "kind" | "isWeb" | "unnumbered">) => (isWeb || kind !== "series" ? unnumbered : 0);

/** Whether a person has it only as a DVD or Blu-ray, so that the app cannot play it. */
export const isDiscOnly = ({
  physical,
  hasVideo,
  purchased,
}: Pick<Item, "physical" | "hasVideo" | "purchased">): boolean =>
  physical !== null && !hasVideo && !purchased;

/** Whether it plays only on YouTube, where the person bought it. */
export const isPurchaseOnly = ({
  hasVideo,
  purchased,
}: Pick<Item, "hasVideo" | "purchased">): boolean => purchased !== null && !hasVideo;

/** "The Harbor" is found under H. */
export const withoutArticle = (name: string): string => name.replace(/^(the|an?)\s+(?=\S)/i, "");

/** The file name without its folder and extension, or the name of the folder that a disc is in. */
export function fileTitle(path: string): string {
  const named = namedPath(path) || path;
  const name = named.slice(named.lastIndexOf("/") + 1);
  if (named !== path) return name;
  return name.replace(/(?<=.)\.[^.\s]{1,5}$/, "");
}

const largest = (values: (number | null)[]): number | null =>
  values.reduce((a, b) => (a === null || (b !== null && b > a) ? b : a), null);

function allTracks(files: (string[] | null)[]): string[] | null {
  const tracks = [...new Set(files.flatMap((each) => each ?? []))];
  return tracks.length === 0 && (files.length === 0 || files.includes(null)) ? null : tracks;
}

/**
 * When a video came, as well as its file tells. A scan often finds it much later, but never before
 * it came, so a later date is from an edit or a wrong clock.
 */
const cameAt = ({ addedAt, modifiedAt }: CatalogFile): number =>
  modifiedAt === null ? addedAt : Math.min(modifiedAt, addedAt);

function fileItem(file: CatalogFile): Item {
  const target: ItemTarget = { type: "file", id: file.id };
  return {
    target,
    key: targetKey(target),
    name: fileTitle(file.path),
    otherNames: [],
    kind: null,
    isWeb: false,
    isConcert: false,
    isMusical: false,
    isAudioOnly: isAudioFile(file.path),
    performer: null,
    album: null,
    albumYear: null,
    albumFolder: null,
    hasAlbumText: false,
    year: null,
    language: null,
    genres: [],
    directors: [],
    writers: [],
    actors: [],
    minimumAge: null,
    posterPath: null,
    artPath: null,
    filmSeries: null,
    omdb: null,
    tmdb: null,
    stillFrom: file.hasThumbnail ? file.id : null,
    stillChangedAt: 0,
    owned: true,
    hasVideo: true,
    physical: null,
    purchased: null,
    addedAt: cameAt(file),
    durationSeconds: file.durationSeconds,
    height: file.height,
    hdr: file.hdr,
    audio: file.audio,
    subtitles: file.subtitles,
    episodes: 0,
    seasons: 0,
    episodeNames: [],
    unnumbered: 0,
    trailers: 0,
    youtubeTrailers: [],
    extras: 0,
  };
}

/** Which file of a title has the image that is shown. They must be in the order of their paths. */
function stillFileOf(files: CatalogFile[]): string | null {
  const own = files.filter((file) => file.hasThumbnail);
  return (own.find((file) => !isExtra(file.role)) ?? own[0])?.id ?? null;
}

function titleItem(
  id: string,
  title: TitleEntry,
  files: CatalogFile[],
  physical: Physical | null,
  purchased: Purchased | null,
  omdb: OmdbFacts | null,
  songAlbum: SongAlbum | undefined,
  youtubeTrailers: readonly string[],
  languages: readonly string[],
): Item {
  const target: ItemTarget = { type: "title", id };
  const main = files.filter((file) => !isExtra(file.role));
  const isSeries = title.kind === "series";
  const isGrouped = !isSeries && isGroup(files);
  const trailers = files.filter((file) => file.role === "trailer").length;
  const name = shownName(title, languages);
  const placed = isSeries ? main.filter((file) => file.season !== null) : [];
  return {
    target,
    key: targetKey(target),
    name,
    otherNames: otherNamesOf(title, name),
    kind: title.kind,
    isWeb: title.kind === "series" && title.isWeb,
    isConcert: title.kind === "movie" && title.isConcert && !title.isMusical,
    isMusical: title.kind === "movie" && title.isMusical,
    isAudioOnly: main.length > 0 && main.every(({ path }) => isAudioFile(path)),
    // What was a concert before keeps its performer, for when a person moves it back.
    performer: title.isMusical ? null : title.performer,
    album: title.album || null,
    albumYear: title.albumYear,
    albumFolder: null,
    hasAlbumText: Boolean(title.album),
    ...songAlbum,
    year: title.year,
    language: title.language,
    genres: title.genres,
    directors: title.people?.directors ?? [],
    writers: title.people?.writers ?? [],
    actors: title.people?.actors ?? [],
    minimumAge: title.minimumAge,
    posterPath: title.posterPath,
    artPath: title.artPath || null,
    filmSeries: title.filmSeries
      ? {
          // A name of signs only has no simple form.
          id: normalizeName(title.filmSeries) || title.filmSeries,
          name: title.filmSeries,
          posterPath: title.filmSeriesPoster,
          tmdbId: title.filmSeriesId || null,
        }
      : null,
    omdb,
    tmdb: title.tmdb,
    stillFrom: title.picture?.state === "none" ? null : stillFileOf(files),
    stillChangedAt: title.picture?.changedAt ?? 0,
    owned: main.length > 0 || physical !== null || purchased !== null,
    hasVideo: main.length > 0,
    physical,
    purchased,
    addedAt: largest((main.length > 0 ? main : files).map(cameAt)) ?? title.addedAt,
    durationSeconds:
      isSeries || isGrouped
        ? null
        : main.length > 0
          ? largest(main.map((file) => file.durationSeconds))
          : (purchased?.minutes ?? physical?.minutes ?? 0) * 60 || null,
    height: largest(main.map((file) => file.height)),
    hdr: HDR_KINDS.findLast((kind) => main.some(({ hdr }) => hdr === kind)) ?? null,
    audio: allTracks(main.map((file) => file.audio)),
    subtitles: allTracks(main.map((file) => file.subtitles)),
    episodes: new Set(
      placed.flatMap(({ season, episode, episodeEnd }) =>
        episode === null
          ? []
          : range(episode, episodeEnd ?? episode).map((number) => `${season}/${number}`),
      ),
    ).size,
    seasons: new Set(
      placed.flatMap(({ path, season }) => (setLabel(path, season!) === null ? season : [])),
    ).size,
    episodeNames: (isSeries && title.episodeNames) || [],
    unnumbered:
      isSeries || isGrouped ? main.filter((file) => episodesOf(file).length === 0).length : 0,
    trailers,
    youtubeTrailers: trailers > 0 ? [] : youtubeTrailers,
    extras: files.length - main.length,
  };
}

/** Both ends included. A damaged end cannot make it longer than a season could be. */
export function range(from: number, to: number): number[] {
  const length = Math.min(Math.max(to - from + 1, 1), 100);
  return Array.from({ length }, (_, i) => from + i);
}

/** Leaves out the ignored files, and each title that has no others. */
export function buildCatalog(
  titles: ReadonlyMap<string, TitleEntry>,
  files: ReadonlyMap<string, FileEntry>,
  ignored: ReadonlySet<string> = new Set(),
  films: ReadonlyMap<number, FilmList> = new Map(),
  /** The discs of each title; see physicalCopies. */
  physical: ReadonlyMap<string, Physical> = new Map(),
  omdb: ReadonlyMap<string, OmdbFacts> = new Map(),
  /** Whether the songs of a folder are on its album; see folderAlbums. */
  albums: ReadonlyMap<string, AlbumCheck> = new Map(),
  trailers: ReadonlyMap<string, TrailerFacts> = new Map(),
  /** Those that the person knows; see shownName. */
  languages: readonly string[] = DEFAULT_LANGUAGES,
  now = Date.now(),
  /** What was bought of each title; see purchasedTitles. */
  purchased: ReadonlyMap<string, Purchased> = new Map(),
): Catalog {
  // An ignored movie is there too, so it is not missing.
  const held = new Set<string>();
  for (const id of [...physical.keys(), ...purchased.keys()]) {
    const tmdb = titles.get(id)?.tmdb;
    if (tmdb) held.add(tmdb);
  }
  const ignoredTitles = new Set<string>();
  const filesOf = new Map<string, CatalogFile[]>();
  const items: Item[] = [];
  for (const [id, entry] of files) {
    if (entry.titleId !== null && !entry.missing && !isExtra(entry.role)) {
      const tmdb = titles.get(entry.titleId)?.tmdb;
      if (tmdb) held.add(tmdb);
    }
    if (ignored.has(id)) {
      if (entry.titleId !== null) ignoredTitles.add(entry.titleId);
      continue;
    }
    if (entry.missing) continue;
    const file = { ...entry, id };
    // A title may arrive a moment after its files. Until then they stand alone.
    if (file.titleId === null || !titles.has(file.titleId)) items.push(fileItem(file));
    else {
      const siblings = filesOf.get(file.titleId);
      if (siblings) siblings.push(file);
      else filesOf.set(file.titleId, [file]);
    }
  }
  for (const siblings of filesOf.values())
    siblings.sort((a, b) => alphabetical.compare(a.path, b.path));
  const songAlbums = albumsBySong(folderAlbums(titles, files, ignored), albums);
  for (const [id, title] of titles) {
    const own = filesOf.get(id);
    if (own || !ignoredTitles.has(id))
      items.push(
        titleItem(
          id,
          title,
          own ?? [],
          physical.get(id) ?? null,
          purchased.get(id) ?? null,
          factsFor(title, omdb.get(id)),
          songAlbums.get(id),
          trailersFor(title, trailers.get(id), now),
          languages,
        ),
      );
  }

  const sorted = items
    .map((item) => ({ item, name: withoutArticle(item.name) }))
    .toSorted(
      (a, b) => alphabetical.compare(a.name, b.name) || (a.item.year ?? 0) - (b.item.year ?? 0),
    )
    .map(({ item }) => item);
  return {
    items: sorted,
    byKey: new Map(sorted.map((item) => [item.key, item])),
    filmSeries: findFilmSeries(sorted, films, held),
    filesOf,
  };
}
