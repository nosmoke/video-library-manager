/**
 * The shared database format. docs/DATA_FORMAT.md explains the reasoning.
 *
 * Every record that another device may write is parsed with these schemas on
 * the way in. Unknown fields are kept, so an older app never drops data that a
 * newer one wrote within the same format version.
 */
import { z } from "zod";

/** Must equal "database" in versions.json; a unit test enforces it. */
export const FORMAT_VERSION = 1;

const id = z.string().min(1).max(128);
/** Milliseconds since 1970, UTC. */
const timestamp = z.number().int().nonnegative();
/** A Pacific calendar day, because that is when Firebase's daily limits reset. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().nonnegative();

export const VIDEO_TYPES = [
  "movie",
  "episode",
  "short",
  "trailer",
  "music-video",
  "stand-up",
  "home-video",
  "other",
] as const;
export const videoTypeSchema = z.enum(VIDEO_TYPES);
export type VideoType = z.infer<typeof videoTypeSchema>;

export const TITLE_KINDS = [
  "movie",
  "series",
  "short",
  "music-video",
  "stand-up",
  "home-video",
  "other",
] as const;
export const titleKindSchema = z.enum(TITLE_KINDS);
export type TitleKind = z.infer<typeof titleKindSchema>;

/** `main` covers every full copy or edition; the rest are extras. */
export const FILE_ROLES = [
  "main",
  "trailer",
  "featurette",
  "behind-the-scenes",
  "deleted-scene",
  "other-extra",
] as const;
export const fileRoleSchema = z.enum(FILE_ROLES);
export type FileRole = z.infer<typeof fileRoleSchema>;

export const isExtra = (role: FileRole): boolean => role !== "main";

/** Who decided something. A `user` value is never overwritten by the others. */
export const sourceSchema = z.enum(["file-name", "claude", "tmdb", "user"]);

/**
 * libraries/{uid}: the complete library of one Google account, named by its
 * Firebase user ID. All its records are below it, and no other account can see
 * them.
 */
export const librarySchema = z.looseObject({
  formatVersion: z.number().int().positive(),
  createdAt: timestamp,
});
export type Library = z.infer<typeof librarySchema>;

/** The full path of a record; the comments below leave out this beginning. */
export function libraryPath(uid: string, ...segments: string[]): string {
  return ["libraries", uid, ...segments].join("/");
}

/** The PIN that turns on editing, as a salted PBKDF2 hash. It keeps screens tidy, not data secret. */
export const editingPinSchema = z.looseObject({
  /** In hexadecimal, as is the hash. */
  salt: z.string().regex(/^[0-9a-f]{32}$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  rounds: z.number().int().min(1).max(10_000_000),
});
export type EditingPin = z.infer<typeof editingPinSchema>;

/** The languages of the first users, until a person changes the list. */
export const DEFAULT_LANGUAGES: readonly string[] = ["en", "he"];

/** settings/shared: choices that apply on every device. */
export const sharedSettingsSchema = z.looseObject({
  /** Share of the running time after which a video counts as watched. */
  watchedThreshold: z.number().min(0.05).max(1).default(0.85),
  /** Minutes without use after which the app leaves the profile and asks who is watching; 0 for never. */
  idleMinutes: z.number().int().min(0).default(120),
  /** Country whose age ratings are shown, as ISO 3166-1 alpha-2. */
  ratingCountry: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .default("US"),
  /** Ratings that were fetched before this moment may be those of another country. */
  ratingCountryChangedAt: timestamp.default(0),
  /**
   * The languages that the person knows, as BCP 47 tags. A title in one of them is shown under its
   * original name; see shownName.
   */
  knownLanguages: z.array(z.string()).default([...DEFAULT_LANGUAGES]),
  /** The person's own TMDB key. Only their library holds it, never a build. */
  tmdbKey: z.string().nullable().default(null),
  /** Whether Claude may see the titles and years that TMDB finds, to choose the right one. */
  tmdbForClaude: z.boolean().default(true),
  /** The person's own YouTube key. Without it, nothing is looked up there. */
  youtubeKey: z.string().nullable().default(null),
  /** The person's own TheTVDB key. Without it, nothing is looked up there. */
  tvdbKey: z.string().nullable().default(null),
  /** The person's own OMDb key. Without it, nothing is looked up there. */
  omdbKey: z.string().nullable().default(null),
  /** When the videos identified before 0.8.9 were searched for web series. Null when never. */
  webSeriesCheckedAt: timestamp.nullable().default(null),
  /**
   * When the songs that were looked up before 0.8.13 were searched for covers. Null when never, and
   * again after covers could not be reached, so that those songs get another look.
   */
  coversCheckedAt: timestamp.nullable().default(null),
  /** When the movies identified before 0.8.16 were searched for concerts. Null when never. */
  concertsCheckedAt: timestamp.nullable().default(null),
  /** When the series identified before 0.9.23 got their English names. Null when never. */
  namesCheckedAt: timestamp.nullable().default(null),
  /** When videos that a person confirmed before 0.9.55 got all of their episodes. Null when never. */
  allPairsCheckedAt: timestamp.nullable().default(null),
  /** The same before 1.0.18, for names with a number for each episode. Null when never. */
  numberedPairsCheckedAt: timestamp.nullable().default(null),
  /** Null until a person has chosen one, which is the first thing that editing asks for. */
  editingPin: editingPinSchema.nullable().default(null),
});
export type SharedSettings = z.infer<typeof sharedSettingsSchema>;

/** A folder in the library. The path "" is the whole library folder. */
export const ignoredFolderSchema = z.object({ rootId: id, path: z.string().max(4096) });
export type IgnoredFolder = z.infer<typeof ignoredFolderSchema>;

/**
 * settings/ignored: videos that the person does not want to see, such as raw
 * footage. They stay in the library, for every profile. See ignored.ts.
 */
export const ignoredMarksSchema = z.looseObject({
  /** By file ID. False shows a video although its folder is ignored. */
  files: z.record(z.string(), z.boolean()).default({}),
  /** Videos that are added to these later are ignored too. */
  folders: z.array(ignoredFolderSchema).default([]),
  /**
   * Not ignored: copies of one video that the person wants to keep, with the ID of their title.
   * See duplicates.ts.
   */
  kept: z.record(z.string(), z.string()).default({}),
  /** By title ID. Its page no longer mentions that some of its videos are ignored. */
  dismissed: z.record(z.string(), z.boolean()).default({}),
});
export type IgnoredMarks = z.infer<typeof ignoredMarksSchema>;

/**
 * roots/{rootId}: one library folder. Its location is different on every PC,
 * so locations are kept on each PC (see localSettingsSchema), never here.
 */
export const rootSchema = z.looseObject({
  name: z.string().min(1),
  createdAt: timestamp,
  updatedAt: timestamp,
  /** Set when a scan last completed, from any PC. */
  lastScanAt: timestamp.nullable().default(null),
  /** While its files are taken out of the library. No PC scans it then. */
  removing: z.boolean().default(false),
});
export type LibraryRoot = z.infer<typeof rootSchema>;

/** Why a person should look at a file. The index stores the position, so only append. */
export const REVIEW_REASONS = [
  "unsure",
  "not-found",
  "several",
  "year",
  "length",
  "episodes",
  "second-guess",
  "no-number",
  "disagreed",
  "grouped",
  "other-number",
  "other-name",
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

/** One audio track inside a video. */
export const audioTrackSchema = z.looseObject({
  /** The shortest BCP 47 tag, such as "en"; "und" when the file does not say. */
  language: z.string().default("und"),
  /** A short name, such as "E-AC-3". */
  codec: z.string().nullable().default(null),
  /** With the bass channel, so 6 means 5.1. */
  channels: count.nullable().default(null),
  title: z.string().nullable().default(null),
  /** Dolby Atmos. False also when nobody has looked. */
  atmos: z.boolean().default(false),
});
export type AudioTrack = z.infer<typeof audioTrackSchema>;

/** Subtitles inside a video, or in a separate file beside it. */
export const subtitleTrackSchema = z.looseObject({
  language: z.string().default("und"),
  /** A short name, such as "SRT" or "PGS". */
  format: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  /** Only translates what is said in a foreign language. */
  forced: z.boolean().default(false),
  hearingImpaired: z.boolean().default(false),
  /** For a separate file, its path from the folder that the video is in. */
  file: z.string().nullable().default(null),
});
export type SubtitleTrack = z.infer<typeof subtitleTrackSchema>;

/** More colors and brighter lights than in other videos. The index stores the position, so only append. */
export const HDR_KINDS = ["hdr", "dolby-vision"] as const;
export type Hdr = (typeof HDR_KINDS)[number];

/** files/{fileId}: one video file on disk. */
export const fileSchema = z.looseObject({
  rootId: id,
  /** Exact path inside the root, with forward slashes. See paths.ts. */
  path: z.string().min(1).max(4096),
  size: count,
  modifiedAt: timestamp,
  /** See fingerprintInput in ids.ts. */
  fingerprint: z.string().min(1),
  durationSeconds: z.number().positive().nullable().default(null),
  width: count.nullable().default(null),
  height: count.nullable().default(null),
  /** Null for other videos, and also when nobody has looked. */
  hdr: z.enum(HDR_KINDS).nullable().default(null).catch(null),
  /**
   * Null when nothing is known: not read yet, or a format that cannot be read.
   * An empty list means that there are none.
   */
  audio: z.array(audioTrackSchema).nullable().default(null),
  subtitles: z.array(subtitleTrackSchema).nullable().default(null),
  /** `missing` keeps the history of a file that a scan no longer finds. */
  status: z.enum(["present", "missing"]).default("present"),
  addedAt: timestamp,
  updatedAt: timestamp,

  /** Null until the file has been identified. */
  titleId: id.nullable().default(null),
  type: videoTypeSchema.nullable().default(null),
  role: fileRoleSchema.default("main"),
  /** "4K", "Director's cut": tells several copies of one title apart. */
  edition: z.string().nullable().default(null),
  /**
   * For an episode, its place in the series. For an extra, what it belongs to:
   * neither means the whole title, a season alone means that season.
   */
  season: count.nullable().default(null),
  episode: count.nullable().default(null),
  /** Last episode in a file that holds several, such as S01E01-E02. */
  episodeEnd: count.nullable().default(null),
  /** What the extra or home video itself is called. */
  label: z.string().nullable().default(null),

  identifiedBy: sourceSchema.nullable().default(null),
  /** 0 to 1. Only meaningful when identifiedBy is not `user`. */
  confidence: z.number().min(0).max(1).nullable().default(null),
  needsReview: z.boolean().default(false),
  /** Unknown reasons come from a newer app, and are shown without a text. */
  reviewReason: z.enum(REVIEW_REASONS).nullable().default(null).catch(null),
  /** True when a thumbnails/{fileId} record exists. */
  hasThumbnail: z.boolean().default(false),
});
export type VideoFile = z.infer<typeof fileSchema>;

export const episodeInfoSchema = z.looseObject({
  season: count,
  episode: count,
  name: z.string().nullable().default(null),
  airDate: day.nullable().default(null),
  overview: z.string().nullable().default(null),
  runtimeMinutes: count.nullable().default(null),
});
export type EpisodeInfo = z.infer<typeof episodeInfoSchema>;

/** The people who made a title, by name and the most important first. */
export const peopleSchema = z.looseObject({
  /** Empty for a series, because they differ between its episodes. */
  directors: z.array(z.string()).default([]),
  /** For a series, those who created it. */
  writers: z.array(z.string()).default([]),
  actors: z.array(z.string()).default([]),
});
export type People = z.infer<typeof peopleSchema>;

/** "1985", "1985-04" or "1985-04-05": as exact as it is known. */
const partialDay = z.string().regex(/^\d{4}(-\d{2}){0,2}$/);
/** A short text from Wikipedia. Its license asks for a link, so `page` is shown with it. */
const aboutSchema = z.looseObject({
  name: z.string().min(1),
  text: z.string().nullable().default(null),
  page: z.string().nullable().default(null),
});

/** A picture in the Cover Art Archive, by the number of the album or single in MusicBrainz. */
export const coverSchema = z.looseObject({
  of: z.enum(["album", "single"]),
  releaseGroup: z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
});
export type Cover = z.infer<typeof coverSchema>;

/** What Wikipedia and Wikidata know about the song of a music video. Its own text is `overview`. */
export const songSchema = z.looseObject({
  released: partialDay.nullable().default(null),
  /** The article that `overview` is from. */
  page: z.string().nullable().default(null),
  album: aboutSchema
    .extend({ released: partialDay.nullable().default(null) })
    .nullable()
    .default(null),
  artist: aboutSchema.nullable().default(null),
  /** Null when there is none, or when nobody has looked yet. */
  cover: coverSchema.nullable().default(null).catch(null),
  /** The article is about a song that others released, so it says nothing about this version. */
  isCover: z.boolean().default(false),
  lookedAt: timestamp,
});
export type Song = z.infer<typeof songSchema>;

/**
 * titles/{titleId}: a movie, a series or anything else with its own page. A
 * title without files is either on a wishlist or known only from an extra.
 */
export const titleSchema = z.looseObject({
  kind: titleKindSchema,
  /**
   * For a series: made for the internet, so it is in Web series and not in TV series. It is not a
   * kind of its own, because older apps could not read that.
   */
  isWeb: z.boolean().default(false),
  /**
   * For a movie: a recorded concert, so it is in Music videos and not in Movies. A mark for the same
   * reason.
   */
  isConcert: z.boolean().default(false),
  /**
   * For a movie: a recorded musical on a stage, so it is in Staged musicals and not in Movies. A mark
   * for the same reason. No movie is this and a concert.
   */
  isMusical: z.boolean().default(false),
  /** The name to show. */
  name: z.string().min(1),
  originalName: z.string().nullable().default(null),
  englishName: z.string().nullable().default(null),
  /** What TVmaze lists a series as, when `name` is something else; see englishFirst. */
  listedName: z.string().nullable().default(null),
  /** Original language, as a BCP 47 tag such as "he" or "en". */
  language: z.string().nullable().default(null),
  year: z.number().int().min(1870).max(2200).nullable().default(null),
  /** The comedian or band; groups stand-up, music videos and concerts. */
  performer: z.string().nullable().default(null),
  genres: z.array(z.string()).default([]),
  overview: z.string().nullable().default(null),
  /** Minimum age, so that ratings from different countries compare. */
  minimumAge: z.number().int().min(0).max(21).nullable().default(null),
  /** The rating as printed, such as "PG-13". */
  ratingLabel: z.string().nullable().default(null),
  tmdb: z
    .looseObject({
      type: z.enum(["movie", "tv"]),
      id: z.number().int().positive(),
      posterPath: z.string().nullable().default(null),
      /** TMDB data must be refreshed within six months. */
      fetchedAt: timestamp,
      /** When to fetch it again. */
      refreshAt: timestamp.default(0),
    })
    .nullable()
    .default(null),
  /** The show in TVmaze. Null when it was never looked up there, and always null for a movie. */
  tvmaze: z
    .looseObject({
      /** Null when TVmaze does not have it, or numbers its episodes differently from the files. */
      id: z.number().int().positive().nullable().default(null),
      posterPath: z.string().nullable().default(null),
      /** When to fetch it again. Null when `tmdb` says so. */
      refreshAt: timestamp.nullable().default(null),
    })
    .nullable()
    .default(null),
  /** The movies it belongs with, such as "Rocky". Null when nobody has looked yet. */
  filmSeries: z
    .looseObject({
      /** Null when it is in none. */
      name: z.string().min(1).nullable().default(null),
      /** Null when Claude named it, because TMDB has none for this movie. */
      tmdbId: z.number().int().positive().nullable().default(null),
      posterPath: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
  /** A wide picture without words, to fill the window with. Null when nobody has looked yet. */
  art: z
    .looseObject({
      /** Null when there is none. See artAddress. */
      path: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
  /**
   * The picture that stands in for a poster, when no source has one. It is the still image of a file.
   * Null when nobody has looked for a good one yet. A person's choice is in `userFields`.
   */
  picture: z
    .looseObject({
      /** `review` while a person can still choose, and `none` when nothing is to be shown. */
      state: z.enum(["review", "settled", "none"]).catch("settled"),
      /** When it last changed, so that devices do not go on showing the one they have kept. */
      changedAt: timestamp,
    })
    .nullable()
    .default(null),
  /** Null when nobody has looked yet. */
  people: peopleSchema.nullable().default(null),
  /** For a music video. Null when nobody has looked yet. */
  song: songSchema.nullable().default(null),
  /** For a web series: its playlist or channel. Null when nobody has looked yet. */
  youtube: z
    .looseObject({
      /** Null when there is none. The videos are in youtube/{titleId}. */
      listId: z.string().min(1).nullable().default(null),
      /** How many of its videos had no number when none was found. With more, it is worth another look. */
      videos: count.default(0),
    })
    .nullable()
    .default(null),
  /**
   * For a series: where its episodes in TheTVDB are, when the list of the other sources lacks some of
   * its videos. Null when nobody has looked yet.
   */
  tvdb: z
    .looseObject({
      /** Null when TheTVDB has no better list. Otherwise episodes/{titleId} is from there. */
      id: z.number().int().positive().nullable().default(null),
      /** How many videos were not in any list then. With more, it is worth another look. */
      videos: count.default(0),
      /** When to fetch it again. Null when `tmdb` or `tvmaze` says so. */
      refreshAt: timestamp.nullable().default(null),
    })
    .nullable()
    .default(null),
  /** All its regular episodes in short; see episodeOutline. Null when nobody has looked yet. */
  outline: z.array(z.string()).nullable().default(null),
  /** The names of its episodes in short; see packEpisodeNames. Null when nobody has looked yet. */
  episodeNames: z.array(z.string()).nullable().default(null),
  /** For a series: no more episodes will come. */
  isEnded: z.boolean().default(false),
  /** Fields the user typed; identification and the sources must leave them alone. */
  userFields: z.array(z.string()).default([]),
  /** `tmdb` means looked up, also in TVmaze. */
  source: sourceSchema,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Title = z.infer<typeof titleSchema>;

/**
 * episodes/{titleId}: every known episode of one series in a single record,
 * including ones that are not in the library, so gaps are visible. Kept out of
 * titles/ because only the series page needs it.
 */
export const episodeListSchema = z.looseObject({
  episodes: z.array(episodeInfoSchema),
  updatedAt: timestamp,
});
export type EpisodeList = z.infer<typeof episodeListSchema>;

/** One video as YouTube lists it. */
export const youtubeVideoSchema = z.looseObject({ id, name: z.string().min(1), date: day });
export type YoutubeVideo = z.infer<typeof youtubeVideoSchema>;

/**
 * discs/{0-7}: the DVDs and Blu-rays that the person owns, from DVD Profiler, all in a few records.
 * Unlike the index, nothing else holds them. See disc-collection.ts.
 */
export const discShardSchema = z.looseObject({
  /** By the ID in DVD Profiler; see packDisc. */
  discs: z.record(z.string(), z.string()).default({}),
  /** What a person said is on a disc, also by its ID; see packAnswer. An update leaves it alone. */
  answers: z.record(z.string(), z.string()).default({}),
  /** What was bought on YouTube, by purchaseIdOf and packed like a disc. `answers` has those too. */
  purchases: z.record(z.string(), z.string()).default({}),
  // Plus `updatedAt`, a Firestore server timestamp, which only queries use.
});
export type DiscShard = z.infer<typeof discShardSchema>;

/**
 * youtube/{titleId}: everything that YouTube knows about a web series. YouTube's rules allow 30 days
 * before it is fetched again or deleted, so nothing from it is copied to any other record but the
 * number of the list. See youtube.ts.
 */
export const youtubeListSchema = z.looseObject({
  /** Of a playlist, or of a channel when it begins with "UC". */
  id,
  name: z.string().min(1),
  channel: z.string().min(1),
  videos: z.array(youtubeVideoSchema),
  fetchedAt: timestamp,
  refreshAt: timestamp,
});
export type YoutubeList = z.infer<typeof youtubeListSchema>;

/** Largest accepted thumbnail; typical ones are about 15 KB. */
export const MAX_THUMBNAIL_BYTES = 60_000;

/**
 * thumbnails/{fileId}: a still for a video without a poster. Loaded only when
 * shown. `image` is Firestore Bytes, so it is typed by the app, not by zod.
 */
export const thumbnailMetaSchema = z.looseObject({
  mime: z.enum(["image/webp", "image/jpeg"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  createdAt: timestamp,
});
export type ThumbnailMeta = z.infer<typeof thumbnailMetaSchema>;

/** One picture to choose from. `image` is Firestore Bytes. */
export const pictureOptionSchema = z.looseObject({
  from: z.enum(["web", "title", "video"]).catch("video"),
  /** The page that it is from. */
  page: z.string().nullable().default(null),
  /** Its place in the video. */
  seconds: z.number().nonnegative().nullable().default(null),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type PictureOption = z.infer<typeof pictureOptionSchema>;

/**
 * pictures/{titleId}: what was found for a title without a poster, until a person has chosen. Loaded
 * only on the Review page.
 */
export const pictureOptionsSchema = z.looseObject({
  options: z.array(pictureOptionSchema).default([]),
  /** The position of the one that is shown now. */
  chosen: count.nullable().default(null),
  createdAt: timestamp,
});

/** Names a title, or a single file that has no title yet. */
export const targetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("title"), id }),
  z.object({ type: z.literal("file"), id }),
  z.object({ type: z.literal("folder"), rootId: id, path: z.string() }),
]);
export type Target = z.infer<typeof targetSchema>;

/** Which titles a profile may see. Hide wins over show, show over the rest. */
export const profileLimitsSchema = z.looseObject({
  filter: z
    .looseObject({
      types: z.array(videoTypeSchema).default([]),
      genres: z.array(z.string()).default([]),
      languages: z.array(z.string()).default([]),
      folders: z.array(z.object({ rootId: id, path: z.string() })).default([]),
    })
    .nullable()
    .default(null),
  maximumAge: z.number().int().min(0).max(21).nullable().default(null),
  /** Also hides everything without a rating. */
  kidFriendly: z.boolean().default(false),
  alwaysShow: z.array(targetSchema).default([]),
  alwaysHide: z.array(targetSchema).default([]),
});
export type ProfileLimits = z.infer<typeof profileLimitsSchema>;

/** profiles/{profileId} */
export const profileSchema = z.looseObject({
  name: z.string().min(1).max(60),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/)
    .default("#5b8def"),
  /** Since 1.0.4: the animal shown instead of the first letter of the name. See animals.ts. */
  animal: z.string().nullable().default(null),
  limits: profileLimitsSchema.nullable().default(null),
  /** Since 0.9.62: the categories that are not shown. See categories.ts. */
  hiddenCategories: z.array(z.string()).default([]),
  /** Since 1.0.26: the ID of the page that opens first, or "last". See first-page.tsx. */
  firstPage: z.string().default("home"),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Profile = z.infer<typeof profileSchema>;

/** Where somebody stopped watching a video. */
export const stopSchema = z.looseObject({
  /** Another copy can be longer or shorter, so the place is only right in this one. */
  fileId: id,
  seconds: z.number().nonnegative(),
  durationSeconds: z.number().positive().nullable().default(null),
  at: timestamp,
});
export type Stop = z.infer<typeof stopSchema>;

/**
 * profiles/{profileId}/items/{targetKey}: everything one profile has marked on
 * one title or unidentified file. See targetKey in ids.ts.
 */
export const profileItemSchema = z.looseObject({
  /** When it was starred, or null. */
  favoriteAt: timestamp.nullable().default(null),
  wishlistAt: timestamp.nullable().default(null),
  /** When a series was marked as not followed, or null. Home then does not announce its episodes. */
  notFollowingAt: timestamp.nullable().default(null),
  /** 10 for a thumbs up and 1 for a thumbs down; see thumbOf. */
  rating: z.number().int().min(1).max(10).nullable().default(null),
  /**
   * What has been watched, and when. Keys come from watchKey: "main" for a
   * single video, "s1e2" for an episode, "f:<fileId>" for an extra. A map lets
   * two devices mark different episodes without overwriting each other.
   */
  watched: z.record(z.string(), timestamp).default({}),
  /**
   * Where the player was closed before the end, with the same keys. It no longer counts once that
   * part was watched later; see stopOf.
   */
  stopped: z.record(z.string(), stopSchema).default({}),
  /**
   * When an episode was watched for the first time, once it was watched again. `watched` then has the
   * last time. Without it, watching an old episode again would move a person's place in the series.
   */
  firstWatched: z.record(z.string(), timestamp).default({}),
  /** When single episodes were starred. */
  favoriteEpisodes: z.record(z.string(), timestamp).default({}),
  /** Episodes that came late and that the person does not want to be told about. */
  passedEpisodes: z.record(z.string(), timestamp).default({}),
  updatedAt: timestamp,
  // Plus `syncedAt`, a Firestore server timestamp, which only queries use.
});
export type ProfileItem = z.infer<typeof profileItemSchema>;

/** What an item says about single episodes, beside `watched` and `stopped`, with the same keys. */
export const EPISODE_MARKS = ["firstWatched", "favoriteEpisodes", "passedEpisodes"] as const;
export type EpisodeMark = (typeof EPISODE_MARKS)[number];

/** profiles/{profileId}/history/{autoId}: one viewing. */
export const historyEntrySchema = z.looseObject({
  fileId: id.nullable(),
  titleId: id.nullable(),
  watchKey: z.string().min(1),
  startedAt: timestamp,
  /** How long the player stayed open; null when marked by hand. */
  watchedSeconds: z.number().nonnegative().nullable().default(null),
  /** Whether this viewing reached the watched threshold. */
  completed: z.boolean(),
  deviceId: id.nullable().default(null),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

/** devices/{deviceId}: one installed app or browser. */
export const deviceSchema = z.looseObject({
  name: z.string().min(1).max(120),
  platform: z.enum(["windows", "web"]),
  appVersion: z.string().min(1),
  firstSeenAt: timestamp,
  lastSeenAt: timestamp,
});
export type Device = z.infer<typeof deviceSchema>;

/**
 * usage/{day}_{deviceId}, outside any library: what one device used on one
 * Pacific day. All accounts share the project's free limits, so each may read
 * these counts to add them up. The rules allow no other fields, which keeps
 * anything about a library out.
 */
export const usageSchema = z.object({
  day,
  uid: id,
  deviceId: id,
  reads: count,
  writes: count,
  deletes: count,
  /** Database records received. */
  downloadedBytes: count,
  /** Files of the website itself that were received. */
  siteBytes: count.default(0),
  updatedAt: timestamp,
});
export type Usage = z.infer<typeof usageSchema>;

/** Claude Code's names for the newest model of each kind. */
export const CLAUDE_MODELS = ["haiku", "sonnet", "opus"] as const;

/**
 * Kept on each PC and never uploaded: folder locations and the media player
 * differ from one PC to the next.
 */
export const localSettingsSchema = z.looseObject({
  deviceId: id,
  rootLocations: z.record(id, z.string()).default({}),
  /** Library folders that the person does not want on this PC, so it does not look for them. */
  unwantedRoots: z.array(id).default([]),
  /** Hours between automatic scans while the app is open; 0 for none. */
  refreshHours: z.number().min(0).default(6),
  /** Whether the window covers the screen when the app starts. */
  startsFullScreen: z.boolean().default(true),
  /** Minutes without use of the PC before the screen saver starts; 0 for never. */
  screenSaverMinutes: z.number().min(0).default(60),
  player: z
    .looseObject({
      preset: z
        .enum(["mpc", "vlc", "potplayer", "mpv", "smplayer", "kmplayer", "gom", "wmp", "custom"])
        .default("mpc"),
      /** Empty means "find the preset where it is normally installed". */
      path: z.string().default(""),
      arguments: z.array(z.string()).default([]),
      /** The options of the player were put in `arguments` once, so they are not added again. */
      optionsAdded: z.boolean().optional(),
    })
    .default({ preset: "mpc", path: "", arguments: [] }),
  /** Whether what was bought on YouTube fills the screen there; see full_screen_video.rs. */
  youtubeFullScreen: z.boolean().default(true),
  identification: z
    .looseObject({
      /** Set by the first start by hand, because it uses the person's Claude plan. */
      on: z.boolean().default(false),
      model: z.enum(CLAUDE_MODELS).default("sonnet"),
    })
    .default({ on: false, model: "sonnet" }),
  dvdProfiler: z
    .looseObject({
      /** The folder of the chosen collection. Null when there is only one, or none was chosen. */
      folder: z.string().nullable().default(null),
      /** When its discs were last added from this PC, and how old the collection was then. */
      updatedAt: timestamp.nullable().default(null),
      collectionChangedAt: timestamp.nullable().default(null),
      /** Whether the app updates by itself, and when it last tried. */
      automatic: z.boolean().default(true),
      triedAt: timestamp.nullable().default(null),
    })
    .default({
      folder: null,
      updatedAt: null,
      collectionChangedAt: null,
      automatic: true,
      triedAt: null,
    }),
});
export type LocalSettings = z.infer<typeof localSettingsSchema>;

/** Contents of the marker file that identifies a library folder. */
export const MARKER_FILE_NAME = ".video-library-manager.json";
export const markerFileSchema = z.looseObject({
  app: z.literal("video-library-manager"),
  rootId: id,
});

/** Every collection inside a library. The security rules refuse any other. */
export const COLLECTIONS = [
  "settings",
  "roots",
  "files",
  "titles",
  "episodes",
  "youtube",
  "index",
  "discs",
  "thumbnails",
  "pictures",
  "profiles",
  "devices",
] as const;
