/**
 * The compact index: just enough about every title and file to browse, search
 * and filter, packed into a fixed number of records. Opening the app costs one
 * read for each record that changed, instead of one for each of 20,000 videos.
 *
 * index/{shard} = { titles: {id: packed}, files: {id: packed}, updatedAt: serverTimestamp() }
 *
 * Each entry is a separate map field, so two devices can update different
 * entries of one record at once without a transaction. An entry must be written
 * in the same batch as the title or file it describes.
 */
import { z } from "zod";
import {
  FILE_ROLES,
  HDR_KINDS,
  TITLE_KINDS,
  VIDEO_TYPES,
  type FileRole,
  type Hdr,
  type People,
  type Title,
  type TitleKind,
  REVIEW_REASONS,
  type ReviewReason,
  type VideoFile,
  type VideoType,
} from "./format.ts";
import { tmdbKeyOf } from "./identify/tmdb.ts";
import { hashOf, number, pack, text, texts as list, unpack, type Value } from "./packed.ts";
import { coverPath } from "./posters.ts";
import { isRatedByHand } from "./rating.ts";
import { shortAudio, shortSubtitles, type Tracks } from "./tracks.ts";

/** Changing this means repacking everything, so it needs a new format version. */
export const INDEX_SHARDS = 32;

export const indexShardSchema = z.looseObject({
  titles: z.record(z.string(), z.string()).default({}),
  files: z.record(z.string(), z.string()).default({}),
  /** The movies of each film series, by its number in TMDB; see packFilms. Only the index has them. */
  films: z.record(z.string(), z.string()).default({}),
  /** What OMDb says about each title, by its ID; see packOmdb. Only the index has it. */
  omdb: z.record(z.string(), z.string()).default({}),
  /** Whether songs are on the album of their folder; see packAlbumCheck. Only the index has it. */
  albums: z.record(z.string(), z.string()).default({}),
  /** The trailers in YouTube of each title, by its ID; see packTrailers. Only the index has them. */
  trailers: z.record(z.string(), z.string()).default({}),
  // Plus `updatedAt`, a Firestore server timestamp, which only queries use.
});
export type IndexShard = z.infer<typeof indexShardSchema>;

/** Which record holds an ID. */
export const shardOf = (id: string): string => String(hashOf(id) % INDEX_SHARDS).padStart(2, "0");

export interface TitleEntry {
  kind: TitleKind;
  name: string;
  originalName: string | null;
  englishName: string | null;
  listedName: string | null;
  language: string | null;
  year: number | null;
  performer: string | null;
  genres: string[];
  minimumAge: number | null;
  /** A person said that it has no rating. Unknown for what was last saved before 0.9.39. */
  isUnrated?: boolean;
  posterPath: string | null;
  /** The wide picture, "" when there is none, or null when nobody looked. */
  artPath: string | null;
  addedAt: number;
  /** "m603" for a movie and "t1399" for a series in TMDB; see tmdbKeyOf. */
  tmdb: string | null;
  /** The show in TVmaze, 0 when it was looked up in vain, or null when it was not. */
  tvmaze: number | null;
  /** The name of the film series, "" when it is in none, or null when nobody looked. */
  filmSeries: string | null;
  filmSeriesPoster: string | null;
  /** Its number in TMDB, 0 when TMDB does not have it, or null when nobody looked. */
  filmSeriesId: number | null;
  /** The episodes of a series; see episodeOutline. Null when nobody looked. */
  outline: string[] | null;
  /** The names of its episodes; see packEpisodeNames. Null when nobody looked. */
  episodeNames: string[] | null;
  /** Null when nobody looked. */
  people: Pick<People, "directors" | "writers" | "actors"> | null;
  /** Of a song: the name, "" when none is known, or null when nobody looked. */
  album: string | null;
  /** The year that the album came out. */
  albumYear: number | null;
  /** A series made for the internet. */
  isWeb: boolean;
  /** A movie that is a recorded concert. */
  isConcert: boolean;
  /** A movie that is a recorded musical on a stage. */
  isMusical: boolean;
  /**
   * The playlist or channel in YouTube, or "" when a person wants none. A number says how many of its
   * videos there were when none was found, and null that nobody looked.
   */
  youtube: string | number | null;
  /**
   * The series in TheTVDB that the episodes are from, as text. A number says how many of its videos
   * were in no list when TheTVDB had no better one, and null that nobody looked.
   */
  tvdb: string | number | null;
  /** The picture in place of a poster; see `picture` in format.ts. Null when nobody looked. */
  picture: { state: "review" | "settled" | "none"; changedAt: number } | null;
}

export interface FileEntry {
  rootId: string;
  path: string;
  titleId: string | null;
  type: VideoType | null;
  role: FileRole;
  season: number | null;
  episode: number | null;
  episodeEnd: number | null;
  durationSeconds: number | null;
  height: number | null;
  /** When a scan first found it. */
  addedAt: number;
  /** The date of the file on disk. Null until a scan by 0.9.33 or later has saved it. */
  modifiedAt: number | null;
  /** In bytes. Null until a scan by 0.9.35 or later has saved it. */
  size: number | null;
  missing: boolean;
  needsReview: boolean;
  hasThumbnail: boolean;
  /** Here so that a title page can name its files without reading each one. */
  label: string | null;
  edition: string | null;
  reviewReason: ReviewReason | null;
  /** A person decided what it is. Unknown for what was last saved before 0.9.32. */
  isByHand?: boolean;
  /** One text for each track, such as "en 5.1", "en 7.1 Atmos" or "und". Null when not known. */
  audio: string[] | null;
  /** The languages, with "+" for one that is only in a separate file: "he", "en+". */
  subtitles: string[] | null;
  /** Null for other videos, and also when nobody has looked. */
  hdr: Hdr | null;
}

const names = (value: Value) => list(value) ?? [];

/** Names that repeat the shown one are dropped to save space. */
const unlessSame = (value: string | null, name: string) => (value === name ? null : value);

function youtubeOf({ youtube, userFields }: Title): TitleEntry["youtube"] {
  if (!youtube) return null;
  return youtube.listId ?? (userFields.includes("youtube") ? "" : youtube.videos);
}

/** The index stores the position, so only append. */
const PICTURE_STATES = ["settled", "review", "none"] as const;
const pictureOf = (seconds: number | null, state: number | null): TitleEntry["picture"] =>
  seconds === null
    ? null
    : { state: PICTURE_STATES[state ?? 0] ?? "settled", changedAt: seconds * 1000 };

export function packTitle(title: Title): string {
  return pack([
    TITLE_KINDS.indexOf(title.kind),
    title.name,
    unlessSame(title.originalName, title.name),
    unlessSame(title.englishName, title.name),
    title.language,
    title.year,
    title.performer,
    title.genres.length > 0 ? title.genres : null,
    title.minimumAge,
    title.song?.cover
      ? coverPath(title.song.cover)
      : (title.tvmaze?.posterPath ?? title.tmdb?.posterPath ?? null),
    Math.floor(title.createdAt / 1000),
    title.tmdb && tmdbKeyOf(title.tmdb),
    title.tvmaze && (title.tvmaze.id ?? 0),
    title.filmSeries && (title.filmSeries.name ?? ""),
    title.filmSeries?.posterPath ?? null,
    title.filmSeries?.name ? (title.filmSeries.tmdbId ?? 0) : null,
    title.outline,
    title.people && title.people.directors,
    title.people?.writers.length ? title.people.writers : null,
    title.people?.actors.length ? title.people.actors : null,
    title.song && (title.song.album?.name ?? ""),
    title.isWeb ? 1 : null,
    youtubeOf(title),
    title.song?.album?.released ? Number(title.song.album.released.slice(0, 4)) : null,
    title.isConcert ? 1 : null,
    title.art && (title.art.path ?? ""),
    unlessSame(title.listedName, title.name),
    title.tvdb && (title.tvdb.id === null ? title.tvdb.videos : String(title.tvdb.id)),
    title.picture && Math.floor(title.picture.changedAt / 1000),
    title.picture && (PICTURE_STATES.indexOf(title.picture.state) || null),
    title.episodeNames,
    title.minimumAge === null && isRatedByHand(title) ? 1 : null,
    title.isMusical ? 1 : null,
  ]);
}

export function unpackTitle(packed: string): TitleEntry {
  const at = unpack(packed);
  const name = text(at(1)) ?? "";
  return {
    kind: TITLE_KINDS[number(at(0)) ?? -1] ?? "other",
    name,
    originalName: text(at(2)),
    englishName: text(at(3)),
    listedName: text(at(26)),
    language: text(at(4)),
    year: number(at(5)),
    performer: text(at(6)),
    genres: names(at(7)),
    minimumAge: number(at(8)),
    isUnrated: at(31) === 1,
    posterPath: text(at(9)),
    artPath: text(at(25)),
    addedAt: (number(at(10)) ?? 0) * 1000,
    tmdb: text(at(11)),
    tvmaze: number(at(12)),
    filmSeries: text(at(13)),
    filmSeriesPoster: text(at(14)),
    filmSeriesId: number(at(15)),
    outline: list(at(16)),
    episodeNames: list(at(30)),
    people: list(at(17)) && {
      directors: names(at(17)),
      writers: names(at(18)),
      actors: names(at(19)),
    },
    album: text(at(20)),
    albumYear: number(at(23)),
    isWeb: at(21) === 1,
    isConcert: at(24) === 1,
    isMusical: at(32) === 1,
    youtube: text(at(22)) ?? number(at(22)),
    tvdb: text(at(27)) ?? number(at(27)),
    picture: pictureOf(number(at(28)), number(at(29))),
  };
}

const MISSING = 1;
const NEEDS_REVIEW = 2;
const HAS_THUMBNAIL = 4;
const BY_HAND = 8;

export function packFileEntry(entry: FileEntry): string {
  const flags =
    (entry.missing ? MISSING : 0) |
    (entry.needsReview ? NEEDS_REVIEW : 0) |
    (entry.hasThumbnail ? HAS_THUMBNAIL : 0) |
    (entry.isByHand ? BY_HAND : 0);
  return pack([
    entry.rootId,
    entry.path,
    Math.floor(entry.addedAt / 1000),
    entry.titleId,
    entry.type === null ? null : VIDEO_TYPES.indexOf(entry.type),
    FILE_ROLES.indexOf(entry.role) || null,
    entry.season,
    entry.episode,
    entry.episodeEnd,
    entry.durationSeconds === null ? null : Math.round(entry.durationSeconds),
    entry.height,
    flags || null,
    entry.label,
    entry.edition,
    entry.reviewReason && REVIEW_REASONS.indexOf(entry.reviewReason),
    entry.audio,
    entry.subtitles,
    entry.modifiedAt === null ? null : Math.floor(entry.modifiedAt / 1000),
    entry.size,
    entry.hdr && HDR_KINDS.indexOf(entry.hdr),
  ]);
}

/** The short form of the tracks, as the index holds it. */
export const shortTracks = ({
  audio,
  subtitles,
  hdr,
}: Tracks): Pick<FileEntry, "audio" | "subtitles" | "hdr"> => ({
  audio: audio && shortAudio(audio),
  subtitles: subtitles && shortSubtitles(subtitles),
  hdr,
});

/** What the index holds about a file. */
export function fileEntry(file: VideoFile): FileEntry {
  return {
    ...file,
    ...shortTracks(file),
    missing: file.status === "missing",
    isByHand: file.identifiedBy === "user",
  };
}

export function packFile(file: VideoFile): string {
  return packFileEntry(fileEntry(file));
}

export function unpackFile(packed: string): FileEntry {
  const at = unpack(packed);
  const modified = number(at(17));
  const flags = number(at(11)) ?? 0;
  return {
    rootId: text(at(0)) ?? "",
    path: text(at(1)) ?? "",
    addedAt: (number(at(2)) ?? 0) * 1000,
    modifiedAt: modified === null ? null : modified * 1000,
    size: number(at(18)),
    titleId: text(at(3)),
    type: VIDEO_TYPES[number(at(4)) ?? -1] ?? null,
    role: FILE_ROLES[number(at(5)) ?? 0] ?? "other-extra",
    season: number(at(6)),
    episode: number(at(7)),
    episodeEnd: number(at(8)),
    durationSeconds: number(at(9)),
    height: number(at(10)),
    missing: (flags & MISSING) !== 0,
    needsReview: (flags & NEEDS_REVIEW) !== 0,
    hasThumbnail: (flags & HAS_THUMBNAIL) !== 0,
    isByHand: (flags & BY_HAND) !== 0,
    label: text(at(12)),
    edition: text(at(13)),
    reviewReason: REVIEW_REASONS[number(at(14)) ?? -1] ?? null,
    audio: list(at(15)),
    subtitles: list(at(16)),
    hdr: HDR_KINDS[number(at(19)) ?? -1] ?? null,
  };
}
