/**
 * All work in the background except the scan, which goes first. It brings what is in the library up
 * to date with the newest features, then identifies everything that is not identified yet, and then
 * makes still images for titles without a poster. The library itself is the list of work, so
 * stopping at any point loses at most one round.
 */
import {
  alphabetical,
  bestPicture,
  isExtra,
  mayBeEpisode,
  isInsideDvd,
  maySearch,
  withoutRepeated,
  PAGES_PER_QUESTION,
  type NamedTitle,
  type NewPicture,
  TitleFinder,
  ITEMS_PER_QUESTION,
  SeriesFolders,
  answerFromName,
  groupItems,
  changeByName,
  episodeByTitle,
  placeByNumber,
  reviewByName,
  episodesFor,
  fetchAgain,
  afterLast,
  findRepeats,
  findYoutubeList,
  isCurrent,
  isWider,
  LookupError,
  findTitle,
  lookAgain,
  misplacedOverviews,
  numbersEach,
  showOfRepeats,
  parseEpisode,
  placeItem,
  withEpisodeTitle,
  titleFrom,
  titleIdFor,
  titlesWithoutPage,
  tmdbKeyOf,
  type Answer,
  type Cover,
  type DiscCollection,
  type DiscTitle,
  type Title,
  type EpisodeInfo,
  type FileEntry,
  type FoundConcert,
  type UnnamedConcert,
  type FilmList,
  type Looked,
  type QuestionItem,
  type Retry,
  type SongDetails,
  type SongName,
  type Sources,
  type TmdbType,
  type TitleEntry,
  type Tracks,
  type UnidentifiedFile,
  type WebEntry,
  type WebGroup,
  type Youtube,
  CONCERTS_PER_QUESTION,
  PERFORMERS_PER_QUESTION,
  performerInName,
  WEB_ENTRIES_PER_QUESTION,
  REVIEW_BELOW,
  namedPath,
  notInList,
  readOutline,
  readEpisodeNames,
  tvdbChoices,
  type Resolution,
  type Tvdb,
  type Omdb,
  type OmdbFound,
  OmdbLimit,
  omdbSource,
  omdbDue,
  albumsDue,
  folderAlbums,
  albumStamp,
  type AlbumCheck,
  type FolderAlbum,
  bestTrailers,
  findTrailers,
  isTooOld,
  maySearchAgain,
  trailersDue,
  trailerSource,
  type TrailerFacts,
  type TrailersDue,
  withSong,
} from "@vlm/core";
import type { LibraryIndex } from "../library-index.ts";
import { countTitles, hasTitleFrom, placesByName, placesOfExtras } from "./compare-names.ts";
import { IdentifyError, asIdentifyError } from "./problem.ts";
import {
  writesFor,
  writesForGroups,
  writesForNumbers,
  writesForPictures,
  type FoundPictures,
  writesForRetries,
  type Grouped,
  type Identified,
  type Numbered,
  type Retried,
  type RefreshDue,
  type Refreshed,
  type StillImage,
  type TvdbList,
  type TmdbNames,
  type YoutubeDue,
  type YoutubeResult,
  type MoviePlace,
} from "./save.ts";

export interface NewTitle {
  titleId: string;
  newTitle: Title;
  episodes: EpisodeInfo[] | null;
}

/** What the runner needs from the rest of the app; replaced in tests. */
export interface Backend {
  /** Where to look titles up, the country for age ratings, and whether to look for web series. */
  settings(): Promise<{
    sources: Sources;
    country: string;
    groupWebSeries: boolean;
    /** Whether songs that were looked up before may have covers. */
    findCovers: boolean;
    /** Whether movies that were identified before may be concerts or staged musicals. */
    findConcerts: boolean;
    /** Whether series that were identified before may have a better English name. */
    findNames: boolean;
    /** Whether videos that a person confirmed with one episode may have several. "numbered" when only
     * names with a number for each episode are left to look at. */
    findPairs: boolean | "numbered";
    /** Null without a key. */
    youtube: Pick<Youtube, "search" | "load" | "searchVideos" | "playable"> | null;
    /** Null without a key. */
    tvdb: Pick<Tvdb, "search" | "episodes"> | null;
    /** Null without a key. */
    omdb: Pick<Omdb, "title"> | null;
  }>;
  rootNames(): Promise<ReadonlyMap<string, string>>;
  /** With the names of the web series that are in the library. */
  ask(items: QuestionItem[], webSeries: string[]): Promise<(Answer | null)[]>;
  /** For answers that nothing confirmed, and to check what was found. */
  askAgain(retries: Retry[]): Promise<(Answer | null)[]>;
  /** Which of these are web series, and which videos belong together. */
  askWebSeries(entries: WebEntry[], webSeries: string[]): Promise<WebGroup[]>;
  /** Marks series that are in the library as web series. */
  setWebSeries(titleIds: string[]): Promise<void>;
  saveGrouped(group: Grouped): Promise<void>;
  /** Remembers, for every device, that the whole library was looked through. */
  webSeriesChecked(): Promise<void>;
  /** Which of these movies are concerts or staged musicals, by their paths. */
  askConcerts(paths: string[]): Promise<FoundConcert[]>;
  /** Moves movies to the concerts or the staged musicals, by title with the performer. */
  placeMovies(
    movies: ReadonlyMap<string, { place: MoviePlace; performer: string | null }>,
  ): Promise<void>;
  /** Whose concerts these are, or null for one without a main performer. */
  askPerformers(concerts: UnnamedConcert[]): Promise<(string | null)[]>;
  savePerformers(performers: ReadonlyMap<string, string>): Promise<void>;
  /** Concerts without a main performer, so that this PC asks about each only once. */
  noPerformer: { has(titleId: string): boolean; add(titleId: string): void };
  /** Remembers, for every device, that all movies were looked through. */
  concertsChecked(): Promise<void>;
  /** Gives series that are in the library their English names, by what TMDB calls them. */
  saveNames(names: ReadonlyMap<string, TmdbNames | null>): Promise<void>;
  /** Remembers, for every device, that all series were looked through. */
  namesChecked(): Promise<void>;
  /** Remembers, for every device, that all videos that a person confirmed were looked through. */
  pairsChecked(): Promise<void>;
  /** Audio tracks and subtitles, without the files that are out of reach. Never fails. */
  tracks(files: [string, FileEntry][]): Promise<ReadonlyMap<string, Tracks>>;
  save(found: Identified[]): Promise<void>;
  /** Adds titles without files, for what is only on disc. */
  saveNewTitles(found: NewTitle[]): Promise<void>;
  /** The saved episodes of a series. */
  episodes(titleId: string): Promise<EpisodeInfo[]>;
  /** With all files of the library, because the marks of a series depend on all of its videos. */
  saveNumbers(found: Numbered[], files: ReadonlyMap<string, FileEntry>): Promise<void>;
  /** Series whose names were compared on this PC, with a stamp of what was compared. */
  comparedNames: {
    has(titleId: string, stamp: string): boolean;
    add(titleId: string, stamp: string): void;
  };
  /** Returns the files that were changed. */
  saveRetried(found: Retried[]): Promise<ReadonlySet<string>>;
  /** Null when there is no picture to be had; fails when the file is out of reach. */
  still(file: FileEntry): Promise<Omit<StillImage, "fileId"> | null>;
  saveStills(stills: StillImage[]): Promise<void>;
  /** Files that gave no still on this PC, so that they are not tried at every start. */
  noStill: { has(fileId: string): boolean; add(fileId: string): void };
  /** Whether this PC can open the video now. */
  isReachable(file: FileEntry): Promise<boolean>;
  /** Pages with the poster of each title, or null when the web cannot be searched for free. */
  findPages(titles: NamedTitle[]): Promise<string[][] | null>;
  webPictures(pages: string[], title: TitleEntry): Promise<NewPicture[]>;
  /** Fails when the file is out of reach. */
  videoPictures(file: FileEntry, title: TitleEntry): Promise<NewPicture[]>;
  savePictures(found: FoundPictures[]): Promise<void>;
  /** What is known about the song of a music video. Fails only when it is out of reach. */
  song(title: SongName): Promise<SongDetails>;
  saveSongs(songs: ReadonlyMap<string, SongDetails>): Promise<void>;
  /** The covers of songs that were looked up already. Fails only when they are out of reach. */
  covers(titleIds: string[]): Promise<ReadonlyMap<string, Cover>>;
  saveCovers(covers: ReadonlyMap<string, Cover>): Promise<void>;
  /** Remembers, for every device, that all songs were searched for covers. */
  coversChecked(): Promise<void>;
  /** Whether the songs of a folder are on its album. Fails when that cannot be asked now. */
  checkAlbum(folder: FolderAlbum): Promise<AlbumCheck>;
  /** Up to 32 writes for any number of folders. */
  saveAlbums(found: ReadonlyMap<string, AlbumCheck | null>): Promise<void>;
  toRefresh(): Promise<RefreshDue[]>;
  saveRefreshed(fresh: Refreshed[]): Promise<void>;
  /** Uses the list from TheTVDB when it is better, or remembers that there is none. */
  saveTvdb(
    titleId: string,
    list: TvdbList | null,
    files: { all: readonly string[]; counted: ReadonlySet<string> },
  ): Promise<void>;
  /** Takes back a list from TheTVDB that may be of another series with the same name. */
  dropTvdb(titleId: string, videos: number): Promise<void>;
  /** Up to 32 writes for any number of titles, and a read for each. */
  saveOmdb(found: ReadonlyMap<string, OmdbFound | null>): Promise<void>;
  /** Up to 32 writes for any number of titles. */
  saveTrailers(found: ReadonlyMap<string, TrailerFacts | null>): Promise<void>;
  /** How often YouTube may still be searched for trailers today, on this PC. */
  trailerSearches: { left(): number; use(): void };
  saveFilms(lists: ReadonlyMap<number, FilmList | null>): Promise<void>;
  /** The web series whose videos in YouTube have to be fetched again. */
  youtubeDue(): Promise<YoutubeDue[]>;
  saveYoutube(titleId: string, result: YoutubeResult): Promise<void>;
  room(): { reads: number; writes: number; resetsAt: Date; isMonthly?: boolean };
}

type Settings = Awaited<ReturnType<Backend["settings"]>>;

export interface RunnerState {
  working:
    | null
    | "retrying"
    | "identifying"
    | "discs"
    | "grouping"
    | "completing"
    | "stills"
    | "picturing"
    | "refreshing"
    | "listing"
    | "scoring"
    | "albums"
    | "trailers";
  done: number;
  total: number;
  problem: IdentifyError | null;
  /** When it tries again by itself after a problem, in milliseconds since 1970. */
  retryAt: number | null;
  /** Whether it lets a scan go first. It goes on by itself after that. */
  waitsForScan: boolean;
  /** Videos from the review list that a person sent to Claude again. */
  retry: { waiting: ReadonlySet<string>; done: number; settled: number } | null;
  /** Whether a person asked to look for posters now, before new videos are identified. */
  picturesFirst: boolean;
  /** Why YouTube could not be used. Nothing else waits for it. */
  youtubeProblem: string | null;
  /** The same for TheTVDB. */
  tvdbProblem: string | null;
  /** The same for OMDb. */
  omdbProblem: string | null;
  /** All lookups in OMDb of the day are used. It goes on by itself. */
  omdbLimit: boolean;
}

/** Questions that wait for Claude at the same time. */
const PARALLEL = 3;
/** Together, because each save also writes up to 32 index records. */
const STILLS_AT_ONCE = 60;
/** Videos from the review list that are saved together. */
const RETRIES_AT_ONCE = 50;
/** Titles of discs that are saved together. A few of them can have many episodes. */
const DISC_TITLES_AT_ONCE = 50;
/** Film series that are saved together. */
const FILMS_AT_ONCE = 50;
/** Each takes a few seconds, so that a stop does not lose much. */
const SONGS_AT_ONCE = 20;
/** Many together, because only those that change are written, and their index records once. */
const NAMES_AT_ONCE = 50;
/** Many together, because only those with a cover are written, and their index records once. */
const COVERS_AT_ONCE = 100;
/** When covers are out of reach, everything else goes on without them. */
const COVERS_AGAIN = 60 * 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Each takes a few seconds, and saving costs up to 32 writes for any number of them. */
const ALBUMS_AT_ONCE = 40;
/** When MusicBrainz is out of reach, everything else goes on without it. */
const ALBUMS_AGAIN = 60 * MINUTE;
/** Saved together, because that costs up to 32 writes for any number of titles. */
const OMDB_AT_ONCE = 200;
/** Saved together, because that costs up to 32 writes for any number of titles. */
const TRAILERS_AT_ONCE = 100;
/** A search is slow and rare, so few of them wait to be saved. */
const TRAILER_SEARCHES_AT_ONCE = 20;
const TRAILERS_TOGETHER = 8;
/** Lookups at the same time, so that a day's worth takes a few minutes. */
const OMDB_TOGETHER = 4;
/** A few titles always fail in OMDb. When this many do in a row, it is OMDb itself. */
const MOST_FAILED_OMDB = 8;
const OMDB_AFTER_FAILURE = 60 * MINUTE;
/** OMDb does not say when its day begins. */
const OMDB_AFTER_LIMIT = 4 * 60 * MINUTE;
/** New movies are announced long before they are out, but dates often move. */
const FILMS_AFTER = 7 * 24 * 60 * MINUTE;
/** A scan saves in many steps, so give it a moment. */
const START_AFTER = 20_000;
/** How often it looks whether the scan has finished. */
const LOOK_AGAIN_AFTER = 5_000;

/** Ends a run between two rounds, so that a scan can go first. */
class ScanFirst extends Error {}

/** Leaves out the separate files of a DVD, which the next scan joins into one video. */
export function unidentified(library: LibraryIndex): [string, FileEntry][] {
  return [...library.files].filter(
    ([id, file]) =>
      file.titleId === null && !file.missing && !library.ignored.has(id) && !isInsideDvd(file.path),
  );
}

/** One file for each title that has neither a poster nor a still image. A song may still get a cover. */
export function wantStill(library: LibraryIndex, skip: Backend["noStill"]): [string, FileEntry][] {
  const chosen = new Map<string, [string, FileEntry]>();
  const done = new Set<string>();
  for (const [id, file] of library.files) {
    if (library.ignored.has(id)) continue;
    const title = file.titleId === null ? undefined : library.titles.get(file.titleId);
    if (!title || title.posterPath || isSongWanted(title)) continue;
    if (title.picture?.state === "none") continue;
    if (file.hasThumbnail) done.add(file.titleId!);
    if (file.missing || skip.has(id)) continue;
    const best = chosen.get(file.titleId!)?.[1];
    if (!best || rank(file) < rank(best)) chosen.set(file.titleId!, [id, file]);
  }
  return [...chosen].flatMap(([titleId, entry]) => (done.has(titleId) ? [] : [entry]));
}

export interface PictureWanted {
  titleId: string;
  title: TitleEntry;
  /** The file that has the still image of this title, or gets one. */
  fileId: string;
  /** The file to look into. */
  file: FileEntry;
}

/**
 * The titles without a poster for which nobody has looked for a good picture. A title that needs a
 * review may have the wrong name, so it waits for that. A home video keeps its still image.
 */
export function wantPictures(library: LibraryIndex): PictureWanted[] {
  const files = new Map<string, [string, FileEntry][]>();
  for (const [id, file] of library.files) {
    const title = library.titles.get(file.titleId ?? "");
    if (!title || title.posterPath || title.kind === "home-video" || isSongWanted(title)) continue;
    if (title.picture?.state === "none" || file.missing || library.ignored.has(id)) continue;
    files.set(file.titleId!, [...(files.get(file.titleId!) ?? []), [id, file]]);
  }
  return [...files].flatMap(([titleId, all]) => {
    const title = library.titles.get(titleId)!;
    // As in the catalog, which decides whose still image is shown.
    const inOrder = all.toSorted(
      ([, a], [, b]) =>
        Number(isExtra(a.role)) - Number(isExtra(b.role)) || alphabetical.compare(a.path, b.path),
    );
    const pictured = inOrder.find(([, file]) => file.hasThumbnail);
    // One that lost its picture, for example after a backup was restored, gets another.
    if (title.picture && pictured) return [];
    const source = inOrder.find(([, file]) => !file.needsReview);
    return source ? [{ titleId, title, fileId: (pictured ?? source)[0], file: source[1] }] : [];
  });
}

/** The film series whose list of movies is missing or old, and the lists that nothing needs. */
export function filmsDue(
  { titles, films }: Pick<LibraryIndex, "titles" | "films">,
  now: number,
): { fetch: number[]; remove: number[] } {
  const used = new Set([...titles.values()].flatMap(({ filmSeriesId }) => filmSeriesId || []));
  return {
    fetch: [...used].filter((id) => now - (films.get(id)?.fetchedAt ?? 0) >= FILMS_AFTER),
    remove: [...films.keys()].filter((id) => !used.has(id)),
  };
}

const isSongWanted = ({ kind, album, performer }: TitleEntry): boolean =>
  kind === "music-video" && album === null && Boolean(performer);

/** Music videos whose song was not looked up yet. */
export const songsWanted = ({ titles }: Pick<LibraryIndex, "titles">): string[] =>
  [...titles].flatMap(([id, title]) => (isSongWanted(title) ? [id] : []));

/** Music videos whose song is known, but no cover. */
export const coversWanted = ({ titles }: Pick<LibraryIndex, "titles">): string[] =>
  [...titles].flatMap(([id, { kind, album, posterPath }]) =>
    kind === "music-video" && album !== null && !posterPath ? [id] : [],
  );

/** The episodes whose names decide which they are, by series. What a person decided is left out. */
export function namedEpisodes(library: LibraryIndex): Map<string, [string, FileEntry][]> {
  const found = new Map<string, [string, FileEntry][]>();
  for (const [id, file] of library.files) {
    if (!file.titleId || file.type !== "episode" || file.missing || file.isByHand) continue;
    if (library.ignored.has(id) || !library.titles.has(file.titleId)) continue;
    const known = found.get(file.titleId);
    if (known) known.push([id, file]);
    else found.set(file.titleId, [[id, file]]);
  }
  return found;
}

/** The extras of each series that could be episodes. What a person decided is left out. */
function possibleEpisodes(library: LibraryIndex): Map<string, [string, FileEntry][]> {
  const found = new Map<string, [string, FileEntry][]>();
  for (const [id, file] of library.files) {
    if (!file.titleId || file.missing || file.isByHand || !mayBeEpisode(file)) continue;
    if (library.ignored.has(id) || library.titles.get(file.titleId)?.kind !== "series") continue;
    found.set(file.titleId, [...(found.get(file.titleId) ?? []), [id, file]]);
  }
  return found;
}

/** The episodes of a series that a person decided. No other video is taken for one of them. */
const byHand = (library: LibraryIndex, titleId: string): [string, FileEntry][] =>
  [...library.files].filter(
    ([id, file]) =>
      file.titleId === titleId &&
      file.type === "episode" &&
      file.isByHand &&
      !file.missing &&
      !library.ignored.has(id),
  );

/** Changes when the names have to be compared in another way. */
const NAME_RULES = 15;

/** Changes with everything that the places of the videos depend on, except the names in the list. */
function stampOf(title: TitleEntry, files: [string, FileEntry][]): string {
  const { name, originalName, englishName, listedName, outline, tvdb } = title;
  const places = files
    .map(([id, one]) => [
      id,
      one.path,
      one.season,
      one.episode,
      one.episodeEnd,
      one.reviewReason,
      one.durationSeconds,
    ])
    .toSorted(([a], [b]) => (String(a) < String(b) ? -1 : 1));
  const text = JSON.stringify([NAME_RULES, name, originalName, englishName, listedName, outline, tvdb, places]); // prettier-ignore
  let [a, b] = [5381, 52711];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = (Math.imul(a, 33) ^ code) >>> 0;
    b = (Math.imul(b, 31) ^ code) >>> 0;
  }
  return `${a.toString(36)}.${b.toString(36)}`;
}

/**
 * The names of the web series in the library, for Claude. A name that only TMDB gave is left out;
 * see choices.ts.
 */
export const webSeriesNames = (titles: Iterable<TitleEntry>): string[] =>
  [...titles].flatMap(({ isWeb, name, listedName, tmdb, tvmaze }) =>
    // The English name of a series that TVmaze lists under another one may be TMDB's.
    isWeb && (tvmaze || !tmdb) ? [listedName ?? name] : [],
  );

/**
 * The web series to look for in YouTube, with the paths of their videos that have no number. One
 * that was not found is worth another look when it has more of them.
 */
export function wantYoutube(library: LibraryIndex): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [id, { titleId, role, episode, missing, path }] of library.files) {
    if (!titleId || role !== "main" || episode !== null || missing || library.ignored.has(id))
      continue;
    if (library.titles.get(titleId)?.isWeb)
      found.set(titleId, [...(found.get(titleId) ?? []), path]);
  }
  for (const [titleId, paths] of found) {
    const { youtube } = library.titles.get(titleId)!;
    if (typeof youtube === "string" || (youtube ?? 0) >= paths.length) found.delete(titleId);
  }
  return found;
}

/** The videos of one series: all of them, and those that count because they are here. */
interface VideosOfSeries {
  all: string[];
  counted: Map<string, FileEntry>;
  /** How many of those are in no list of episodes. */
  without: number;
}

/**
 * The series with videos that are not in their list of episodes, to look for a better list in
 * TheTVDB. Where that had none, it is worth another look when there are more such videos.
 */
export function wantTvdb(library: LibraryIndex): Map<string, VideosOfSeries> {
  const found = new Map<string, VideosOfSeries>();
  for (const [id, file] of library.files) {
    const title = library.titles.get(file.titleId ?? "");
    if (title?.kind !== "series" || typeof title.tvdb === "string") continue;
    const series: VideosOfSeries = found.get(file.titleId!) ?? {
      all: [],
      counted: new Map(),
      without: 0,
    };
    found.set(file.titleId!, series);
    series.all.push(id);
    if (file.role === "main" && !file.missing && !library.ignored.has(id))
      series.counted.set(id, file);
  }
  for (const [titleId, series] of found) {
    const { outline, tvdb } = library.titles.get(titleId)!;
    series.without = notInList([...series.counted.values()], readOutline(outline ?? [])).length;
    if (series.without <= ((tvdb as number | null) ?? 0)) found.delete(titleId);
  }
  return found;
}

/**
 * The series with a list from TheTVDB that no title of a video speaks for, with how many videos
 * they have. Versions before 0.9.61 took such lists by the name alone. Only series that no other source knows: their
 * videos have kept the numbers that they had without the list.
 */
export async function unprovenTvdb(library: LibraryIndex): Promise<Map<string, number>> {
  const videos = new Map<string, FileEntry[]>();
  for (const file of library.files.values()) {
    const title = library.titles.get(file.titleId ?? "");
    if (title?.kind !== "series" || typeof title.tvdb !== "string" || file.role !== "main")
      continue;
    if (title.tmdb || title.tvmaze || !title.episodeNames) continue;
    videos.set(file.titleId!, [...(videos.get(file.titleId!) ?? []), file]);
  }
  const unproven = new Map<string, number>();
  for (const [id, files] of videos) {
    const title = library.titles.get(id)!;
    const { name, originalName, englishName, listedName, episodeNames } = title;
    const episodes = [...readEpisodeNames(episodeNames!).values()].map((one) => ({
      ...one,
      airDate: null,
      overview: null,
      runtimeMinutes: null,
    }));
    const names = [name, originalName, englishName, listedName];
    if (!(await hasTitleFrom(episodes, names, files))) unproven.set(id, files.length);
  }
  return unproven;
}

/** Whether these episodes began in another year. False when their dates are not known. */
function isOtherYear(episodes: EpisodeInfo[], year: number): boolean {
  const [first] = episodes.flatMap(({ airDate }) => airDate ?? []).toSorted();
  return first !== undefined && Math.abs(Number(first.slice(0, 4)) - year) > 1;
}

/**
 * The series with videos of seasons after the last one in their list, with how many. The series may
 * have come back as another show; see revival.ts.
 */
export function wantRevival(library: LibraryIndex): Map<string, number> {
  const files = new Map<string, FileEntry[]>();
  for (const [id, file] of library.files) {
    if (!file.titleId || file.role !== "main" || file.missing || library.ignored.has(id)) continue;
    const title = library.titles.get(file.titleId);
    // The list of TheTVDB has its own numbers.
    if (title?.kind !== "series" || !title.tvmaze || typeof title.tvdb === "string") continue;
    files.set(file.titleId, [...(files.get(file.titleId) ?? []), file]);
  }
  return new Map(
    [...files].flatMap(([id, some]) => {
      const later = afterLast(some, readOutline(library.titles.get(id)!.outline ?? []));
      return later.length > 0 ? [[id, later.length] as const] : [];
    }),
  );
}

export interface WebCandidate {
  titleId: string;
  /** All of a series, or one video that has a page to itself. */
  files: [string, FileEntry][];
  isSeries: boolean;
}

/** What could be a web series or a part of one: first the series, and then the single videos. */
export function webCandidates(library: LibraryIndex): WebCandidate[] {
  const series = new Map<string, WebCandidate>();
  const single: WebCandidate[] = [];
  const inOrder = [...library.files].toSorted(([, a], [, b]) => (a.path < b.path ? -1 : 1));
  for (const [id, file] of inOrder) {
    const { titleId } = file;
    if (titleId === null || file.role !== "main" || file.missing || library.ignored.has(id))
      continue;
    const title = library.titles.get(titleId);
    // A person has already put the videos of a group together.
    if (title?.kind === "short" || (title?.kind === "other" && file.type !== "episode"))
      single.push({ titleId, files: [[id, file]], isSeries: false });
    if (title?.kind !== "series" || title.isWeb) continue;
    const known = series.get(titleId);
    if (known) known.files.push([id, file]);
    else series.set(titleId, { titleId, files: [[id, file]], isSeries: true });
  }
  return [...series.values(), ...single];
}

/**
 * The series that were saved with an English name which is not the one that is shown, with their
 * number in TMDB.
 */
export const namesWanted = ({ titles }: Pick<LibraryIndex, "titles">): [string, number | null][] =>
  [...titles].flatMap(([id, title]): [string, number | null][] => {
    const { kind, tvmaze, tmdb, language, englishName, listedName } = title;
    const isOpen = kind === "series" && tvmaze && language !== "en";
    if (!isOpen || englishName === null || listedName !== null) return [];
    return [[id, tmdb ? Number(tmdb.slice(1)) : null]];
  });

/**
 * The movies that could be concerts or staged musicals, with the first video of each. The concerts are
 * among them, because staged musicals were concerts before 0.9.45.
 */
export function concertCandidates(library: LibraryIndex): [string, FileEntry][] {
  const found = new Map<string, FileEntry>();
  for (const [id, file] of library.files) {
    const { titleId } = file;
    if (titleId === null || file.role !== "main" || file.missing || library.ignored.has(id))
      continue;
    const title = library.titles.get(titleId);
    if (title?.kind !== "movie" || title.isMusical) continue;
    const known = found.get(titleId);
    if (!known || file.path < known.path) found.set(titleId, file);
  }
  return [...found].toSorted(([, a], [, b]) => (a.path < b.path ? -1 : 1));
}

/**
 * The concerts that nobody named a performer for: those with a video, by title, and the performers
 * of those that are only on disc, which their names give.
 */
export function performersWanted(
  library: LibraryIndex,
  skip: Backend["noPerformer"],
): { ask: [string, FileEntry][]; named: [string, string][] } {
  const open = [...library.titles].filter(
    ([id, title]) =>
      title.kind === "movie" &&
      title.isConcert &&
      !title.isMusical &&
      !title.performer &&
      !skip.has(id),
  );
  if (open.length === 0) return { ask: [], named: [] };
  const wanted = new Set(open.map(([id]) => id));
  const onDisk = new Set<string>();
  const videos = new Map<string, FileEntry>();
  for (const [id, file] of library.files) {
    if (!file.titleId || !wanted.has(file.titleId)) continue;
    onDisk.add(file.titleId);
    if (file.role !== "main" || library.ignored.has(id)) continue;
    const known = videos.get(file.titleId);
    if (!known || file.path < known.path) videos.set(file.titleId, file);
  }
  const known = new Set(
    [...library.titles.values()].flatMap(({ kind, isConcert, performer }) =>
      performer && (kind === "music-video" || isConcert) ? [performer] : [],
    ),
  );
  return {
    ask: [...videos].toSorted(([, a], [, b]) => (a.path < b.path ? -1 : 1)),
    named: open.flatMap(([id, title]): [string, string][] => {
      const performer = onDisk.has(id) ? null : performerInName(title, known);
      return performer ? [[id, performer]] : [];
    }),
  };
}

const rank = (file: FileEntry) => `${file.role === "main" ? 0 : 1}${file.path}`;

export class Runner {
  #library: LibraryIndex | null = null;
  #discs: DiscCollection | null = null;
  #backend: Backend | null = null;
  #on = false;
  #run: Promise<void> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastRefresh = 0;
  /** Changes with every stop, so that a run can tell that it is over. */
  #round = 0;
  /** Videos to ask about again, although they have a title. */
  readonly #toRetry = new Set<string>();
  /** Finished in this session; the library shows it only a moment later. */
  readonly #handled = new Set<string>();
  /** The same for still images, which come after identification. */
  readonly #tried = new Set<string>();
  /** And for the search for better pictures. */
  readonly #pictured = new Set<string>();
  /** Episodes whose title was compared with those of the series, with the path they had then. */
  readonly #compared = new Map<string, string>();
  /** And for titles that an older version saved. */
  readonly #renewed = new Set<string>();
  /** Series in which an episode has the text of another one. */
  readonly #misplaced = new Set<string>();
  /** And for the titles of discs, by their number in TMDB. */
  readonly #fromDiscs = new Set<string>();
  /** And for the songs of music videos. */
  readonly #sung = new Set<string>();
  /** And for the performers of concerts. */
  readonly #performed = new Set<string>();
  /** When covers were out of reach. */
  #noCovers = 0;
  /** The same for the songs of albums, and what was checked in each folder. */
  #noAlbums = 0;
  readonly #checkedAlbums = new Map<string, string>();
  /** And for web series in YouTube, with how many videos they had. */
  readonly #sought = new Map<string, number>();
  #lastYoutube = 0;
  #hasYoutube = false;
  /** And for series that came back, with how many videos were after the last season. */
  readonly #revived = new Map<string, number>();
  /** Pages of repeats that were looked up. */
  readonly #joined = new Set<string>();
  /** And for series in TheTVDB, with how many videos were in no list. */
  readonly #completed = new Map<string, number>();
  /** Series whose list from TheTVDB was taken back since the app started. */
  readonly #dropped = new Set<string>();
  #hasTvdb = false;
  #hasOmdb = false;
  /** And for OMDb, with when each title was looked up; see askedKey. */
  readonly #askedOmdb = new Map<string, number>();
  /** Until then, OMDb is left alone. */
  #noOmdbUntil = 0;
  #omdbTimer: ReturnType<typeof setTimeout> | null = null;
  /** And for trailers, with whether nothing is left to be done; see askedTrailerKey. */
  readonly #askedTrailers = new Map<string, { at: number; isDone: boolean }>();
  /** When it saved each list of the movies of a film series. */
  readonly #listed = new Map<number, number>();
  readonly #listeners = new Set<() => void>();
  readonly #isScanNext: () => boolean;
  #state: RunnerState = {
    working: null,
    done: 0,
    total: 0,
    problem: null,
    retryAt: null,
    waitsForScan: false,
    retry: null,
    picturesFirst: false,
    youtubeProblem: null,
    tvdbProblem: null,
    omdbProblem: null,
    omdbLimit: false,
  };

  /** `isScanNext`: whether a scan runs or is about to. */
  constructor(isScanNext: () => boolean = () => false) {
    this.#isScanNext = isScanNext;
  }

  getState = (): RunnerState => this.#state;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  #set(change: Partial<RunnerState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** Null when signed out. */
  connect(backend: Backend | null): void {
    this.stop();
    this.#toRetry.clear();
    this.#set({ retry: null, picturesFirst: false });
    this.#pictured.clear();
    this.#handled.clear();
    this.#tried.clear();
    this.#compared.clear();
    this.#renewed.clear();
    this.#fromDiscs.clear();
    this.#sung.clear();
    this.#performed.clear();
    this.#noCovers = 0;
    this.#noAlbums = 0;
    this.#checkedAlbums.clear();
    this.#sought.clear();
    this.#lastYoutube = 0;
    this.#completed.clear();
    this.#set({ tvdbProblem: null });
    this.#allowOmdb();
    this.#askedTrailers.clear();
    this.#listed.clear();
    this.#library = null;
    this.#backend = backend;
  }

  update(library: LibraryIndex, on: boolean): void {
    this.#library = library;
    if (on !== this.#on) {
      this.#on = on;
      if (!on) {
        this.stop();
        if (this.#toRetry.size > 0 || this.#state.picturesFirst) void this.start(false);
      }
    }
    if (on && !this.#run && !this.#state.problem) this.#plan(START_AFTER);
  }

  /** The discs from DVD Profiler, or null while there are none to show. */
  updateDiscs(discs: DiscCollection | null): void {
    this.#discs = discs;
    if (this.#on && !this.#run && !this.#state.problem) this.#plan(START_AFTER);
  }

  /** Looks for titles to refresh soon, and not only at the next daily look. */
  refreshSoon(): void {
    this.#lastRefresh = 0;
    if (this.#on && !this.#run && !this.#state.problem) this.#plan(START_AFTER);
  }

  /** After the person entered another key for YouTube. */
  youtubeChanged(): void {
    this.#sought.clear();
    this.#askedTrailers.clear();
    this.#lastYoutube = 0;
    this.#set({ youtubeProblem: null });
    this.refreshSoon();
  }

  /** After the person entered another key for TheTVDB, or removed it. It starts at once. */
  tvdbChanged(): void {
    this.#completed.clear();
    this.#set({ tvdbProblem: null });
    if (this.#on) void this.start();
  }

  /** After the person entered another key for OMDb, or removed it. It starts at once. */
  omdbChanged(): void {
    this.#allowOmdb();
    if (this.#on) void this.start();
  }

  #allowOmdb(): void {
    if (this.#omdbTimer) clearTimeout(this.#omdbTimer);
    this.#omdbTimer = null;
    this.#noOmdbUntil = 0;
    this.#askedOmdb.clear();
    this.#set({ omdbProblem: null, omdbLimit: false });
  }

  /** Leaves OMDb alone for a while. Everything else goes on. */
  #pauseOmdb(wait: number, change: Partial<RunnerState>): void {
    this.#noOmdbUntil = Date.now() + wait;
    this.#set(change);
    if (this.#omdbTimer) clearTimeout(this.#omdbTimer);
    this.#omdbTimer = setTimeout(() => {
      this.#omdbTimer = null;
      if (this.#on && !this.#run && !this.#state.problem) this.#plan(START_AFTER);
    }, wait);
  }

  #hasWork(): boolean {
    const { library, backend } = { library: this.#library, backend: this.#backend };
    if (!library?.ready || !backend) return false;
    return (
      unidentified(library).some(([id]) => !this.#handled.has(id)) ||
      wantStill(library, backend.noStill).some(([id]) => !this.#tried.has(id)) ||
      wantPictures(library).some(({ titleId }) => !this.#pictured.has(titleId)) ||
      this.#toCompare(library).length > 0 ||
      this.#wantedFromDiscs(library).length > 0 ||
      this.#wantedFilms(library).length > 0 ||
      songsWanted(library).some((id) => !this.#sung.has(id)) ||
      this.#hasUnnamed(library, backend) ||
      this.#wantedAlbums(library).fetch.length > 0 ||
      (this.#hasOmdb && this.#wantedOmdb(library).fetch.length > 0) ||
      this.#wantedTrailers(library, backend).fetch.length > 0 ||
      this.#toRevive(library).length > 0 ||
      this.#toJoin(library).size > 0 ||
      (this.#hasTvdb && !this.#state.tvdbProblem && this.#toComplete(library).length > 0) ||
      (this.#hasYoutube && !this.#state.youtubeProblem && this.#toSeek(library).length > 0) ||
      Date.now() - this.#lastRefresh > 24 * 60 * MINUTE
    );
  }

  #plan(delay: number): void {
    if (this.#timer || !this.#hasWork()) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.start();
    }, delay);
  }

  stop(): void {
    this.#round++;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#set({ working: null, problem: null, retryAt: null, waitsForScan: false });
  }

  /** Asks again about videos on the review list, also while identification is off. */
  async retry(fileIds: string[]): Promise<void> {
    const isNew = this.#toRetry.size === 0;
    for (const id of fileIds) this.#toRetry.add(id);
    const { retry, working } = this.#state;
    const { done, settled } = (!isNew && retry) || { done: 0, settled: 0 };
    this.#set({ retry: { waiting: new Set(this.#toRetry), done, settled } });
    // It takes them along by itself.
    if (this.#run && working === "retrying") return;
    await this.start(this.#on);
  }

  /** Leaves the rest of them as they are. */
  async stopRetry(): Promise<void> {
    this.#toRetry.clear();
    const { retry } = this.#state;
    this.#set({ retry: retry && { ...retry, waiting: new Set() } });
    if (this.#on) await this.start();
    else this.stop();
  }

  /** Looks for posters now, also while identification is off. False goes back to the usual order. */
  async findPictures(first: boolean): Promise<void> {
    this.#set({ picturesFirst: first });
    // Those that were out of reach may be there now.
    if (first) this.#pictured.clear();
    if (first || this.#on) await this.start(this.#on);
    else this.stop();
  }

  /**
   * Starts at once, for example after the person fixed a problem. When it is not turned on, it only
   * asks again about what the person chose.
   */
  async start(on = true): Promise<void> {
    this.stop();
    const round = this.#round;
    // A stopped run ends by itself soon. Two at once would ask everything twice.
    await this.#run;
    if (round !== this.#round || !this.#library?.ready || !this.#backend) return;
    this.#on = on;
    this.#run = this.#work(this.#backend, () => round === this.#round)
      .catch((error: unknown) => {
        if (round !== this.#round) return;
        if (error instanceof ScanFirst) {
          this.#set({ waitsForScan: true });
          this.#startAfterScan();
          return;
        }
        const problem = asIdentifyError(error);
        const wait = this.#waitAfter(problem);
        this.#set({ problem, retryAt: wait === null ? null : Date.now() + wait });
        // A timer cannot wait for a whole month. It finds the same limit until that is over.
        if (wait !== null)
          this.#timer = setTimeout(() => void this.start(this.#on), Math.min(wait, DAY));
      })
      .finally(() => {
        this.#run = null;
        if (round !== this.#round) return;
        this.#set({ working: null });
        // More may have been found while this ran.
        if (this.#state.problem || this.#state.waitsForScan) return;
        if (this.#toRetry.size > 0) void this.start(this.#on);
        else if (this.#on) this.#plan(START_AFTER);
      });
    await this.#run;
  }

  #startAfterScan(): void {
    this.#timer = setTimeout(() => {
      if (this.#isScanNext()) this.#startAfterScan();
      else void this.start(this.#on);
    }, LOOK_AGAIN_AFTER);
  }

  #waitAfter({ reason }: IdentifyError): number | null {
    if (reason === "claude-limit") return 30 * MINUTE;
    if (reason === "offline") return 5 * MINUTE;
    if (reason === "daily-limit" || reason === "monthly-limit")
      return Math.max(0, this.#backend!.room().resetsAt.getTime() - Date.now()) + MINUTE;
    return null;
  }

  /** Called before each round of work. */
  #needRoom(writes: number, reads: number): void {
    if (this.#isScanNext()) throw new ScanFirst();
    const room = this.#backend!.room();
    if (room.writes >= writes && room.reads >= reads) return;
    if (room.isMonthly)
      throw new IdentifyError(
        "monthly-limit",
        "Enough of this month’s free database downloads are used, and the rest is kept for normal use.",
      );
    throw new IdentifyError(
      "daily-limit",
      "Enough of today’s free Firebase limit is used, and the rest is kept for normal use.",
    );
  }

  async #work(backend: Backend, active: () => boolean): Promise<void> {
    if (this.#isScanNext()) throw new ScanFirst();
    const settings = await backend.settings();
    this.#hasYoutube = settings.youtube !== null;
    this.#hasTvdb = settings.tvdb !== null;
    this.#hasOmdb = settings.omdb !== null;
    let skipped: unknown = null;
    /** One step that cannot be done now, such as while Wikipedia is down, holds up no other. */
    const update = async (step: () => Promise<void>) => {
      if (!active()) return;
      try {
        await step();
      } catch (error) {
        if (error instanceof ScanFirst) throw error;
        if (!/^(offline|failed)$/.test(asIdentifyError(error).reason)) throw error;
        console.warn("An update of the library has to wait", error);
        skipped ??= error;
      }
    };

    // A person waits for this.
    while (active() && this.#toRetry.size > 0) await this.#retryChosen(backend, settings, active);
    if (active() && this.#state.picturesFirst) {
      await this.#findPictures(backend, settings, active);
      if (active()) this.#set({ picturesFirst: false });
    }
    if (!this.#on) return;

    // Before all that asks Claude or writes much, because reaching a limit there ends the whole run,
    // day after day in a large library. This needs neither, only a few writes.
    await update(() => this.#askOmdb(backend, settings, active));
    await update(() => this.#findTrailers(backend, settings, active));
    // Then what new features need from the videos that are identified already.
    await update(() => this.#joinRepeats(backend, settings, active));
    await update(() => this.#dropUnproven(backend, active));
    await update(() => this.#numberByTitle(backend, active));
    if (settings.findPairs)
      await update(() => this.#findPairs(backend, active, settings.findPairs === "numbered"));
    await update(() => this.#findRevivals(backend, settings, active));
    await update(() => this.#completeLists(backend, settings, active));
    if (settings.groupWebSeries)
      await update(() => this.#groupWebSeries(backend, settings, active));
    if (settings.findConcerts) await update(() => this.#findConcerts(backend, active));
    await update(() => this.#findPerformers(backend, settings, active));
    if (settings.findNames) await update(() => this.#findNames(backend, settings, active));
    if (settings.findCovers) await update(() => this.#findCovers(backend, active));
    await update(() => this.#findSongs(backend, active));
    await update(() => this.#renew(backend, settings, active));
    await update(() => this.#addDiscTitles(backend, settings, active));
    await update(() => this.#listFilms(backend, settings, active));

    if (active()) await this.#identify(backend, settings, active);
    // Those that could not be looked up meanwhile. A song with a cover needs no still image.
    await update(() => this.#findSongs(backend, active));
    // It compares the folders with the albums that Wikipedia names.
    await update(() => this.#checkAlbums(backend, active));
    await update(() => this.#findTrailers(backend, settings, active));
    if (active()) await this.#makeStills(backend, active);
    if (active()) await this.#refresh(backend, settings, active);
    // For the series that were just identified.
    await update(() => this.#findRevivals(backend, settings, active));
    await update(() => this.#completeLists(backend, settings, active));
    if (active()) await this.#listVideos(backend, settings, active);
    // Last, because it needs the most of the person's Claude plan.
    await update(() => this.#findPictures(backend, settings, active));
    // It is tried again soon.
    if (active() && skipped) throw skipped;
  }

  /**
   * Finds the web series in what was identified before the app knew them. Only what belongs to one
   * is written, and what a person decided stays. It runs once, and starts over when it is stopped.
   */
  async #groupWebSeries(
    backend: Backend,
    { sources, country }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    const candidates = webCandidates(library);
    if (candidates.length === 0) return;
    this.#set({ working: "grouping", done: 0, total: candidates.length });
    const roots = await backend.rootNames();
    const catalog = new TitleFinder();
    for (const [id, title] of library.titles) catalog.add(id, title);
    const names = new Set(webSeriesNames(library.titles.values()));
    const filesOfTitle = new Map<string, string[]>();
    for (const [id, { titleId }] of library.files)
      if (titleId) filesOfTitle.set(titleId, [...(filesOfTitle.get(titleId) ?? []), id]);

    // One after the other, so that each question knows the names that were found before.
    for (let i = 0; i < candidates.length; i += WEB_ENTRIES_PER_QUESTION) {
      if (!active()) return;
      const part = candidates.slice(i, i + WEB_ENTRIES_PER_QUESTION);
      this.#needRoom(writesForGroups(part.length) + 32, 4 * part.length);
      const groups = await backend.askWebSeries(
        part.map(({ files, isSeries }) => {
          const { rootId, path } = files[0]![1];
          return {
            path: [roots.get(rootId) ?? "Library", namedPath(path)].filter(Boolean).join("/"),
            ...(isSeries ? { episodes: files.length } : {}),
          };
        }),
        [...names],
      );
      if (!active()) return;

      const webTitles: string[] = [];
      const looked: Looked[] = [];
      for (const { title, year, confidence, entries } of groups) {
        const members = entries.map((n) => part[n]!);
        const isSure = confidence >= REVIEW_BELOW;
        const series = isSure ? members.filter(({ isSeries }) => isSeries) : [];
        webTitles.push(...series.map(({ titleId }) => titleId));
        const videos = members.filter(({ isSeries }) => !isSeries);
        const inLibrary = series[0] && library.titles.get(series[0].titleId)!.name;
        const known =
          inLibrary !== undefined ||
          catalog.withName({ kind: "series", isWeb: true, year, performer: null }, title);
        names.add(title);
        // One video alone is a series only when there is no doubt about it.
        if (videos.length === 0 || (videos.length === 1 && !known && !isSure)) continue;
        const item: QuestionItem = {
          isSeries: true,
          files: videos.flatMap(({ files }) =>
            files.map(([id, { rootId, path, durationSeconds }]) => ({
              id,
              rootId,
              rootName: roots.get(rootId) ?? "Library",
              path,
              durationSeconds,
            })),
          ),
        };
        const answer: Answer = {
          kind: "series",
          web: true,
          role: "main",
          title: inLibrary ?? title,
          ...(year === null ? {} : { year }),
          confidence,
        };
        const found = known
          ? { details: null, doubt: null, confirmed: false }
          : await findTitle(sources, item, answer, country);
        looked.push({ item, answer, found });
      }
      if (active())
        await lookAgain((retries) => backend.askAgain(retries), sources, country, looked);
      if (this.#backend !== backend || !active()) return;
      await backend.setWebSeries(webTitles);
      for (const { item, answer, found } of looked) {
        // A second look can end with something else, and then nothing is moved.
        if (answer.kind !== "series" || !answer.web) continue;
        const { titleId, newTitle, details, links } = await placeItem(
          item,
          answer,
          found,
          catalog,
          Date.now(),
        );
        const episodes = details
          ? await episodesFor(sources, details)
          : library.titles.get(titleId)?.outline
            ? await backend.episodes(titleId)
            : null;
        const showNames = [answer.title, ...(found.details?.names ?? [])];
        const moved = new Set(links.map(({ fileId }) => fileId));
        const from = new Map([...moved].map((id) => [id, library.files.get(id)!.titleId!]));
        await backend.saveGrouped({
          titleId,
          newTitle,
          episodes: newTitle && episodes,
          from,
          emptied: new Set(
            [...from.values()].filter((id) => filesOfTitle.get(id)!.every((one) => moved.has(one))),
          ),
          links: links.map(({ fileId, link }) => {
            const { path } = library.files.get(fileId)!;
            const number =
              link.episode === null && episodes && episodeByTitle(path, showNames, episodes);
            return {
              fileId,
              link: {
                ...link,
                ...(number || undefined),
                ...(link.reviewReason === "unsure" ? { reviewReason: "grouped" as const } : {}),
              },
            };
          }),
        });
        for (const id of moved) this.#compared.set(id, library.files.get(id)!.path);
      }
      this.#set({ done: Math.min(i + part.length, candidates.length) });
    }
    await backend.webSeriesChecked();
  }

  /**
   * Finds the concerts and staged musicals among the movies that were identified before the app told
   * them apart, once, and once more when what counts as either has changed.
   * Only those are written. A doubtful one stays in Movies, where nothing about it is wrong.
   */
  async #findConcerts(backend: Backend, active: () => boolean): Promise<void> {
    const candidates = concertCandidates(this.#library!);
    if (candidates.length === 0) return;
    this.#set({ working: "grouping", done: 0, total: candidates.length });
    const roots = await backend.rootNames();
    for (let i = 0; i < candidates.length; i += CONCERTS_PER_QUESTION) {
      if (!active()) return;
      const part = candidates.slice(i, i + CONCERTS_PER_QUESTION);
      this.#needRoom(part.length + 32, part.length);
      const found = await backend.askConcerts(
        part.map(([, { rootId, path }]) =>
          [roots.get(rootId) ?? "Library", namedPath(path)].filter(Boolean).join("/"),
        ),
      );
      if (this.#backend !== backend || !active()) return;
      await backend.placeMovies(
        new Map(
          found
            .filter(({ confidence }) => confidence >= REVIEW_BELOW)
            .map(({ n, isMusical, performer }) => [
              part[n]![0],
              { place: isMusical ? "musicals" : "concerts", performer },
            ]),
        ),
      );
      this.#set({ done: i + part.length });
    }
    await backend.concertsChecked();
  }

  #wantedPerformers(library: LibraryIndex, backend: Backend) {
    const { ask, named } = performersWanted(library, backend.noPerformer);
    const isOpen = ([id]: [string, unknown]) => !this.#performed.has(id);
    return { ask: ask.filter(isOpen), named: named.filter(isOpen) };
  }

  #hasUnnamed(library: LibraryIndex, backend: Backend): boolean {
    const { ask, named } = this.#wantedPerformers(library, backend);
    return ask.length + named.length > 0;
  }

  /**
   * Says whose concerts those are that have no performer, because a person moved them there or they
   * are only on disc. Claude is not asked about discs.
   */
  async #findPerformers(
    backend: Backend,
    { sources }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    const { ask, named } = this.#wantedPerformers(library, backend);
    if (ask.length + named.length === 0) return;
    this.#set({ working: "grouping", done: 0, total: ask.length + named.length });
    const save = async (performers: [string, string][]) => {
      await backend.savePerformers(new Map(performers));
      for (const [id] of performers) this.#performed.add(id);
    };
    for (const part of inParts(named, PERFORMERS_PER_QUESTION)) {
      if (!active()) return;
      this.#needRoom(part.length + 32, part.length);
      await save(part);
    }
    if (ask.length === 0) return;
    const roots = await backend.rootNames();
    let done = named.length;
    for (const part of inParts(ask, PERFORMERS_PER_QUESTION)) {
      if (!active()) return;
      this.#needRoom(part.length + 32, part.length);
      const found = await backend.askPerformers(
        part.map(([id, { rootId, path }]) => {
          const { name, year } = library.titles.get(id)!;
          return {
            path: [roots.get(rootId) ?? "Library", namedPath(path)].filter(Boolean).join("/"),
            ...(sources.tmdbForClaude ? { title: name, ...(year === null ? {} : { year }) } : {}),
          };
        }),
      );
      if (this.#backend !== backend || !active()) return;
      await save(part.flatMap(([id], n) => (found[n] ? [[id, found[n]]] : [])));
      for (const [n, [id]] of part.entries()) if (!found[n]) backend.noPerformer.add(id);
      done += part.length;
      this.#set({ done });
    }
  }

  /**
   * Shows the English names of series that were identified before 0.9.23, once. Only those that
   * change are written, and what a person typed stays.
   */
  async #findNames(
    backend: Backend,
    { sources, country }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const wanted = namesWanted(this.#library!);
    if (wanted.length > 0) this.#set({ working: "refreshing", done: 0, total: wanted.length });
    for (let i = 0; i < wanted.length; i += NAMES_AT_ONCE) {
      const part = wanted.slice(i, i + NAMES_AT_ONCE);
      this.#needRoom(part.length + 32, part.length);
      const names = new Map<string, TmdbNames | null>();
      for (const [id, tmdb] of part) {
        if (!active()) return;
        names.set(
          id,
          tmdb === null ? null : await sources.tmdb.details({ type: "tv", id: tmdb }, country),
        );
        this.#set({ done: i + names.size });
      }
      if (this.#backend !== backend || !active()) return;
      await backend.saveNames(names);
    }
    if (active()) await backend.namesChecked();
  }

  /** The episodes of each series, and then the extras that could be some. */
  #toCompare(library: LibraryIndex): [string, [string, FileEntry][]][] {
    const all = namedEpisodes(library);
    for (const [titleId, extras] of possibleEpisodes(library))
      all.set(titleId, [...(all.get(titleId) ?? []), ...extras]);
    return [...all].filter(([, files]) =>
      files.some(([id, { path }]) => this.#compared.get(id) !== path),
    );
  }

  /** Corrects episodes whose names do not fit their numbers, also those from before 0.9.32. */
  async #numberByTitle(backend: Backend, active: () => boolean): Promise<void> {
    const library = this.#library!;
    for (const [titleId, files] of this.#toCompare(library)) {
      if (!active()) return;
      const title = library.titles.get(titleId)!;
      const stamp = stampOf(title, files);
      if (!backend.comparedNames.has(titleId, stamp)) {
        this.#needRoom(0, 1);
        const { name, originalName, englishName, listedName } = title;
        const names = [name, originalName, englishName, listedName];
        const episodes = await backend.episodes(titleId);
        // It was saved before 1.0.32. Each refresh looks for the right text.
        if (typeof title.tvdb !== "string" && misplacedOverviews(episodes).size > 0)
          this.#misplaced.add(titleId);
        const main = files.filter(([, { role }]) => !isExtra(role));
        const extras = files.filter(([, { role }]) => isExtra(role));
        const places = await placesByName(
          names,
          episodes,
          [...main, ...byHand(library, titleId)].map(([id, file]) => ({ ...file, id })),
        );
        const found = main.flatMap(([fileId, file]): Numbered[] => {
          // Without a list, nothing was compared.
          const place = places.get(fileId) ?? (episodes.length > 0 ? placeByNumber(file) : null);
          const change = place && changeByName(file, place);
          if (!change) return [];
          const { season, episode, episodeEnd, reason } = change;
          return [
            {
              fileId,
              titleId,
              season,
              episode,
              ...(episodeEnd === null ? {} : { episodeEnd }),
              ...(reason === null ? {} : { reason }),
            },
          ];
        });
        if (extras.length > 0) {
          // Also those that are missing or ignored now: they still are that episode.
          const others = [...library.files].flatMap(([id, file]) =>
            file.titleId === titleId ? [{ ...file, ...places.get(id) }] : [],
          );
          const asExtras = extras.map(([id, { path }]) => ({ id, path }));
          for (const [fileId, place] of await placesOfExtras(names, episodes, asExtras, others)) {
            const { season, episode } = place;
            found.push({ fileId, titleId, season, episode, wasExtra: true });
          }
        }
        if (found.length > 0) {
          this.#needRoom(writesForNumbers(found.length), 2 * found.length);
          if (!active()) return;
          await backend.saveNumbers(found, library.files);
        } else backend.comparedNames.add(titleId, stamp);
      }
      for (const [id, { path }] of files) this.#compared.set(id, path);
    }
  }

  /**
   * Videos that a person confirmed before 0.9.55 could only have one episode, also when they name
   * several. Those get the others too, once. What a person decides after that stays. Before 1.0.18,
   * those with a number for each episode were missed, so they are looked at once more.
   */
  async #findPairs(backend: Backend, active: () => boolean, onlyNumbered: boolean): Promise<void> {
    const library = this.#library!;
    const series = new Set(
      [...library.files.values()].flatMap((file) =>
        file.titleId &&
        file.type === "episode" &&
        file.isByHand &&
        file.episode !== null &&
        file.episodeEnd === null &&
        !file.missing &&
        library.titles.has(file.titleId) &&
        (onlyNumbered ? numbersEach(file.path) : parseEpisode(file.path))
          ? [file.titleId]
          : [],
      ),
    );
    const others = namedEpisodes(library);
    for (const titleId of series) {
      if (!active()) return;
      this.#needRoom(0, 1);
      const { name, originalName, englishName, listedName } = library.titles.get(titleId)!;
      const own = byHand(library, titleId);
      const places = await placesByName(
        [name, originalName, englishName, listedName],
        await backend.episodes(titleId),
        [...own, ...(others.get(titleId) ?? [])].map(([id, file]) => ({ ...file, id })),
      );
      const found = own.flatMap(([fileId, file]): Numbered[] => {
        const place = places.get(fileId);
        if (!place || place.episodeEnd === null || !isWider(file, place)) return [];
        if (onlyNumbered && !numbersEach(file.path)) return [];
        const { season, episode, episodeEnd } = place;
        return [{ fileId, titleId, season, episode, episodeEnd, isAddition: true }];
      });
      if (found.length === 0) continue;
      this.#needRoom(writesForNumbers(found.length), 2 * found.length);
      if (!active()) return;
      await backend.saveNumbers(found, library.files);
    }
    if (active()) await backend.pairsChecked();
  }

  /**
   * Gives new videos the places that the names of their episodes say. `lists` remembers the lists
   * of one run, because many questions lead to the same series.
   */
  async #followNames(
    backend: Backend,
    lists: Lists,
    titleId: string,
    links: Resolution["links"],
  ): Promise<void> {
    const main = links.filter(({ link }) => link.type === "episode" && link.role === "main");
    if (main.length === 0) return;
    const { names, episodes } = await this.#listOf(backend, lists, titleId);
    const { files } = this.#library!;
    const isNew = new Set(main.map(({ fileId }) => fileId));
    const others = [...files].flatMap(([id, file]) =>
      file.titleId === titleId && file.type === "episode" && !isNew.has(id)
        ? [{ ...file, id }]
        : [],
    );
    const videos = main.map(({ fileId, link }) => ({
      ...link,
      id: fileId,
      path: files.get(fileId)!.path,
      durationSeconds: files.get(fileId)!.durationSeconds,
    }));
    const places = await placesByName(names, episodes, [...videos, ...others]);
    for (const { fileId, link } of main) {
      const place = places.get(fileId);
      if (!place) continue;
      const { reason, ...numbers } = place;
      const isKnown = link.season === place.season && link.episode === place.episode;
      if (!isKnown || reason !== null || place.episodeEnd !== null) Object.assign(link, numbers);
      Object.assign(link, reviewByName(link, reason));
    }
  }

  /** The names and the episodes of a series that is in the library, or was made in this run. */
  async #listOf(backend: Backend, lists: Lists, titleId: string) {
    const known = lists.get(titleId);
    if (known) return known;
    const title = this.#library!.titles.get(titleId);
    const list = {
      names: [title?.name, title?.originalName, title?.englishName, title?.listedName],
      episodes: title ? await backend.episodes(titleId) : [],
    };
    lists.set(titleId, list);
    return list;
  }

  /** The same for videos that go to a series without a question. */
  async #followFolders(backend: Backend, lists: Lists, found: Omit<Identified, "films">[]) {
    const links = new Map<string, Resolution["links"]>();
    for (const one of found)
      links.set(one.titleId, [...(links.get(one.titleId) ?? []), ...one.links]);
    for (const [titleId, all] of links) await this.#followNames(backend, lists, titleId, all);
  }

  /** Asks again about videos on the review list. Only what is certain now is changed. */
  async #retryChosen(backend: Backend, settings: Settings, active: () => boolean): Promise<void> {
    const library = this.#library!;
    const chosen = [...this.#toRetry].flatMap((id): [string, FileEntry][] => {
      const file = library.files.get(id);
      const isOpen = file?.needsReview && file.titleId !== null && !file.missing;
      return isOpen && !library.ignored.has(id) ? [[id, file]] : [];
    });
    const finish = (ids: string[], settled: number) => {
      const retry = this.#state.retry!;
      const done = retry.done + ids.filter((id) => this.#toRetry.delete(id)).length;
      const waiting = new Set(this.#toRetry);
      this.#set({
        done,
        total: done + waiting.size,
        retry: { waiting, done, settled: retry.settled + settled },
      });
    };
    this.#set({ working: "retrying" });
    const isChosen = new Set(chosen.map(([id]) => id));
    // Decided or removed meanwhile.
    finish(
      [...this.#toRetry].filter((id) => !isChosen.has(id)),
      0,
    );
    if (chosen.length === 0) return;

    const catalog = new TitleFinder();
    for (const [id, title] of library.titles) catalog.add(id, title);
    // A person may have corrected other episodes of the same series.
    const folders = new SeriesFolders();
    const filesOfTitle = new Map<string, string[]>();
    for (const [id, file] of library.files) {
      if (!isChosen.has(id)) folders.add(file);
      if (file.titleId)
        filesOfTitle.set(file.titleId, [...(filesOfTitle.get(file.titleId) ?? []), id]);
    }
    /** New titles, also from doubtful answers, because a later one can lead to the same. */
    const made = new Map<string, Pick<Retried, "newTitle" | "episodes">>();
    const save = async (found: Omit<Identified, "films">[]) => {
      const certain = found.flatMap((one): Retried[] => {
        if (one.newTitle) made.set(one.titleId, one);
        const links = one.links.flatMap(({ fileId, link }) => {
          const from = library.files.get(fileId)!.titleId!;
          return link.needsReview
            ? []
            : [{ fileId, link, from, siblings: filesOfTitle.get(from)! }];
        });
        const { newTitle, episodes } = made.get(one.titleId) ?? one;
        return links.length > 0 ? [{ titleId: one.titleId, newTitle, episodes, links }] : [];
      });
      const changed = certain.length > 0 ? await backend.saveRetried(certain) : new Set<string>();
      for (const id of changed) this.#compared.set(id, library.files.get(id)!.path);
      finish(
        found.flatMap(({ links }) => links.map(({ fileId }) => fileId)),
        changed.size,
      );
    };

    const ask: UnidentifiedFile[] = [];
    const known: Omit<Identified, "films">[] = [];
    for (const file of await this.#withRoots(backend, chosen)) {
      const link = folders.linkFor(file);
      if (!link || link.needsReview) ask.push(file);
      else
        known.push({
          titleId: link.titleId!,
          newTitle: null,
          episodes: null,
          links: [{ fileId: file.id, link }],
        });
    }
    const webSeries = new Set(webSeriesNames(library.titles.values()));
    const lists: Lists = new Map();
    for (let i = 0; i < known.length && active(); i += RETRIES_AT_ONCE) {
      const part = known.slice(i, i + RETRIES_AT_ONCE);
      this.#needRoom(writesForRetries(part.length, 0), 7 * part.length);
      await this.#followFolders(backend, lists, part);
      await save(part);
    }
    const items = groupItems(ask);
    for (let i = 0; i < items.length && active(); i += ITEMS_PER_QUESTION) {
      const part = items.slice(i, i + ITEMS_PER_QUESTION);
      const count = part.reduce((sum, item) => sum + item.files.length, 0);
      this.#needRoom(writesForRetries(count, part.length), 6 * count);
      const answers = await this.#answer(
        backend,
        settings,
        part,
        catalog,
        webSeries,
        lists,
        active,
      );
      // Stopped, or signed out.
      if (this.#backend !== backend || !active()) return;
      await save(answers);
    }
  }

  async #withRoots(backend: Backend, files: [string, FileEntry][]): Promise<UnidentifiedFile[]> {
    const roots = await backend.rootNames();
    return files.map(([id, { rootId, path, durationSeconds }]) => ({
      id,
      rootId,
      rootName: roots.get(rootId) ?? "Library",
      path,
      durationSeconds,
    }));
  }

  /** Asks Claude what these are, looks the answers up, and finds a title for each. */
  async #answer(
    backend: Backend,
    { sources, country }: Settings,
    items: QuestionItem[],
    catalog: TitleFinder,
    webSeries: Set<string>,
    lists: Lists,
    active: () => boolean,
  ) {
    const questions = Array.from({ length: Math.ceil(items.length / ITEMS_PER_QUESTION) }, (_, n) =>
      items.slice(n * ITEMS_PER_QUESTION, (n + 1) * ITEMS_PER_QUESTION),
    );
    const answers = (
      await Promise.all(questions.map((q) => askTwice(backend, q, [...webSeries])))
    ).flat();
    const looked: Looked[] = [];
    for (const [n, item] of items.entries())
      looked.push({
        item,
        answer: answers[n]!,
        found: await findTitle(sources, item, answers[n]!, country),
      });
    if (active()) await lookAgain((retries) => backend.askAgain(retries), sources, country, looked);
    const placed = [];
    for (const one of looked) {
      const { answer } = one;
      placed.push(await this.#place(backend, sources, one, catalog, lists));
      if (answer.kind === "series" && answer.web) webSeries.add(answer.title);
    }
    return placed;
  }

  /** Finds the title and the episodes for what was looked up. */
  async #place(
    backend: Backend,
    sources: Sources,
    looked: Looked,
    catalog: TitleFinder,
    lists: Lists,
  ) {
    const { item, answer, found } = await withEpisodeTitle(sources, looked);
    const result = await placeItem(item, answer, found, catalog, Date.now());
    const episodes = result.details && (await episodesFor(sources, result.details));
    if (result.details && result.newTitle)
      lists.set(result.titleId, {
        names: [answer.title, ...result.details.names],
        episodes: episodes ?? [],
      });
    await this.#numberInTvdb(backend, lists, result);
    await this.#followNames(backend, lists, result.titleId, result.links);
    return { ...result, episodes };
  }

  /** Pages such as "Mills Revisited" that no source knows, with their videos on the review list. */
  #toJoin(library: LibraryIndex): Map<string, [string, FileEntry][]> {
    const found = new Map<string, [string, FileEntry][]>();
    for (const [id, file] of library.files) {
      const title = file.titleId === null ? undefined : library.titles.get(file.titleId);
      if (!title || title.kind !== "series" || title.tmdb || title.tvmaze) continue;
      if (this.#joined.has(file.titleId!) || !showOfRepeats(title.name)) continue;
      if (!file.needsReview || file.missing || file.role !== "main" || library.ignored.has(id))
        continue;
      found.set(file.titleId!, [...(found.get(file.titleId!) ?? []), [id, file]]);
    }
    return found;
  }

  /** Moves the videos of such a page to the show whose list has their episodes, without Claude. */
  async #joinRepeats(
    backend: Backend,
    { sources, country }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    for (const [from, files] of this.#toJoin(library)) {
      if (!active()) return;
      this.#needRoom(writesForRetries(files.length, 1), 7 * files.length);
      const item = { files: await this.#withRoots(backend, files), isSeries: true };
      const { name: title } = library.titles.get(from)!;
      const answer: Answer = { kind: "series", role: "main", title, confidence: 1 };
      const found = await findRepeats(sources, item, answer, country);
      this.#joined.add(from);
      if (!found) continue;
      const catalog = new TitleFinder();
      for (const [id, known] of library.titles) if (id !== from) catalog.add(id, known);
      const looked = { item, answer, found };
      const { titleId, newTitle, episodes, links } = await this.#place(
        backend,
        sources,
        looked,
        catalog,
        new Map(),
      );
      if (this.#backend !== backend || !active()) return;
      const siblings = [...library.files].flatMap(([id, file]) =>
        file.titleId === from ? [id] : [],
      );
      await backend.saveRetried([
        { titleId, newTitle, episodes, links: links.map((one) => ({ ...one, from, siblings })) },
      ]);
    }
  }

  /** The numbers of new videos are from the other sources, but this series uses those of TheTVDB. */
  async #numberInTvdb(
    backend: Backend,
    lists: Lists,
    { titleId, links }: Resolution,
  ): Promise<void> {
    const title = this.#library!.titles.get(titleId);
    if (typeof title?.tvdb !== "string") return;
    const { isWeb } = title;
    const { names, episodes } = await this.#listOf(backend, lists, titleId);
    for (const { fileId, link } of links) {
      const { path } = this.#library!.files.get(fileId)!;
      if (link.role !== "main") continue;
      if (!parseEpisode(path)) {
        const number = episodeByTitle(path, names, episodes);
        Object.assign(link, { season: null, episode: null, ...number, episodeEnd: null });
      }
      if (notInList([link], episodes).length === 0) {
        if (link.reviewReason === "episodes" || link.reviewReason === "no-number")
          Object.assign(link, { needsReview: false, reviewReason: null });
      } else if (link.episode === null && !isWeb && !link.needsReview)
        Object.assign(link, { needsReview: true, reviewReason: "no-number" });
    }
  }

  async #identify(backend: Backend, settings: Settings, active: () => boolean): Promise<void> {
    const { sources } = settings;
    const library = this.#library!;
    const waiting = unidentified(library).filter(([id]) => !this.#handled.has(id));
    if (waiting.length === 0) return;
    this.#set({ working: "identifying", done: 0, total: waiting.length });

    const files = await this.#withRoots(backend, waiting);
    const catalog = new TitleFinder();
    for (const [id, title] of library.titles) catalog.add(id, title);
    const folders = new SeriesFolders();
    for (const file of library.files.values()) folders.add(file);

    const save = async (found: Identified[]) => {
      const count = found.reduce((sum, item) => sum + item.links.length, 0);
      if (count === 0) return;
      // Saved in the same write, because each file that needs another one costs a part of the day.
      const unread = found.flatMap(({ links }) =>
        links.flatMap(({ fileId }): [string, FileEntry][] => {
          const file = library.files.get(fileId);
          return file && file.audio === null && file.subtitles === null ? [[fileId, file]] : [];
        }),
      );
      const tracks = await backend.tracks(unread);
      await backend.save(
        found.map((item) => ({
          ...item,
          links: item.links.map((one) => ({ ...one, tracks: tracks.get(one.fileId) })),
        })),
      );
      for (const { links, films } of found) {
        for (const { fileId, link } of links) {
          this.#handled.add(fileId);
          // An extra is compared with the list once all videos have their places.
          if (!isExtra(link.role)) this.#compared.set(fileId, library.files.get(fileId)!.path);
        }
        if (films) this.#listed.set(films.id, Date.now());
      }
      this.#set({ done: this.#state.done + count });
    };

    const known: Identified[] = [];
    const ask: UnidentifiedFile[] = [];
    for (const file of files) {
      const link = folders.linkFor(file);
      if (!link) ask.push(file);
      else
        known.push({
          titleId: link.titleId!,
          newTitle: null,
          episodes: null,
          links: [{ fileId: file.id, link }],
        });
    }
    const lists: Lists = new Map();
    for (let i = 0; i < known.length && active(); i += 200) {
      const part = known.slice(i, i + 200);
      this.#needRoom(writesFor(part.length, 0), 2 * part.length);
      await this.#followFolders(backend, lists, part);
      await save(part);
    }

    let canReachSongs = true;
    const webSeries = new Set(webSeriesNames(library.titles.values()));
    const items = groupItems(ask);
    const perRound = ITEMS_PER_QUESTION * PARALLEL;
    for (let i = 0; i < items.length && active(); i += perRound) {
      // A video may have been ignored since this began.
      const part = items
        .slice(i, i + perRound)
        .filter((item) => item.files.some(({ id }) => !this.#library?.ignored.has(id)));
      if (part.length === 0) continue;
      const count = part.reduce((sum, item) => sum + item.files.length, 0);
      // Before asking, so that no answer is wasted.
      this.#needRoom(writesFor(count, part.length), count + part.length);
      const found: Identified[] = [];
      const placed = await this.#answer(backend, settings, part, catalog, webSeries, lists, active);
      for (const { details, ...result } of placed) {
        const series = details?.filmSeries?.tmdbId;
        const films =
          series && !this.#library?.films.has(series) && !this.#listed.has(series)
            ? { id: series, list: await listOf(sources, series) }
            : null;
        const { titleId, newTitle } = result;
        if (newTitle?.kind === "music-video" && newTitle.performer && active() && canReachSongs)
          try {
            result.newTitle = withSong(newTitle, await backend.song(newTitle), Date.now());
            this.#sung.add(titleId);
          } catch (error) {
            // It is looked up again after everything is identified.
            console.warn("Songs cannot be looked up now", error);
            canReachSongs = false;
          }
        found.push({ ...result, films });
      }
      if (this.#backend === backend) await save(found);
    }
  }

  #wantedFromDiscs(library: LibraryIndex): DiscTitle[] {
    if (!this.#discs) return [];
    // One that is removed later, and is then on a disc again, needs a new page.
    for (const { tmdb } of library.titles.values()) if (tmdb) this.#fromDiscs.delete(tmdb);
    return titlesWithoutPage(this.#discs, library.titles).filter(
      ({ title }) => !this.#fromDiscs.has(title),
    );
  }

  /**
   * Gives what is only on disc a page, so that it is among the movies and series. TMDB says what it
   * is. Claude is not asked, because what is on the discs is never sent to it.
   */
  async #addDiscTitles(
    backend: Backend,
    { sources, country }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    const wanted = this.#wantedFromDiscs(library);
    if (wanted.length === 0) return;
    this.#set({ working: "discs", done: 0, total: wanted.length });
    const catalog = new TitleFinder();
    for (const [id, title] of library.titles) catalog.add(id, title);
    for (let i = 0; i < wanted.length && active(); i += DISC_TITLES_AT_ONCE) {
      const part = wanted.slice(i, i + DISC_TITLES_AT_ONCE);
      this.#needRoom(2 * part.length + 32, part.length);
      const found: NewTitle[] = [];
      for (const [n, { title }] of part.entries()) {
        if (!active()) return;
        const type: TmdbType = title.startsWith("m") ? "movie" : "tv";
        const ref = { type, id: Number(title.slice(1)) };
        const details = await fetchAgain(sources, { tmdb: ref, tvmaze: null }, [], country);
        // TMDB may have removed it, or the library has the same series from TVmaze alone.
        if (details && !catalog.withRefs(details)) {
          const now = Date.now();
          const titleId = await titleIdFor(details);
          const newTitle = titleFrom(type === "movie" ? "movie" : "series", details, now);
          newTitle.isConcert = isConcertInTmdb(newTitle);
          catalog.add(titleId, {
            ...newTitle,
            tmdb: newTitle.tmdb && tmdbKeyOf(newTitle.tmdb),
            tvmaze: newTitle.tvmaze && (newTitle.tvmaze.id ?? 0),
          });
          found.push({ titleId, newTitle, episodes: await episodesFor(sources, details) });
        }
        this.#set({ done: i + n + 1 });
      }
      if (this.#backend !== backend || !active()) return;
      await backend.saveNewTitles(found);
      for (const { title } of part) this.#fromDiscs.add(title);
    }
  }

  #wantedFilms(library: LibraryIndex): number[] {
    const now = Date.now();
    const { fetch, remove } = filmsDue(library, now);
    return [...fetch, ...remove].filter((id) => now - (this.#listed.get(id) ?? 0) >= FILMS_AFTER);
  }

  /** Brings the lists of movies up to date, which shows what is missing and what is announced. */
  async #listFilms(backend: Backend, { sources }: Settings, active: () => boolean): Promise<void> {
    const library = this.#library!;
    const wanted = this.#wantedFilms(library);
    if (wanted.length === 0) return;
    const old = new Set(filmsDue(library, Date.now()).remove);
    this.#set({ working: "refreshing", done: 0, total: wanted.length });
    for (let i = 0; i < wanted.length && active(); i += FILMS_AT_ONCE) {
      this.#needRoom(32, 0);
      const lists = new Map<number, FilmList | null>();
      for (const id of wanted.slice(i, i + FILMS_AT_ONCE)) {
        lists.set(id, old.has(id) ? null : await listOf(sources, id));
        this.#set({ done: i + lists.size });
      }
      await backend.saveFilms(lists);
      for (const id of lists.keys()) this.#listed.set(id, Date.now());
    }
  }

  #wantedOmdb({ titles, files, omdb }: LibraryIndex): { fetch: string[]; remove: string[] } {
    const now = Date.now();
    if (now < this.#noOmdbUntil) return { fetch: [], remove: [] };
    const owned = new Set([...files.values()].flatMap(({ titleId }) => titleId ?? []));
    const { fetch, remove } = omdbDue(titles, omdb, owned, now);
    // The library shows what was saved only a moment later.
    const isDone = (id: string) =>
      now - (this.#askedOmdb.get(askedKey(id, titles.get(id)!)) ?? 0) < 24 * 60 * MINUTE;
    return { fetch: fetch.filter((id) => !isDone(id)), remove };
  }

  #wantedTrailers(library: LibraryIndex, backend: Backend): TrailersDue {
    const { titles, files, trailers, ignored } = library;
    const now = Date.now();
    const [withTrailer, owned] = [new Set<string>(), new Set<string>()];
    for (const [id, { titleId, role, missing }] of files) {
      if (!titleId || missing || ignored.has(id)) continue;
      if (role === "trailer") withTrailer.add(titleId);
      if (role === "main") owned.add(titleId);
    }
    const canSearch = this.#canSearchTrailers(backend);
    const { fetch, remove } = trailersDue(titles, trailers, { withTrailer, owned }, canSearch, now);
    return {
      // The library shows what was saved only a moment later.
      fetch: fetch.filter(({ id }) => {
        const key = askedTrailerKey(id, titles.get(id)!, trailers.get(id));
        const asked = this.#askedTrailers.get(key);
        const isRecent = asked !== undefined && now - asked.at < 24 * 60 * MINUTE;
        return !isRecent || (canSearch && !asked.isDone);
      }),
      remove,
    };
  }

  #canSearchTrailers = (backend: Backend): boolean =>
    this.#hasYoutube && !this.#state.youtubeProblem && backend.trailerSearches.left() > 0;

  /**
   * Finds a trailer in YouTube for each title without a trailer file, and looks again after a while,
   * because videos disappear and new ones come. TMDB knows most of them. YouTube is asked which of
   * these still play, and is searched for the rest, a few each day.
   */
  async #findTrailers(
    backend: Backend,
    { sources, youtube }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    const { fetch: wanted, remove } = this.#wantedTrailers(library, backend);
    if (wanted.length === 0) return;
    this.#set({ working: "trailers", done: 0, total: wanted.length });
    const work = [
      ...inParts(wanted.filter(({ searchOnly }) => !searchOnly), TRAILERS_AT_ONCE),
      ...inParts(wanted.filter(({ searchOnly }) => searchOnly), TRAILER_SEARCHES_AT_ONCE),
    ]; // prettier-ignore
    let done = 0;
    for (const [n, part] of work.entries()) {
      if (!active()) return;
      this.#needRoom(32, 32);
      const now = Date.now();
      const inTmdb = new Map<string, Awaited<ReturnType<Sources["tmdb"]["trailers"]>>>();
      const toAsk = part.filter(({ id }) => library.titles.get(id)!.tmdb);
      for (const some of inParts(toAsk, TRAILERS_TOGETHER)) {
        if (!active()) return;
        await Promise.all(
          some.map(async ({ id }) => {
            const { tmdb, language } = library.titles.get(id)!;
            const ref = {
              type: tmdb!.startsWith("m") ? ("movie" as const) : ("tv" as const),
              id: Number(tmdb!.slice(1)),
            };
            inTmdb.set(id, await sources.tmdb.trailers(ref, language));
          }),
        );
      }

      const plans = part.map(({ id }) => {
        const title = library.titles.get(id)!;
        const before = library.trailers.get(id);
        const known = before?.of === trailerSource(title) ? before : null;
        const fromSearch = known?.isFromSearch ? known.ids : [];
        return { id, title, known, fromTmdb: inTmdb.get(id) ?? NO_TRAILERS, fromSearch };
      });
      const all = plans.flatMap(({ fromTmdb, fromSearch }) => [
        ...fromTmdb.videos.map(({ id }) => id),
        ...fromSearch,
      ]);
      const playable =
        youtube && !this.#state.youtubeProblem && all.length > 0
          ? await this.#fromYoutube(() => youtube.playable(all))
          : undefined;

      const found = new Map<string, TrailerFacts | null>(
        n === 0 ? remove.map((id) => [id, null]) : [],
      );
      for (const { id, title, known, fromTmdb, fromSearch } of plans) {
        // Also after a stop, because each search counts for the day.
        if (this.#backend !== backend || !active()) break;
        const key = askedTrailerKey(id, title, library.trailers.get(id));
        // What did not play here gets another chance at a regular look, when YouTube says that it plays
        // everywhere.
        const broken = (known?.broken ?? []).filter(
          (one) => known!.checkedAt === 0 || (playable?.get(one)?.isLimited ?? true),
        );
        const { videos, companies } = fromTmdb;
        const rest = videos.filter((video) => !broken.includes(video.id));
        let ids = bestTrailers(rest, companies, playable);
        let isFromSearch = false;
        let searchedAt = known?.searchedAt ?? 0;
        let isDone = true;
        if (ids.length === 0 && fromSearch.length > 0) {
          // Without an answer from YouTube, they stay as long as its rules allow.
          if (!playable && !isTooOld(known!, now + 2 * 24 * 60 * MINUTE)) {
            this.#askedTrailers.set(key, { at: Date.now(), isDone: true });
            this.#set({ done: ++done });
            continue;
          }
          ids = playable ? fromSearch.filter((one) => playable.has(one)) : [];
          isFromSearch = ids.length > 0;
        }
        const mayAgain =
          maySearchAgain(title, searchedAt, now) || broken.length > 0 || fromSearch.length > 0;
        if (ids.length === 0 && mayAgain) {
          isDone = false;
          if (youtube && this.#canSearchTrailers(backend)) {
            backend.trailerSearches.use();
            const result = await this.#fromYoutube(() =>
              findTrailers(youtube, title, fromTmdb.companies, broken),
            );
            if (result) {
              ids = result;
              isFromSearch = ids.length > 0;
              searchedAt = now;
              isDone = true;
            }
          }
        }
        found.set(id, {
          of: trailerSource(title),
          checkedAt: now,
          ids,
          isFromSearch,
          searchedAt: isDone ? searchedAt : 0,
          broken,
        });
        this.#askedTrailers.set(key, { at: Date.now(), isDone });
        this.#set({ done: ++done });
      }
      if (this.#backend !== backend) return;
      if (found.size > 0) await backend.saveTrailers(found);
    }
  }

  /** Looks up scores, awards and what titles lack, until all is there or the lookups of the day are used. */
  async #askOmdb(
    backend: Backend,
    { sources, omdb }: Settings,
    active: () => boolean,
  ): Promise<void> {
    if (!omdb) return;
    const library = this.#library!;
    const { fetch: wanted, remove } = this.#wantedOmdb(library);
    if (wanted.length === 0) return;
    this.#set({ working: "scoring", done: 0, total: wanted.length });

    const imdbIdOf = async ({ tmdb, tvmaze }: TitleEntry): Promise<string | null> => {
      const type: TmdbType = tmdb?.startsWith("m") ? "movie" : "tv";
      const known = tmdb && (await sources.tmdb.imdbId({ type, id: Number(tmdb.slice(1)) }));
      if (known || !tvmaze) return known || null;
      return (await sources.tvmaze.details(tvmaze))?.external.imdb ?? null;
    };
    const state = { failed: 0, isOver: false };
    /** Undefined when there was no answer. */
    const lookUp = async (id: string): Promise<OmdbFound | undefined> => {
      const title = library.titles.get(id)!;
      const before = library.omdb.get(id);
      const of = omdbSource(title)!;
      const imdbId = (before?.of === of && before.imdbId) || (await imdbIdOf(title));
      try {
        const answer = imdbId === null ? null : await omdb.title(imdbId);
        if (imdbId !== null) state.failed = 0;
        return { of, checkedAt: Date.now(), imdbId, answer };
      } catch (error) {
        if (!(error instanceof LookupError)) throw error;
        if (error instanceof OmdbLimit)
          this.#pauseOmdb(OMDB_AFTER_LIMIT, { omdbLimit: true, omdbProblem: null });
        else if (error.reason === "failed" && ++state.failed < MOST_FAILED_OMDB) {
          this.#askedOmdb.set(askedKey(id, title), Date.now());
          return undefined;
        } else if (error.reason === "key")
          this.#pauseOmdb(24 * 60 * MINUTE, { omdbLimit: false, omdbProblem: error.message });
        else this.#pauseOmdb(OMDB_AFTER_FAILURE, { omdbLimit: false, omdbProblem: error.message });
        state.isOver = true;
        return undefined;
      }
    };

    for (let i = 0; i < wanted.length && active() && !state.isOver; i += OMDB_AT_ONCE) {
      this.#needRoom(32, OMDB_AT_ONCE + 32);
      const part = wanted.slice(i, i + OMDB_AT_ONCE);
      const found = new Map<string, OmdbFound | null>(
        i === 0 ? remove.map((id) => [id, null]) : [],
      );
      let problem: unknown = null;
      for (
        let n = 0;
        n < part.length && active() && !state.isOver && !problem;
        n += OMDB_TOGETHER
      ) {
        const ids = part.slice(n, n + OMDB_TOGETHER);
        for (const [at, result] of (await Promise.allSettled(ids.map(lookUp))).entries()) {
          if (result.status === "rejected") problem ??= result.reason;
          else if (result.value) found.set(ids[at]!, result.value);
        }
        this.#set({ done: i + Math.min(n + OMDB_TOGETHER, part.length) });
      }
      // Also after a stop, because each lookup counts for the day.
      if (this.#backend !== backend) return;
      if (found.size > 0) await backend.saveOmdb(found);
      for (const [id, one] of found)
        if (one) this.#askedOmdb.set(askedKey(id, library.titles.get(id)!), Date.now());
      if (problem) throw problem;
      if (!state.isOver && active()) this.#set({ omdbProblem: null, omdbLimit: false });
    }
  }

  #wantedAlbums({ titles, files, ignored, albums }: LibraryIndex) {
    if (Date.now() - this.#noAlbums < ALBUMS_AGAIN) return { fetch: [], remove: [] };
    const { fetch, remove } = albumsDue(folderAlbums(titles, files, ignored), albums, Date.now());
    return {
      // The library shows what was saved only a moment later.
      fetch: fetch.filter((folder) => this.#checkedAlbums.get(folder.key) !== albumStamp(folder)),
      remove,
    };
  }

  /** Asks whether the songs of each album folder are on that album. */
  async #checkAlbums(backend: Backend, active: () => boolean): Promise<void> {
    const { fetch: wanted, remove } = this.#wantedAlbums(this.#library!);
    if (wanted.length === 0) return;
    this.#set({ working: "albums", done: 0, total: wanted.length });
    let isAway = false;
    for (let i = 0; i < wanted.length && active() && !isAway; i += ALBUMS_AT_ONCE) {
      this.#needRoom(32, 0);
      const found = new Map<string, AlbumCheck | null>(
        i === 0 ? remove.map((key) => [key, null]) : [],
      );
      for (const folder of wanted.slice(i, i + ALBUMS_AT_ONCE)) {
        if (!active()) break;
        try {
          const check = await backend.checkAlbum(folder);
          found.set(folder.key, check);
        } catch (error) {
          if (!(error instanceof LookupError)) throw error;
          console.warn("The songs of an album could not be checked", error);
          // One odd answer must not keep the others waiting.
          if (error.reason === "failed") this.#checkedAlbums.set(folder.key, albumStamp(folder));
          else {
            this.#noAlbums = Date.now();
            isAway = true;
            break;
          }
        }
        this.#set({ done: this.#state.done + 1 });
      }
      // Also after a stop, because each takes a while.
      if (this.#backend !== backend) return;
      if (found.size > 0) await backend.saveAlbums(found);
      for (const [key, check] of found) if (check) this.#checkedAlbums.set(key, check.of);
    }
  }

  /** Looks for posters on the web, and for the moment in the video that shows the title. */
  async #findPictures(
    backend: Backend,
    { sources }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const wanted = wantPictures(this.#library!).filter(
      ({ titleId }) => !this.#pictured.has(titleId),
    );
    if (wanted.length === 0) return;
    this.#set({ working: "picturing", done: 0, total: wanted.length });
    for (let i = 0; i < wanted.length; i += PAGES_PER_QUESTION) {
      const all = wanted.slice(i, i + PAGES_PER_QUESTION);
      this.#needRoom(writesForPictures(all.length), 2 * all.length);
      // Nothing is saved without a look into the video, or it would never get one.
      const reached = await Promise.all(all.map(({ file }) => backend.isReachable(file)));
      const part = all.filter((_, n) => reached[n]);
      const named = part.filter(({ title }) => maySearch(title, sources.tmdbForClaude));
      if (!active()) return;
      const answers = named.length > 0 ? await backend.findPages(named.map((one) => one.title)) : null; // prettier-ignore
      const pagesOf = new Map(named.map(({ titleId }, n) => [titleId, answers?.[n] ?? []]));
      const online: NewPicture[][] = [];
      const own: (NewPicture[] | null)[] = [];
      for (const { titleId, title, file } of part) {
        if (!active()) return;
        const pages = pagesOf.get(titleId) ?? [];
        online.push(pages.length > 0 ? await backend.webPictures(pages, title) : []);
        // The drive can be taken away at any time.
        own.push(await backend.videoPictures(file, title).catch(() => null));
        this.#set({ done: this.#state.done + 1 });
      }
      if (this.#backend !== backend || !active()) return;
      const found = withoutRepeated(online).flatMap((web, n): FoundPictures[] => {
        const { titleId, fileId, title } = part[n]!;
        if (!own[n]) return [];
        const pictures = [...web, ...own[n]];
        return [{ titleId, fileId, pictures, chosen: bestPicture(pictures, title.kind) }];
      });
      if (found.length > 0) await backend.savePictures(found);
      for (const { titleId } of all) this.#pictured.add(titleId);
      this.#set({ done: i + all.length });
    }
  }

  async #makeStills(backend: Backend, active: () => boolean): Promise<void> {
    const wanted = wantStill(this.#library!, backend.noStill).filter(
      ([id]) => !this.#tried.has(id),
    );
    if (wanted.length === 0) return;
    this.#set({ working: "stills", done: 0, total: wanted.length });
    const unreachable = new Set<string>();
    let ready: StillImage[] = [];
    const save = async () => {
      if (ready.length > 0) await backend.saveStills(ready);
      ready = [];
    };
    for (const [n, [fileId, file]] of wanted.entries()) {
      if (!active()) break;
      if (!unreachable.has(file.rootId) && !this.#library?.ignored.has(fileId)) {
        if (ready.length === 0) this.#needRoom(3 * STILLS_AT_ONCE, STILLS_AT_ONCE);
        try {
          const still = await backend.still(file);
          if (still) ready.push({ fileId, ...still });
          else backend.noStill.add(fileId);
        } catch {
          // Most likely the drive is offline. Leave its other files for another time.
          unreachable.add(file.rootId);
        }
      }
      this.#tried.add(fileId);
      this.#set({ done: n + 1 });
      if (ready.length === STILLS_AT_ONCE) await save();
    }
    await save();
  }

  /** Finds covers for the songs that were looked up before the app knew them, once. */
  async #findCovers(backend: Backend, active: () => boolean): Promise<void> {
    const wanted = coversWanted(this.#library!);
    if (wanted.length === 0 || Date.now() - this.#noCovers < COVERS_AGAIN) return;
    this.#set({ working: "refreshing", done: 0, total: wanted.length });
    for (let i = 0; i < wanted.length; i += COVERS_AT_ONCE) {
      if (!active()) return;
      const part = wanted.slice(i, i + COVERS_AT_ONCE);
      this.#needRoom(part.length + 32, 2 * part.length);
      let covers: ReadonlyMap<string, Cover>;
      try {
        covers = await backend.covers(part);
      } catch (error) {
        if (!(error instanceof LookupError)) throw error;
        console.warn("Covers cannot be looked up now", error);
        this.#noCovers = Date.now();
        return;
      }
      if (this.#backend !== backend) return;
      await backend.saveCovers(covers);
      this.#set({ done: i + part.length });
    }
    if (active()) await backend.coversChecked();
  }

  /** Looks up the songs that were identified before the app did so, or while it could not. */
  async #findSongs(backend: Backend, active: () => boolean): Promise<void> {
    const library = this.#library!;
    const wanted = songsWanted(library).filter((id) => !this.#sung.has(id));
    if (wanted.length === 0) return;
    this.#set({ working: "refreshing", done: 0, total: wanted.length });
    for (let i = 0; i < wanted.length && active(); i += SONGS_AT_ONCE) {
      this.#needRoom(2 * SONGS_AT_ONCE, SONGS_AT_ONCE);
      const songs = new Map<string, SongDetails>();
      for (const id of wanted.slice(i, i + SONGS_AT_ONCE)) {
        if (!active()) break;
        songs.set(id, await backend.song(library.titles.get(id)!));
        this.#set({ done: i + songs.size });
      }
      await backend.saveSongs(songs);
      for (const id of songs.keys()) this.#sung.add(id);
    }
  }

  /**
   * Looks for web series in YouTube, and keeps what was found up to date. It comes last, because a
   * web series is easier to recognize when all of its videos are there.
   */
  async #listVideos(backend: Backend, { youtube }: Settings, active: () => boolean): Promise<void> {
    if (Date.now() - this.#lastYoutube > 24 * 60 * MINUTE) {
      this.#needRoom(200, 200);
      let canAsk = youtube !== null;
      for (const { titleId, listId, fetchedAt } of await backend.youtubeDue()) {
        if (!active()) return;
        const content =
          canAsk && listId
            ? await this.#fromYoutube(() => youtube!.load({ id: listId }))
            : undefined;
        if (content !== undefined)
          await backend.saveYoutube(titleId, content ? { content } : "gone");
        else {
          canAsk = false;
          // YouTube does not allow keeping it any longer. The app may not be open on the last day.
          if (!isCurrent({ fetchedAt }, Date.now() + 2 * 24 * 60 * MINUTE))
            await backend.saveYoutube(titleId, "gone");
        }
      }
      this.#lastYoutube = Date.now();
    }
    if (!youtube) return;
    const library = this.#library!;
    const wanted = this.#toSeek(library);
    if (wanted.length === 0) return;
    this.#set({ working: "listing", done: 0, total: wanted.length });
    for (const [n, [titleId, paths]] of wanted.entries()) {
      if (!active()) return;
      this.#needRoom(34, 2);
      const { name, originalName, englishName, listedName } = library.titles.get(titleId)!;
      const content = await this.#fromYoutube(() =>
        findYoutubeList(youtube, [name, originalName, englishName, listedName], paths),
      );
      // The others would fail too. They are looked for when the app starts again, or the next day.
      if (content === undefined) return;
      await backend.saveYoutube(titleId, content ? { content } : { content, videos: paths.length });
      this.#sought.set(titleId, paths.length);
      this.#set({ done: n + 1 });
    }
  }

  #toSeek(library: LibraryIndex): [string, string[]][] {
    return [...wantYoutube(library)].filter(
      ([id, paths]) => (this.#sought.get(id) ?? 0) < paths.length,
    );
  }

  #toRevive(library: LibraryIndex): [string, number][] {
    return [...wantRevival(library)].filter(([id, count]) => (this.#revived.get(id) ?? 0) < count);
  }

  /** Adds the episodes of series that came back. Each refresh does the same, to keep them. */
  async #findRevivals(
    backend: Backend,
    { sources, country }: Settings,
    active: () => boolean,
  ): Promise<void> {
    const library = this.#library!;
    const wanted = this.#toRevive(library);
    if (wanted.length === 0) return;
    this.#set({ working: "completing", done: 0, total: wanted.length });
    for (const [n, [id, count]] of wanted.entries()) {
      if (!active()) return;
      this.#needRoom(34, 2);
      const { tmdb, tvmaze, outline } = library.titles.get(id)!;
      const files = [...library.files.values()].filter(
        ({ titleId, role }) => titleId === id && role === "main",
      );
      const refs = {
        tmdb: tmdb?.startsWith("t") ? { type: "tv" as const, id: Number(tmdb.slice(1)) } : null,
        tvmaze: { id: tvmaze },
      };
      const details = await fetchAgain(sources, refs, files, country);
      if (this.#backend !== backend || !active()) return;
      const episodes = details?.episodes ?? null;
      const before = afterLast(files, readOutline(outline ?? [])).length;
      if (details && episodes && afterLast(files, episodes).length < before)
        await backend.saveRefreshed([{ id, details, tvdb: null, episodes }]);
      this.#revived.set(id, count);
      this.#set({ done: n + 1 });
    }
  }

  /** Takes back the lists of TheTVDB that may be of another series with the same name. */
  async #dropUnproven(backend: Backend, active: () => boolean): Promise<void> {
    for (const [id, videos] of await unprovenTvdb(this.#library!)) {
      if (this.#dropped.has(id)) continue;
      if (!active()) return;
      this.#needRoom(34, 2);
      const { year } = this.#library!.titles.get(id)!;
      // The right year speaks for the list. A person can have added it since.
      const isRight = year !== null && !isOtherYear(await backend.episodes(id), year);
      if (!isRight) await backend.dropTvdb(id, videos);
      this.#dropped.add(id);
    }
  }

  #toComplete(library: LibraryIndex): [string, VideosOfSeries][] {
    return [...wantTvdb(library)].filter(
      ([id, { without }]) => (this.#completed.get(id) ?? 0) < without,
    );
  }

  /** Looks for better lists of episodes in TheTVDB, for series whose list lacks some videos. */
  async #completeLists(
    backend: Backend,
    { sources, country, tvdb }: Settings,
    active: () => boolean,
  ): Promise<void> {
    if (!tvdb || this.#state.tvdbProblem) return;
    const library = this.#library!;
    const wanted = this.#toComplete(library);
    if (wanted.length === 0) return;
    this.#set({ working: "completing", done: 0, total: wanted.length });
    for (const [n, [titleId, { all, counted, without }]] of wanted.entries()) {
      if (!active()) return;
      // Each file can change, and with it up to 32 index records and the marks of the profiles.
      this.#needRoom(all.length + 64, all.length + 64);
      const title = library.titles.get(titleId)!;
      const { name, originalName, englishName, listedName, year, isWeb } = title;
      const names = [name, originalName, englishName, listedName];
      const show = title.tvmaze ? await sources.tvmaze.details(title.tvmaze) : null;
      const other = title.tmdb?.startsWith("t")
        ? await sources.tmdb.details({ type: "tv", id: Number(title.tmdb.slice(1)) }, country)
        : null;
      const ids = [show?.external.tvdb ?? null, other?.external.tvdb ?? null];
      const found = await this.#fromTvdb(async () => {
        const lists: TvdbList[] = [];
        for (const choice of await tvdbChoices(tvdb, { names, year, isWeb, tvdb: ids })) {
          const { id, isGuess, isSameYear } = choice;
          const episodes = await tvdb.episodes(id);
          if (!episodes?.length) continue;
          // The name alone can be that of another series, such as one with a translated name.
          const isProven =
            !isGuess || isSameYear || (await hasTitleFrom(episodes, names, [...counted.values()]));
          if (isProven) lists.push({ id, isGuess, episodes });
        }
        return lists;
      });
      // The others would fail too.
      if (found === undefined || this.#backend !== backend || !active()) return;
      const paths = [...counted.values()].map(({ path }) => path);
      const counts = await countTitles(
        names,
        found.map(({ episodes }) => episodes),
        paths,
      );
      if (this.#backend !== backend || !active()) return;
      const [best = null] = found
        .map((list, i) => ({ list, count: counts[i]! }))
        .toSorted((a, b) => b.count - a.count)
        .map(({ list }) => list);
      await backend.saveTvdb(titleId, best, { all, counted: new Set(counted.keys()) });
      this.#completed.set(titleId, without);
      // The names in the new list can be others.
      for (const id of all) this.#compared.delete(id);
      this.#set({ done: n + 1 });
    }
  }

  /** Undefined when TheTVDB cannot be asked now, which must not stop anything else. */
  async #fromTvdb<T>(ask: () => Promise<T>): Promise<T | undefined> {
    if (this.#state.tvdbProblem) return undefined;
    try {
      return await ask();
    } catch (error) {
      // It is tried again soon. A key that is refused is not asked with again until the next start.
      if (!(error instanceof LookupError) || error.reason === "offline") throw error;
      this.#set({ tvdbProblem: error.message });
      return undefined;
    }
  }

  /** Undefined when YouTube cannot be asked now, which must not stop anything else. */
  async #fromYoutube<T>(ask: () => Promise<T>): Promise<T | undefined> {
    try {
      const answer = await ask();
      if (this.#state.youtubeProblem) this.#set({ youtubeProblem: null });
      return answer;
    } catch (error) {
      if (!(error instanceof LookupError)) throw error;
      this.#set({ youtubeProblem: error.message });
      return undefined;
    }
  }

  /**
   * Titles that were saved before this app knew TVmaze, film series, what is missing, the names of
   * episodes, people and wide pictures.
   */
  #outdated(): RefreshDue[] {
    return [...this.#library!.titles]
      .flatMap(([id, title]) => {
        const { tmdb, tvmaze, filmSeries, filmSeriesId, people, artPath, tvdb } = title;
        if ((!tmdb && !tvmaze) || this.#renewed.has(id)) return [];
        const type: TmdbType = tmdb?.startsWith("m") ? "movie" : "tv";
        const isKnown =
          type === "tv"
            ? tvmaze !== null && title.outline !== null && title.episodeNames !== null
            : filmSeries === "" || filmSeriesId !== null;
        if (isKnown && people && artPath !== null && !this.#misplaced.has(id)) return [];
        return [
          {
            id,
            tmdb: tmdb ? { type, id: Number(tmdb.slice(1)) } : null,
            tvmaze: tvmaze ? { id: tvmaze } : null,
            tvdb: typeof tvdb === "string" ? Number(tvdb) : null,
          },
        ];
      })
      .slice(0, 50);
  }

  /** Adds what newer versions know about titles. */
  async #renew(backend: Backend, settings: Settings, active: () => boolean): Promise<void> {
    while (active()) {
      const old = this.#outdated();
      if (old.length === 0) return;
      this.#needRoom(200, 200);
      await this.#fetchAll(backend, settings, old);
    }
  }

  /** Keeps what comes from TMDB and TVmaze up to date. */
  async #refresh(backend: Backend, settings: Settings, active: () => boolean): Promise<void> {
    while (active()) {
      this.#needRoom(200, 200);
      const due = await backend.toRefresh();
      if (due.length === 0) {
        this.#lastRefresh = Date.now();
        return;
      }
      await this.#fetchAll(backend, settings, due);
    }
  }

  async #fetchAll(
    backend: Backend,
    { sources, country, tvdb: source }: Settings,
    titles: RefreshDue[],
  ): Promise<void> {
    this.#set({ working: "refreshing", done: 0, total: titles.length });
    const fresh: Refreshed[] = [];
    const files = new Map<string, FileEntry[]>(titles.map(({ id }) => [id, []]));
    for (const file of this.#library!.files.values())
      if (file.role === "main") files.get(file.titleId ?? "")?.push(file);
    for (const { id, tvdb, ...refs } of titles) {
      const details = await fetchAgain(sources, refs, files.get(id)!, country);
      // Without an answer from TheTVDB, the list stays. The other sources can number in another way.
      let episodes: EpisodeInfo[] | null = null;
      if (!tvdb) episodes = details && (await episodesFor(sources, details));
      else if (source) episodes = (await this.#fromTvdb(() => source.episodes(tvdb))) || null;
      this.#renewed.add(id);
      fresh.push({ id, details, tvdb, episodes: tvdb && !episodes?.length ? null : episodes });
      this.#set({ done: fresh.length });
    }
    await backend.saveRefreshed(fresh);
  }
}

/** A documentary or a drama about musicians has another genre too. */
const isConcertInTmdb = ({ kind, genres }: Title): boolean =>
  kind === "movie" && genres.length === 1 && genres[0] === "Music";

const listOf = async (sources: Sources, id: number): Promise<FilmList> => ({
  fetchedAt: Date.now(),
  parts: await sources.tmdb.films(id),
});

/** A title that is corrected is looked up again. */
const askedKey = (id: string, title: TitleEntry) => `${id} ${omdbSource(title)}`;

const NO_TRAILERS = { videos: [], companies: [] };

/** A title is looked up again when it is corrected, and when its trailers did not play. */
const askedTrailerKey = (id: string, title: TitleEntry, facts: TrailerFacts | undefined) =>
  `${id} ${trailerSource(title)} ${facts?.checkedAt === 0 ? facts.broken.join() : ""}`;

function inParts<T>(all: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < all.length; i += size) parts.push(all.slice(i, i + size));
  return parts;
}

/** The names and the episodes of series, by title. */
type Lists = Map<string, { names: (string | null | undefined)[]; episodes: EpisodeInfo[] }>;

/** Asks again about items without a usable answer, and then falls back to the file name. */
async function askTwice(
  backend: Backend,
  items: QuestionItem[],
  webSeries: string[],
): Promise<Answer[]> {
  const answers = await backend.ask(items, webSeries);
  const open = items.filter((_, n) => !answers[n]);
  const second = open.length > 0 ? await backend.ask(open, webSeries) : [];
  return items.map(
    (item, n) => answers[n] ?? second[open.indexOf(item)] ?? answerFromName(item.files[0]!),
  );
}
