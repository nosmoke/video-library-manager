/**
 * A backup file, and what restoring one changes. docs/DATA_FORMAT.md says what is left out and why.
 *
 * Restoring brings back what the file holds and leaves alone what was added since, so doing it again
 * after an interruption only does the rest.
 */
import { z } from "zod";
import { fileEntry, type FileEntry, type TitleEntry } from "./compact-index.ts";
import {
  FORMAT_VERSION,
  discShardSchema,
  episodeListSchema,
  fileSchema,
  historyEntrySchema,
  ignoredMarksSchema,
  profileItemSchema,
  profileSchema,
  rootSchema,
  sharedSettingsSchema,
  titleSchema,
  type EpisodeList,
  type HistoryEntry,
  type IgnoredMarks,
  type LibraryRoot,
  type Profile,
  type ProfileItem,
  type SharedSettings,
  type Title,
  type VideoFile,
} from "./format.ts";
import { targetKey } from "./ids.ts";

const APP = "video-library-manager-backup";
/** Of the file itself. Raise it when an older app would misread the file. */
const BACKUP_VERSION = 1;

/**
 * The settings that a backup holds. A list of what may be in it, and not of what may not, so that a
 * new key or password is never in it by mistake.
 */
export const BACKUP_SETTINGS = [
  "watchedThreshold",
  "idleMinutes",
  "ratingCountry",
  "ratingCountryChangedAt",
  "knownLanguages",
  "tmdbForClaude",
  "webSeriesCheckedAt",
  "coversCheckedAt",
  "concertsCheckedAt",
  "namesCheckedAt",
  "allPairsCheckedAt",
  "numberedPairsCheckedAt",
] as const satisfies (keyof SharedSettings)[];
type BackupSettings = Pick<SharedSettings, (typeof BACKUP_SETTINGS)[number]>;

export interface BackupProfile {
  profile: Profile;
  /** By targetKey. */
  items: Map<string, ProfileItem>;
  history: Map<string, HistoryEntry>;
}

export interface Backup {
  createdAt: number;
  appVersion: string;
  settings: BackupSettings;
  ignored: IgnoredMarks;
  roots: Map<string, LibraryRoot>;
  files: Map<string, VideoFile>;
  titles: Map<string, Title>;
  episodes: Map<string, EpisodeList>;
  /** By the ID in DVD Profiler, packed as in the database. */
  discs: Map<string, string>;
  answers: Map<string, string>;
  /** From YouTube, by purchaseIdOf. */
  purchases: Map<string, string>;
  profiles: Map<string, BackupProfile>;
  /** Records that could not be read, and are therefore left out. */
  damaged: number;
}

const settingsOf = (settings: SharedSettings): BackupSettings =>
  Object.fromEntries(BACKUP_SETTINGS.map((key) => [key, settings[key]])) as BackupSettings;

/** Collects the records of a library, as the database holds them. */
export class BackupBuilder {
  readonly #file = {
    settings: {} as object,
    ignored: {} as object,
    roots: {} as Record<string, unknown>,
    files: {} as Record<string, unknown>,
    titles: {} as Record<string, unknown>,
    episodes: {} as Record<string, unknown>,
    discs: {} as Record<string, string>,
    answers: {} as Record<string, string>,
    purchases: {} as Record<string, string>,
    profiles: {} as Record<
      string,
      { profile: unknown; items: Record<string, unknown>; history: Record<string, unknown> }
    >,
  };
  damaged = 0;

  #check(schema: z.ZodType, data: unknown): boolean {
    const isGood = schema.safeParse(data).success;
    if (!isGood) this.damaged++;
    return isGood;
  }

  settings(data: unknown): void {
    const parsed = sharedSettingsSchema.safeParse(data ?? {});
    if (parsed.success) this.#file.settings = settingsOf(parsed.data);
    else this.damaged++;
  }
  ignored(data: unknown): void {
    if (this.#check(ignoredMarksSchema, data ?? {})) this.#file.ignored = (data ?? {}) as object;
  }
  record(kind: "roots" | "files" | "titles" | "episodes", id: string, data: unknown): void {
    if (this.#check(RECORDS[kind], data)) this.#file[kind][id] = data;
  }
  discs(data: unknown): void {
    const shard = discShardSchema.safeParse(data).data;
    if (!shard) this.damaged++;
    Object.assign(this.#file.discs, shard?.discs);
    Object.assign(this.#file.answers, shard?.answers);
    Object.assign(this.#file.purchases, shard?.purchases);
  }
  profile(id: string, data: unknown): void {
    if (this.#check(profileSchema, data))
      this.#file.profiles[id] = { profile: data, items: {}, history: {} };
  }
  profileRecord(profileId: string, kind: "items" | "history", id: string, data: unknown): void {
    const profile = this.#file.profiles[profileId];
    const schema = kind === "items" ? profileItemSchema : historyEntrySchema;
    if (profile && this.#check(schema, data)) profile[kind][id] = data;
  }

  /** The text of the file. Values that JSON cannot hold must be left out before. */
  finish(appVersion: string, now = Date.now()): string {
    return JSON.stringify({
      app: APP,
      version: BACKUP_VERSION,
      formatVersion: FORMAT_VERSION,
      createdAt: now,
      appVersion,
      ...this.#file,
    });
  }
}

const RECORDS = {
  roots: rootSchema,
  files: fileSchema,
  titles: titleSchema,
  episodes: episodeListSchema,
};

const records = z.record(z.string(), z.unknown());
const backupSchema = z.looseObject({
  app: z.literal(APP),
  version: z.number().int().positive(),
  formatVersion: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  appVersion: z.string().default(""),
  settings: z.unknown(),
  ignored: z.unknown(),
  roots: records,
  files: records,
  titles: records,
  episodes: records,
  discs: z.record(z.string(), z.string()),
  answers: z.record(z.string(), z.string()),
  /** Backups from before there were any lack it. */
  purchases: z.record(z.string(), z.string()).default({}),
  profiles: z.record(
    z.string(),
    z.object({ profile: z.unknown(), items: records, history: records }),
  ),
});

export type BackupProblem = "not-a-backup" | "newer";
export class BackupError extends Error {
  readonly problem: BackupProblem;
  constructor(problem: BackupProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** Reads the text of a backup file. Fails with a BackupError. */
export function readBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError("not-a-backup");
  }
  const head = z
    .looseObject({ app: z.literal(APP), version: z.number(), formatVersion: z.number() })
    .safeParse(data).data;
  if (!head) throw new BackupError("not-a-backup");
  if (head.version > BACKUP_VERSION || head.formatVersion > FORMAT_VERSION)
    throw new BackupError("newer");
  const file = backupSchema.safeParse(data).data;
  if (!file) throw new BackupError("not-a-backup");

  let damaged = 0;
  const one = <T>(schema: z.ZodType<T>, value: unknown): T | null => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) damaged++;
    return parsed.success ? parsed.data : null;
  };
  const all = <T>(schema: z.ZodType<T>, values: Record<string, unknown>): Map<string, T> =>
    new Map(
      Object.entries(values).flatMap(([id, value]): [string, T][] => {
        const parsed = one(schema, isId(id) ? value : null);
        return parsed === null ? [] : [[id, parsed]];
      }),
    );

  const settings = one(sharedSettingsSchema, file.settings ?? {});
  const titles = all(titleSchema, file.titles);
  const files = all(fileSchema, file.files);
  // The title may have been damaged, or have gone while the backup was made.
  for (const [id, video] of files)
    if (video.titleId !== null && !titles.has(video.titleId))
      files.set(id, { ...video, ...NOT_IDENTIFIED });
  return {
    createdAt: file.createdAt,
    appVersion: file.appVersion,
    settings: settingsOf(settings ?? sharedSettingsSchema.parse({})),
    ignored: one(ignoredMarksSchema, file.ignored ?? {}) ?? ignoredMarksSchema.parse({}),
    roots: all(rootSchema, file.roots),
    files,
    titles,
    episodes: all(episodeListSchema, file.episodes),
    discs: new Map(Object.entries(file.discs)),
    answers: new Map(Object.entries(file.answers)),
    purchases: new Map(Object.entries(file.purchases)),
    profiles: new Map(
      Object.entries(file.profiles).flatMap(([id, { profile, items, history }]) => {
        const parsed = isId(id) ? one(profileSchema, profile) : null;
        if (!parsed) return [];
        return [
          [
            id,
            {
              profile: parsed,
              items: all(profileItemSchema, items),
              history: all(historyEntrySchema, history),
            },
          ] as const,
        ];
      }),
    ),
    damaged,
  };
}

/** A slash would put the record in another place. */
const isId = (id: string): boolean => id !== "" && !id.includes("/") && !/^\.\.?$/.test(id);

/** What identification and corrections write about a file. The rest is what a scan finds on disk. */
const LINK_FIELDS = [
  "titleId",
  "type",
  "role",
  "edition",
  "season",
  "episode",
  "episodeEnd",
  "label",
  "needsReview",
  "reviewReason",
  "identifiedBy",
  "confidence",
] as const satisfies (keyof VideoFile)[];
type Link = Pick<VideoFile, (typeof LINK_FIELDS)[number]>;

const NOT_IDENTIFIED: Link = {
  titleId: null,
  type: null,
  role: "main",
  edition: null,
  season: null,
  episode: null,
  episodeEnd: null,
  label: null,
  needsReview: false,
  reviewReason: null,
  identifiedBy: null,
  confidence: null,
};

const linkOf = (file: VideoFile): Link =>
  Object.fromEntries(LINK_FIELDS.map((field) => [field, file[field]])) as Link;

/** The library as it is now. Titles and files come from the index, so they cost no reads. */
export interface CurrentLibrary {
  titles: ReadonlyMap<string, TitleEntry>;
  files: ReadonlyMap<string, FileEntry>;
  ignored: IgnoredMarks;
  roots: ReadonlySet<string>;
  settings: SharedSettings;
  discs: ReadonlyMap<string, string>;
  answers: ReadonlyMap<string, string>;
  purchases: ReadonlyMap<string, string>;
  profiles: ReadonlyMap<
    string,
    { profile: Profile; items: ReadonlyMap<string, ProfileItem>; history: ReadonlySet<string> }
  >;
  /** The records that `recordsToCompare` asked for. */
  compared: { files: ReadonlyMap<string, VideoFile>; titles: ReadonlyMap<string, Title> };
}

/**
 * What a person set by hand is not all in the index, so these few records are read before planning.
 */
export function recordsToCompare(
  backup: Backup,
  { titles, files }: Pick<CurrentLibrary, "titles" | "files">,
): { files: string[]; titles: string[] } {
  return {
    files: [...backup.files].flatMap(([id, file]) =>
      file.identifiedBy === "user" && files.has(id) ? [id] : [],
    ),
    titles: [...backup.titles].flatMap(([id, { userFields, source }]) =>
      (userFields.length > 0 || source === "user") && titles.has(id) ? [id] : [],
    ),
  };
}

/** The order of the keys does not matter. */
function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = new Set([...Object.keys(one), ...Object.keys(other)]);
  return [...keys].every((key) => isSame(one[key], other[key]));
}

const INDEXED_LINK = LINK_FIELDS.filter(
  (field) => field !== "identifiedBy" && field !== "confidence",
);

function isLinked(file: VideoFile, entry: FileEntry, record: VideoFile | undefined): boolean {
  if (INDEXED_LINK.some((field) => file[field] !== entry[field])) return false;
  return !record || file.identifiedBy !== "user" || record.identifiedBy === "user";
}

/**
 * Whether a title still is what the backup says. New facts from TMDB and the like do not count: they
 * are at least as good as the old ones.
 */
function isTitleKept(title: Title, entry: TitleEntry, record: Title | undefined): boolean {
  const seriesName = title.filmSeries && (title.filmSeries.name ?? "");
  if (
    title.kind !== entry.kind ||
    title.name !== entry.name ||
    title.year !== entry.year ||
    title.isWeb !== entry.isWeb ||
    title.isConcert !== entry.isConcert ||
    title.isMusical !== entry.isMusical ||
    (title.performer !== null && title.performer !== entry.performer) ||
    (title.minimumAge !== null && title.minimumAge !== entry.minimumAge) ||
    (seriesName !== null && seriesName !== entry.filmSeries)
  )
    return false;
  if (!record) return true;
  if (title.source === "user" && record.source !== "user") return false;
  return title.userFields.every(
    (field) => record.userFields.includes(field) && isSame(title[field], record[field]),
  );
}

/** A file that is in the library gets only its link back, and one that is not, everything. */
export type FileRestore = { link: Link; record: VideoFile | null };

/** The index entry after restoring. `current` is null for a file that is not in the library now. */
export const restoredEntry = (
  { link, record }: FileRestore,
  current: FileEntry | null,
): FileEntry | null => (current ? { ...current, ...link } : record && fileEntry(record));

export interface RestorePlan {
  settings: Partial<BackupSettings>;
  ignored: {
    files: Record<string, boolean>;
    folders: IgnoredMarks["folders"] | null;
    kept: IgnoredMarks["kept"];
    dismissed: IgnoredMarks["dismissed"];
  };
  roots: Map<string, LibraryRoot>;
  profiles: Map<string, Partial<Profile>>;
  titles: Map<string, { title: Title; episodes: EpisodeList | null }>;
  files: Map<string, FileRestore>;
  items: { profileId: string; key: string; change: Partial<ProfileItem> }[];
  history: { profileId: string; id: string; entry: HistoryEntry }[];
  discs: Map<string, string>;
  answers: Map<string, string>;
  purchases: Map<string, string>;
  /** Titles from after the backup that lose their last video. */
  removedTitles: string[];
  counts: {
    addedFiles: number;
    changedFiles: number;
    addedTitles: number;
    changedTitles: number;
    /** Videos that the backup does not know as identified, but the library does. */
    identifiedSince: number;
  };
}

/** What a mark in the backup adds to the present one. Nothing that is there now is lost. */
function addedMarks(saved: ProfileItem, now: ProfileItem | undefined): Partial<ProfileItem> | null {
  const change: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(saved)) {
    if (key === "updatedAt" || value === null || value === undefined) continue;
    const present = now?.[key];
    if (isMap(value)) {
      const missing = Object.entries(value).filter(
        ([each]) => !isMap(present) || !Object.hasOwn(present, each),
      );
      if (missing.length > 0) change[key] = Object.fromEntries(missing);
    } else if (present === null || present === undefined) change[key] = value;
  }
  return Object.keys(change).length > 0 ? change : null;
}
const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether an item says anything, also in a field that only a newer app knows. */
const isMarked = (item: ProfileItem): boolean =>
  Object.entries(item).some(([key, value]) => {
    if (key === "updatedAt" || key === "syncedAt") return false;
    return isMap(value) ? Object.keys(value).length > 0 : value !== null && value !== undefined;
  });

function planSettings(
  { settings: saved, titles }: Backup,
  { settings: now, titles: present }: CurrentLibrary,
  at: number,
): Partial<BackupSettings> {
  const change: Partial<BackupSettings> = {};
  if (saved.watchedThreshold !== now.watchedThreshold)
    change.watchedThreshold = saved.watchedThreshold;
  if (saved.idleMinutes !== now.idleMinutes) change.idleMinutes = saved.idleMinutes;
  if (saved.tmdbForClaude !== now.tmdbForClaude) change.tmdbForClaude = saved.tmdbForClaude;
  if (!isSame(saved.knownLanguages, now.knownLanguages))
    change.knownLanguages = saved.knownLanguages;
  if (saved.ratingCountry !== now.ratingCountry) {
    change.ratingCountry = saved.ratingCountry;
    // What was looked up since has the ratings of the other country.
    change.ratingCountryChangedAt = present.size > 0 ? at : saved.ratingCountryChangedAt;
  }
  // Null means that nobody has looked through all titles, which is so if either says it.
  for (const key of [
    "webSeriesCheckedAt",
    "coversCheckedAt",
    "concertsCheckedAt",
    "namesCheckedAt",
    "allPairsCheckedAt",
    "numberedPairsCheckedAt",
  ] as const) {
    if (titles.size === 0) continue;
    const isNew = present.size === 0 && now[key] === null && saved[key] !== null;
    const isUndone = saved[key] === null && now[key] !== null;
    if (isNew || isUndone) change[key] = saved[key];
  }
  return change;
}

/**
 * Works out what restoring changes. With `undo`, videos that were identified only after the backup
 * go back to not identified; otherwise that work is kept.
 */
export function planRestore(
  backup: Backup,
  current: CurrentLibrary,
  { undo }: { undo: boolean },
  now = Date.now(),
): RestorePlan {
  const counts = {
    addedFiles: 0,
    changedFiles: 0,
    addedTitles: 0,
    changedTitles: 0,
    identifiedSince: 0,
  };

  const titles: RestorePlan["titles"] = new Map();
  for (const [id, title] of backup.titles) {
    const entry = current.titles.get(id);
    if (entry && isTitleKept(title, entry, current.compared.titles.get(id))) continue;
    titles.set(id, { title, episodes: backup.episodes.get(id) ?? null });
    if (entry) counts.changedTitles++;
    else counts.addedTitles++;
  }

  const files: RestorePlan["files"] = new Map();
  /** How many files each title has now, and how many it will have. */
  const before = new Map<string, number>();
  const after = new Map<string, number>();
  const count = (map: Map<string, number>, id: string | null) => {
    if (id !== null) map.set(id, (map.get(id) ?? 0) + 1);
  };
  for (const [id, file] of backup.files) {
    const entry = current.files.get(id);
    if (!entry) {
      // Still images are not in the backup. The app makes them again.
      files.set(id, { link: linkOf(file), record: { ...file, hasThumbnail: false } });
      count(after, file.titleId);
      counts.addedFiles++;
      continue;
    }
    if (isLinked(file, entry, current.compared.files.get(id))) continue;
    if (file.titleId === null && entry.titleId !== null) {
      counts.identifiedSince++;
      if (!undo) continue;
    }
    files.set(id, { link: linkOf(file), record: null });
    counts.changedFiles++;
  }
  for (const [id, { titleId }] of current.files) {
    count(before, titleId);
    count(after, files.get(id)?.link.titleId ?? (files.has(id) ? null : titleId));
  }

  const profiles: RestorePlan["profiles"] = new Map();
  const items: RestorePlan["items"] = [];
  const history: RestorePlan["history"] = [];
  for (const [profileId, saved] of backup.profiles) {
    const present = current.profiles.get(profileId);
    if (!present) profiles.set(profileId, saved.profile);
    else {
      const chosen = pickProfile(saved.profile);
      if (!isSame(chosen, pickProfile(present.profile))) profiles.set(profileId, chosen);
    }
    for (const [key, item] of saved.items) {
      const change = addedMarks(item, present?.items.get(key));
      if (change) items.push({ profileId, key, change });
    }
    for (const [id, entry] of saved.history)
      if (!present?.history.has(id)) history.push({ profileId, id, entry });
  }

  // A title that somebody marked, limited, bought or has on a disc stays, also without a video.
  const needed = new Set<string>();
  for (const { profile, items: marks } of current.profiles.values()) {
    for (const [key, item] of marks) if (isMarked(item)) needed.add(key);
    for (const target of [
      ...(profile.limits?.alwaysShow ?? []),
      ...(profile.limits?.alwaysHide ?? []),
    ])
      if (target.type !== "folder") needed.add(targetKey(target));
  }
  const onDiscs = [current.discs, current.purchases, current.answers, backup.answers]
    .flatMap((each) => [...each.values()])
    .join("\n");
  const removedTitles = [...current.titles.keys()].filter(
    (id) =>
      !backup.titles.has(id) &&
      before.has(id) &&
      !after.has(id) &&
      !needed.has(targetKey({ type: "title", id })) &&
      !onDiscs.includes(id),
  );

  const ignoredFiles = Object.entries(backup.ignored.files).filter(
    ([id, mark]) => current.ignored.files[id] !== mark,
  );
  const kept = Object.entries(backup.ignored.kept).filter(
    ([id, titleId]) => current.ignored.kept[id] !== titleId,
  );
  const dismissed = Object.entries(backup.ignored.dismissed).filter(
    ([id, mark]) => current.ignored.dismissed[id] !== mark,
  );
  const newFolders = backup.ignored.folders.filter(
    (folder) => !current.ignored.folders.some((each) => isSame(each, folder)),
  );
  return {
    settings: planSettings(backup, current, now),
    ignored: {
      files: Object.fromEntries(ignoredFiles),
      folders: newFolders.length > 0 ? [...current.ignored.folders, ...newFolders] : null,
      kept: Object.fromEntries(kept),
      dismissed: Object.fromEntries(dismissed),
    },
    roots: new Map(
      [...backup.roots]
        .filter(([id]) => !current.roots.has(id))
        .map(([id, root]) => [id, { ...root, removing: false }]),
    ),
    profiles,
    titles,
    files,
    items,
    history,
    discs: new Map([...backup.discs].filter(([id]) => !current.discs.has(id))),
    answers: new Map([...backup.answers].filter(([id, text]) => current.answers.get(id) !== text)),
    purchases: new Map([...backup.purchases].filter(([id]) => !current.purchases.has(id))),
    removedTitles,
    counts,
  };
}

const pickProfile = ({ name, color, animal, limits, hiddenCategories, firstPage }: Profile) => ({
  name,
  color,
  animal,
  limits,
  hiddenCategories,
  firstPage,
});
