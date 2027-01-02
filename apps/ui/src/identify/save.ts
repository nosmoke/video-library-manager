/** Everything that identification and corrections write to the database. */
import {
  copyKey,
  englishFirst,
  episodeListSchema,
  episodeOutline,
  packEpisodeNames,
  fileSchema,
  isRatedByHand,
  libraryPath,
  fileEntry,
  isExtra,
  marksAfterMove,
  episodeMarksAfterMove,
  EPISODE_MARKS,
  marksOf,
  notInList,
  packFile,
  packFilms,
  packAlbumCheck,
  indexShardSchema,
  packOmdb,
  packTrailers,
  unpackTrailers,
  withoutBroken,
  type TrailerFacts,
  omdbFacts,
  type AlbumCheck,
  type OmdbFacts,
  type OmdbFound,
  packTitle,
  parseEpisode,
  isWider,
  reviewByName,
  SETTLED_BY_NAME,
  profileItemSchema,
  profileSchema,
  refreshTitle,
  shardOf,
  switchList,
  targetKey,
  TITLE_CONFIDENCE,
  titleSchema,
  unpackTitle,
  watchedAt,
  withoutDetails,
  withSong,
  youtubeListSchema,
  youtubeRecord,
  type Cover,
  type EpisodeInfo,
  type EpisodeNumber,
  type FileEntry,
  type FileLink,
  type NamedPlace,
  type FilmList,
  type NewPicture,
  type ProfileItem,
  type Stop,
  type Rating,
  type Resolution,
  type Song,
  type SongDetails,
  type Title,
  type TitleRefs,
  type TitleDetails,
  type Tracks,
  type VideoFile,
  type YoutubeContent,
} from "@vlm/core";
import { expectOwnChange } from "../library-index.ts";
import {
  Bytes,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type FieldValue,
  type Firestore,
  type Transaction,
} from "../metered.ts";

export interface Store {
  db: Firestore;
  uid: string;
  /** Nobody waits to see what is saved; see expectOwnChange. */
  isBackground?: boolean;
}

const at = ({ db, uid }: Store, name: string, id: string) => doc(db, libraryPath(uid, name, id));

/** Collects the index entries of one transaction, to write each index record once. */
class IndexChanges {
  readonly #shards = new Map<
    string,
    Record<
      "titles" | "files" | "films" | "omdb" | "albums" | "trailers",
      Record<string, string | FieldValue>
    >
  >();

  #in(id: string) {
    const shard = this.#shards.get(shardOf(id)) ?? {
      titles: {},
      files: {},
      films: {},
      omdb: {},
      albums: {},
      trailers: {},
    };
    this.#shards.set(shardOf(id), shard);
    return shard;
  }
  title(id: string, title: Title | null): void {
    this.#in(id).titles[id] = title ? packTitle(title) : deleteField();
  }
  file(id: string, file: VideoFile): void {
    this.#in(id).files[id] = packFile(file);
  }
  films(id: number, list: FilmList | null): void {
    this.#in(String(id)).films[id] = list ? packFilms(list) : deleteField();
  }
  omdb(titleId: string, facts: OmdbFacts | null): void {
    this.#in(titleId).omdb[titleId] = facts ? packOmdb(facts) : deleteField();
  }
  album(key: string, check: AlbumCheck | null): void {
    this.#in(key).albums[key] = check ? packAlbumCheck(check) : deleteField();
  }
  trailers(titleId: string, facts: TrailerFacts | null): void {
    this.#in(titleId).trailers[titleId] = facts ? packTrailers(facts) : deleteField();
  }
  write(transaction: Transaction, store: Store): void {
    if (!store.isBackground && this.#shards.size > 0) expectOwnChange();
    for (const [shard, { titles, files, films, omdb, albums, trailers }] of this.#shards)
      transaction.set(
        at(store, "index", shard),
        {
          ...(Object.keys(titles).length > 0 ? { titles } : {}),
          ...(Object.keys(files).length > 0 ? { files } : {}),
          ...(Object.keys(films).length > 0 ? { films } : {}),
          ...(Object.keys(omdb).length > 0 ? { omdb } : {}),
          ...(Object.keys(albums).length > 0 ? { albums } : {}),
          ...(Object.keys(trailers).length > 0 ? { trailers } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
  }
}

async function readFiles(transaction: Transaction, store: Store, ids: string[]) {
  const snapshots = await Promise.all(ids.map((id) => transaction.get(at(store, "files", id))));
  return new Map(
    snapshots.flatMap((snapshot): [string, VideoFile][] => {
      const file = fileSchema.safeParse(snapshot.data()).data;
      return file ? [[snapshot.id, file]] : [];
    }),
  );
}

/** Firestore refuses records over 1 MiB. Only daily shows with thousands of episodes come near. */
export function fitEpisodes(episodes: EpisodeInfo[]): EpisodeInfo[] {
  const fits = (list: EpisodeInfo[]) => new Blob([JSON.stringify(list)]).size < 800_000;
  if (fits(episodes)) return episodes;
  const short = episodes.map((episode) => ({ ...episode, overview: null }));
  while (!fits(short)) short.splice(0, 500);
  return short;
}

function writeEpisodes(
  transaction: Transaction,
  store: Store,
  titleId: string,
  episodes: EpisodeInfo[],
  now: number,
) {
  const record = episodeListSchema.parse({ episodes: fitEpisodes(episodes), updatedAt: now });
  transaction.set(at(store, "episodes", titleId), record);
}

/** The title with its episodes in short, for the pages that list many series. */
const withOutline = (title: Title, episodes: EpisodeInfo[] | null, now: number): Title =>
  episodes
    ? {
        ...title,
        outline: episodeOutline(episodes, title.isEnded, now),
        episodeNames: packEpisodeNames(episodes),
      }
    : title;

export type Identified = Omit<Resolution, "details" | "links"> & {
  episodes: EpisodeInfo[] | null;
  /** All movies of its film series, when the library does not have that list yet. */
  films?: { id: number; list: FilmList } | null;
  links: { fileId: string; link: FileLink; tracks?: Tracks | undefined }[];
};

const FILES_AT_ONCE = 200;

/** Writes needed for one call of saveIdentified, at most. */
export const writesFor = (files: number, titles: number): number =>
  files + 2 * titles + 32 * Math.ceil(files / FILES_AT_ONCE);

/**
 * Saves what was found. Each file is read first, and one that has been
 * identified in the meantime, by a person or by another PC, stays as it is.
 */
export async function saveIdentified(
  store: Store,
  found: Identified[],
  now = Date.now(),
): Promise<void> {
  const links = found.flatMap((item) => item.links);
  const titles = new Map(found.flatMap((item) => (item.newTitle ? [[item.titleId, item]] : [])));
  for (let start = 0; start < links.length; start += FILES_AT_ONCE) {
    const part = links.slice(start, start + FILES_AT_ONCE);
    const partTitles = [...new Set(part.map(({ link }) => link.titleId!))].filter((id) =>
      titles.has(id),
    );
    await runTransaction(store.db, async (transaction) => {
      const [files, existing] = await Promise.all([
        readFiles(
          transaction,
          store,
          part.map(({ fileId }) => fileId),
        ),
        Promise.all(partTitles.map((id) => transaction.get(at(store, "titles", id)))),
      ]);
      const index = new IndexChanges();
      const used = new Set<string>();
      for (const { fileId, link, tracks } of part) {
        const file = files.get(fileId);
        if (!file) continue;
        if (file.titleId !== null || file.identifiedBy === "user") {
          // It was asked for because the index did not know. Bring that up to date.
          index.file(fileId, file);
          continue;
        }
        const change = { ...link, ...tracks, updatedAt: now };
        transaction.set(at(store, "files", fileId), change, { merge: true });
        index.file(fileId, { ...file, ...change });
        used.add(link.titleId!);
      }
      for (const snapshot of existing) {
        const item = titles.get(snapshot.id);
        if (!item?.newTitle || snapshot.exists() || !used.has(snapshot.id)) continue;
        const title = withOutline(item.newTitle, item.episodes, now);
        transaction.set(at(store, "titles", snapshot.id), title);
        index.title(snapshot.id, title);
        if (item.films) index.films(item.films.id, item.films.list);
        if (item.episodes) writeEpisodes(transaction, store, snapshot.id, item.episodes, now);
      }
      index.write(transaction, store);
    });
  }
}

/** With more changes than this, one transaction could be too large. */
const MOST_MOVED = 400;
const TVDB_AGAIN = 7 * 24 * 60 * 60 * 1000;

/** Only a title that no other source knows has a time of its own. */
const tvdbTime = ({ tmdb, tvmaze }: Title, now: number): number | null =>
  tmdb || tvmaze?.id ? null : now + TVDB_AGAIN;

/** The list of a series in TheTVDB. */
export interface TvdbList {
  id: number;
  /** Only its name fits, so at least half of the videos must be in the list. */
  isGuess: boolean;
  episodes: EpisodeInfo[];
}

/**
 * Takes the list of TheTVDB for a series when more of its videos are in that one, and gives them
 * their places in it. All that is watched, and what a person chose, stays with its episode, or else
 * the series keeps its list. Null remembers that there is no better one.
 */
export async function saveTvdb(
  store: Store,
  titleId: string,
  list: TvdbList | null,
  /** All files of the series, and those of them that count: here, and not ignored. */
  { all, counted }: { all: readonly string[]; counted: ReadonlySet<string> },
  now = Date.now(),
): Promise<void> {
  const profileIds = list ? (await readProfiles(store)).map(({ id }) => id) : [];
  await runTransaction(store.db, async (transaction) => {
    const [record, known, files, items] = await Promise.all([
      transaction.get(at(store, "titles", titleId)),
      transaction.get(at(store, "episodes", titleId)),
      readFiles(transaction, store, [...all]),
      Promise.all(
        profileIds.map(async (id) => {
          const item = await transaction.get(itemAt(store, id, titleId));
          return { ref: item.ref, item: profileItemSchema.safeParse(item.data()).data };
        }),
      ),
    ]);
    const title = titleSchema.safeParse(record.data()).data;
    // Another PC may have done it meanwhile.
    if (!title || title.tvdb?.id) return;
    const old = episodeListSchema.safeParse(known.data()).data?.episodes ?? [];
    const own = [...files]
      .filter(([, file]) => file.titleId === titleId)
      .map(([id, file]) => ({ ...file, id }));
    const here = own.filter(({ id, role }) => counted.has(id) && role === "main");
    const without = notInList(here, old).length;
    const index = new IndexChanges();
    const fresh = list && fitEpisodes(list.episodes);
    const change =
      fresh &&
      switchList({
        names: [title.name, title.originalName, title.englishName, title.listedName],
        files: own,
        marks: items.flatMap(({ item }) =>
          item
            ? [item.watched, item.stopped, ...EPISODE_MARKS.map((kind) => item[kind])].flatMap(
                (map) => Object.keys(map),
              )
            : [],
        ),
        old,
        fresh,
      });
    const left =
      fresh && change
        ? notInList(
            here.map((file) => ({ ...file, ...change.places.get(file.id) })),
            fresh,
          ).length
        : without;
    const isRight = !list?.isGuess || left * 2 <= here.length;
    if (!fresh || !change || left >= without || !isRight || change.places.size > MOST_MOVED) {
      const next = { ...title, tvdb: { id: null, videos: without, refreshAt: null } };
      transaction.update(record.ref, { tvdb: next.tvdb, updatedAt: now });
      index.title(titleId, next);
      index.write(transaction, store);
      return;
    }

    const tvdb = { id: list.id, videos: left, refreshAt: tvdbTime(title, now) };
    const next = withOutline({ ...title, tvdb, updatedAt: now }, fresh, now);
    transaction.set(record.ref, next);
    index.title(titleId, next);
    writeEpisodes(transaction, store, titleId, fresh, now);
    for (const file of own) {
      const place = change.places.get(file.id);
      if (!place) continue;
      const { id, ...before } = file;
      const isSettled =
        before.episode === null &&
        place.episode !== null &&
        SETTLED_BY_NAME.has(before.reviewReason);
      // The new list numbers it in another way than its file name does.
      const inName = before.identifiedBy === "user" ? null : parseEpisode(before.path);
      const isOther =
        inName !== null && (inName.season !== place.season || inName.episode !== place.episode);
      const moved = {
        ...place,
        ...(isSettled ? { needsReview: false, reviewReason: null } : {}),
        ...(isOther ? reviewByName(before, "other-number") : {}),
        ...(before.identifiedBy === "user" || before.episode !== null
          ? {}
          : { confidence: Math.max(before.confidence ?? 0, TITLE_CONFIDENCE) }),
        updatedAt: now,
      };
      transaction.set(at(store, "files", id), moved, { merge: true });
      index.file(id, { ...before, ...moved });
    }
    for (const { ref, item } of items) {
      if (!item) continue;
      const moveKeys = <T>(map: Record<string, T>) =>
        Object.fromEntries(Object.entries(map).map(([key, value]) => [change.keyOf(key), value]));
      const [watched, stopped] = [moveKeys(item.watched), moveKeys(item.stopped)];
      // Without a number, a video was marked by itself.
      const before = new Map([[targetKey({ type: "title", id: titleId }), item]]);
      for (const file of own) {
        const time = change.places.has(file.id) ? watchedAt(before, file) : null;
        if (time !== null)
          for (const key of change.marksFor.get(file.id) ?? []) watched[key] ??= time;
      }
      const moved = {
        watched,
        stopped,
        ...Object.fromEntries(EPISODE_MARKS.map((kind) => [kind, moveKeys(item[kind])])),
      };
      const isSame = Object.entries(moved).every(
        ([kind, map]) => JSON.stringify(map) === JSON.stringify(item[kind]),
      );
      if (isSame) continue;
      // Not merged, because the old keys must go.
      transaction.update(ref, { ...moved, updatedAt: now, syncedAt: serverTimestamp() });
    }
    index.write(transaction, store);
  });
}

/** Takes back the list of TheTVDB from a series that no other source knows. Its marks stay. */
export async function dropTvdb(
  store: Store,
  titleId: string,
  /** How many videos are then in no list, so that only more of them are worth another look. */
  videos: number,
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const record = await transaction.get(at(store, "titles", titleId));
    const title = titleSchema.safeParse(record.data()).data;
    if (!title) return;
    const index = new IndexChanges();
    const isOpen = title.tvdb?.id && !title.tmdb && !title.tvmaze?.id;
    const next: Title = isOpen
      ? {
          ...title,
          tvdb: { id: null, videos, refreshAt: null },
          outline: null,
          episodeNames: null,
          updatedAt: now,
        }
      : title;
    if (isOpen) {
      transaction.set(record.ref, next);
      transaction.delete(at(store, "episodes", titleId));
    }
    // When another PC changed it meanwhile, only this index is behind.
    index.title(titleId, next);
    index.write(transaction, store);
  });
}

export async function readEpisodes({ db, uid }: Store, titleId: string): Promise<EpisodeInfo[]> {
  const record = await getDoc(doc(db, libraryPath(uid, "episodes", titleId)));
  return episodeListSchema.safeParse(record.data()).data?.episodes ?? [];
}

/** Without a `reason`, the name of the episode and the numbers agree. */
export type Numbered = EpisodeNumber & {
  fileId: string;
  titleId: string;
  episodeEnd?: number;
  reason?: NonNullable<NamedPlace["reason"]>;
  /** Only adds episodes to the one that a person confirmed. Without it, their videos stay. */
  isAddition?: boolean;
  /** It was taken for an extra, and becomes the episode itself. */
  wasExtra?: boolean;
};

/** Writes needed for one call of saveNumbers, at most, with the marks of a few profiles. */
export const writesForNumbers = (files: number): number => writesFor(files, 0) + 8;

/**
 * Saves the places of episodes that follow from their names, but never over a person's, except to
 * add episodes to it. What was
 * watched stays with its video.
 */
export async function saveNumbers(
  store: Store,
  found: Numbered[],
  /** The library as it is, for the other files of the same series. */
  library: ReadonlyMap<string, FileEntry>,
  now = Date.now(),
): Promise<void> {
  if (found.length === 0) return;
  const profileIds = (await readProfiles(store)).map(({ id }) => id);
  const known = new Map(library);
  for (let start = 0; start < found.length; start += FILES_AT_ONCE) {
    const part = found.slice(start, start + FILES_AT_ONCE);
    const saved = await runTransaction(store.db, async (transaction) => {
      const [files, marks] = await Promise.all([
        readFiles(
          transaction,
          store,
          part.map(({ fileId }) => fileId),
        ),
        readMarks(
          transaction,
          store,
          profileIds,
          part.map(({ titleId }) => titleId),
        ),
      ]);
      const index = new IndexChanges();
      const places = new Map<
        string,
        Pick<VideoFile, "season" | "episode" | "episodeEnd"> &
          Partial<Pick<VideoFile, "role" | "type" | "label">>
      >();
      const next = new Map<string, VideoFile>();
      for (const {
        fileId,
        titleId,
        season,
        episode,
        episodeEnd = null,
        reason = null,
        isAddition = false,
        wasExtra = false,
      } of part) {
        const file = files.get(fileId);
        if (!file) continue;
        const place = {
          season,
          episode,
          episodeEnd,
          ...(wasExtra ? ({ type: "episode", role: "main", label: null } as const) : {}),
        };
        const isOpen = isAddition ? isWider(file, place) : file.identifiedBy !== "user";
        if (file.titleId !== titleId || !isOpen || isExtra(file.role) !== wasExtra) {
          // The index did not know. Bring that up to date, or this is tried at every start.
          index.file(fileId, file);
          continue;
        }
        const change = {
          ...place,
          ...(isAddition || reason === "other-name" || reason === "unsure"
            ? {}
            : { confidence: Math.max(file.confidence ?? 0, TITLE_CONFIDENCE) }),
          ...(isAddition ? {} : reviewByName(file, reason)),
          updatedAt: now,
        };
        transaction.set(at(store, "files", fileId), change, { merge: true });
        places.set(fileId, place);
        next.set(fileId, { ...file, ...change });
        index.file(fileId, next.get(fileId)!);
      }
      for (const { profileId, titleId, item } of marks) {
        const siblings = [...new Set([...known.keys(), ...files.keys()])].flatMap((id) => {
          const file = files.get(id);
          const entry = file ? fileEntry(file) : known.get(id)!;
          return entry.titleId === titleId ? [{ ...entry, id }] : [];
        });
        const { watched, stopped } = marksAfterMove(item, siblings, places);
        const others = episodeMarksAfterMove(item, siblings, places);
        if (isEmpty(watched) && isEmpty(stopped) && isEmpty(others)) continue;
        const orDeleted = (changes: object) =>
          Object.fromEntries(
            Object.entries(changes).map(([key, value]) => [key, value ?? deleteField()]),
          );
        transaction.set(
          itemAt(store, profileId, titleId),
          {
            // An empty map would replace all that is there.
            ...Object.fromEntries(
              Object.entries({ watched, stopped, ...others })
                .filter(([, changes]) => !isEmpty(changes))
                .map(([kind, changes]) => [kind, orDeleted(changes)]),
            ),
            updatedAt: now,
            syncedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }
      index.write(transaction, store);
      return next;
    });
    for (const [id, file] of saved) known.set(id, fileEntry(file));
  }
}

export interface Target {
  titleId: string;
  /** Null for a title that is already in the library. */
  newTitle: Title | null;
  episodes: EpisodeInfo[] | null;
}

/** Links files to the title a person chose. Nothing changes that again but a person. */
export async function correctFiles(
  store: Store,
  fileIds: string[],
  target: Target | null,
  change: (file: VideoFile) => Partial<FileLink>,
  now = Date.now(),
): Promise<void> {
  for (let start = 0; start < fileIds.length; start += FILES_AT_ONCE) {
    const part = fileIds.slice(start, start + FILES_AT_ONCE);
    await runTransaction(store.db, async (transaction) => {
      const files = await readFiles(transaction, store, part);
      const index = new IndexChanges();
      const { newTitle = null, titleId = "", episodes = null } = target ?? {};
      const known = newTitle ? await transaction.get(at(store, "titles", titleId)) : null;
      for (const [id, file] of files) {
        const link = {
          ...change(file),
          ...(target ? { titleId } : {}),
          identifiedBy: "user" as const,
          confidence: 1,
          needsReview: false,
          reviewReason: null,
          updatedAt: now,
        };
        transaction.set(at(store, "files", id), link, { merge: true });
        index.file(id, { ...file, ...link });
      }
      // A name typed by a person also replaces that of an existing home video.
      if (newTitle && (!known?.exists() || newTitle.source === "user")) {
        const title = withOutline(newTitle, episodes, now);
        transaction.set(at(store, "titles", titleId), title);
        index.title(titleId, title);
        if (episodes) writeEpisodes(transaction, store, titleId, episodes, now);
      }
      index.write(transaction, store);
    });
  }
}

/** Which film series a movie belongs to, or null for none. Only a person changes it again. */
export async function setFilmSeries(
  store: Store,
  titleId: string,
  name: string | null,
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const record = await transaction.get(at(store, "titles", titleId));
    const title = titleSchema.parse(record.data());
    const next: Title = {
      ...title,
      filmSeries: { name, tmdbId: null, posterPath: null },
      userFields: [...new Set([...title.userFields, "filmSeries"])],
      updatedAt: now,
    };
    const { filmSeries, userFields, updatedAt } = next;
    transaction.update(record.ref, { filmSeries, userFields, updatedAt });
    const index = new IndexChanges();
    index.title(titleId, next);
    index.write(transaction, store);
  });
}

/**
 * Moves titles to another section, by their marks. What a person chose stays, unless a person asks.
 * `changeOf` gives all of these marks.
 */
async function moveTitles<Mark extends "isWeb" | "isConcert" | "isMusical">(
  store: Store,
  titleIds: string[],
  marks: readonly Mark[],
  kind: Title["kind"],
  by: "user" | "claude",
  changeOf: (title: Title, id: string) => Partial<Title> & Pick<Title, Mark>,
  now: number,
): Promise<void> {
  if (titleIds.length === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      titleIds.map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const record of records) {
      const title = titleSchema.safeParse(record.data()).data;
      if (title?.kind !== kind) continue;
      const wanted = changeOf(title, record.id);
      if (
        by === "claude" &&
        (marks.every((mark) => title[mark] === wanted[mark]) ||
          marks.some((mark) => title.userFields.includes(mark)))
      )
        continue;
      const userFields =
        by === "user" ? [...new Set([...title.userFields, ...marks])] : title.userFields;
      const change = { ...wanted, userFields, updatedAt: now };
      transaction.update(record.ref, change);
      index.title(record.id, { ...title, ...change });
    }
    index.write(transaction, store);
  });
}

/** Moves series between TV series and Web series. */
export const setWebSeries = (
  store: Store,
  titleIds: string[],
  isWeb: boolean,
  by: "user" | "claude",
  now = Date.now(),
): Promise<void> => moveTitles(store, titleIds, ["isWeb"], "series", by, () => ({ isWeb }), now);

/** Where a movie is shown: the concerts are in Music videos. */
export type MoviePlace = "movies" | "concerts" | "musicals";
/** What says so. A person decides them together. */
export const MOVIE_MARKS = ["isConcert", "isMusical"] as const;

/**
 * Moves movies between Movies, the concerts in Music videos and Staged musicals, by title with the
 * performer. Null keeps the performer that is known, and so does everything that Claude says about one.
 */
export const placeMovies = (
  store: Store,
  movies: ReadonlyMap<string, { place: MoviePlace; performer: string | null }>,
  by: "user" | "claude",
  now = Date.now(),
): Promise<void> =>
  moveTitles(
    store,
    [...movies.keys()],
    MOVIE_MARKS,
    "movie",
    by,
    ({ performer }, id) => {
      const { place, performer: named } = movies.get(id)!;
      return {
        isConcert: place === "concerts",
        isMusical: place === "musicals",
        performer: by === "user" ? (named ?? performer) : (performer ?? named),
      };
    },
    now,
  );

/** Names the performers of concerts that have none, by title. What is known already stays. */
export async function savePerformers(
  store: Store,
  performers: ReadonlyMap<string, string>,
  now = Date.now(),
): Promise<void> {
  if (performers.size === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      [...performers.keys()].map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const record of records) {
      const title = titleSchema.safeParse(record.data()).data;
      if (!title) continue;
      const isOpen = title.kind === "movie" && title.isConcert && !title.performer;
      const change = { performer: performers.get(record.id)!, updatedAt: now };
      if (isOpen) transaction.update(record.ref, change);
      // When it was changed meanwhile, only this index is behind.
      index.title(record.id, isOpen ? { ...title, ...change } : title);
    }
    index.write(transaction, store);
  });
}

/** A video that leaves the page it had to itself, and gets a place in a series. */
interface Move {
  fileId: string;
  from: string;
  to: string;
  /** How it is marked in the series; see marksOf. */
  keys: string[];
}

interface Marks {
  profileId: string;
  titleId: string;
  item: ProfileItem;
}

const itemAt = (store: Store, profileId: string, titleId: string) =>
  doc(store.db, libraryPath(store.uid, "profiles", profileId, "items", `title_${titleId}`));

const isEmpty = (map: object) => Object.keys(map).length === 0;

const isMarked = ({ favoriteAt, wishlistAt, rating, watched }: ProfileItem) =>
  favoriteAt !== null || wishlistAt !== null || rating !== null || !isEmpty(watched);

async function readProfiles({ db, uid }: Store) {
  return (await getDocs(collection(db, libraryPath(uid, "profiles")))).docs;
}

async function readMarks(
  transaction: Transaction,
  store: Store,
  profileIds: string[],
  titleIds: Iterable<string>,
): Promise<Marks[]> {
  const pairs = [...new Set(titleIds)].flatMap((titleId) =>
    profileIds.map((profileId) => ({ profileId, titleId })),
  );
  const records = await Promise.all(
    pairs.map(({ profileId, titleId }) => transaction.get(itemAt(store, profileId, titleId))),
  );
  return records.flatMap((record, i) => {
    const item = profileItemSchema.safeParse(record.data()).data;
    return item &&
      (isMarked(item) ||
        !isEmpty(item.stopped) ||
        EPISODE_MARKS.some((kind) => !isEmpty(item[kind])))
      ? [{ ...pairs[i]!, item }]
      : [];
  });
}

/**
 * Takes what was watched, and where somebody stopped, along to the series. A favorite makes the series one, and so does a thumb. The old records are
 * emptied and not deleted, so that other devices notice.
 */
function moveMarks(
  transaction: Transaction,
  store: Store,
  marks: Marks[],
  moves: Move[],
  now: number,
): void {
  const stamp = { updatedAt: now, syncedAt: serverTimestamp() };
  const added = new Map<
    string,
    {
      profileId: string;
      to: string;
      watched: Record<string, number>;
      stopped: Record<string, Stop>;
      favoriteAt: number | null;
      rating: number | null;
    }
  >();
  for (const { profileId, titleId, item } of marks) {
    const own = moves.filter(({ from }) => from === titleId);
    if (own.length === 0) continue;
    const { to } = own[0]!;
    const key = `${profileId} ${to}`;
    const sum = added.get(key) ?? {
      profileId,
      to,
      watched: {},
      stopped: {},
      favoriteAt: null,
      rating: null,
    };
    added.set(key, sum);
    const { main } = item.watched;
    const watched = own.filter(({ fileId }) => item.watched[copyKey({ id: fileId })] !== undefined);
    // Before 0.9.12, the mark did not say which file was watched.
    if (main !== undefined)
      for (const { fileId, keys } of watched.length > 0 ? watched : own)
        for (const each of [...keys, copyKey({ id: fileId })])
          sum.watched[each] = item.watched[copyKey({ id: fileId })] ?? main;
    for (const { fileId } of own) {
      const place = copyKey({ id: fileId });
      const stop = item.stopped[place] ?? item.stopped.main;
      if (stop?.fileId === fileId) sum.stopped[place] = stop;
    }
    if (item.favoriteAt !== null) sum.favoriteAt = Math.max(sum.favoriteAt ?? 0, item.favoriteAt);
    // Of several, the best one says that the person likes the series.
    if (item.rating !== null) sum.rating = Math.max(sum.rating ?? 0, item.rating);
    transaction.update(itemAt(store, profileId, titleId), {
      favoriteAt: null,
      wishlistAt: null,
      rating: null,
      watched: {},
      stopped: {},
      ...stamp,
    });
  }
  for (const { profileId, to, watched, stopped, favoriteAt, rating } of added.values())
    transaction.set(
      itemAt(store, profileId, to),
      {
        // An empty map would replace what the series has.
        ...(isEmpty(watched) ? {} : { watched }),
        ...(isEmpty(stopped) ? {} : { stopped }),
        ...(favoriteAt === null ? {} : { favoriteAt }),
        ...(rating === null ? {} : { rating }),
        ...stamp,
      },
      { merge: true },
    );
}

/** After a person put videos into a series: their marks follow. */
export async function takeMarksAlong(
  store: Store,
  fileIds: string[],
  from: ReadonlyMap<string, string>,
  now = Date.now(),
): Promise<void> {
  const profileIds = (await readProfiles(store)).map(({ id }) => id);
  for (let start = 0; start < fileIds.length; start += MOVES_AT_ONCE) {
    const part = fileIds.slice(start, start + MOVES_AT_ONCE);
    await runTransaction(store.db, async (transaction) => {
      const files = await readFiles(transaction, store, part);
      const moves = [...files].flatMap(([fileId, file]): Move[] => {
        const old = from.get(fileId);
        if (!old || !file.titleId || old === file.titleId || file.role !== "main") return [];
        const { keys } = marksOf({ ...file, id: fileId });
        return [{ fileId, from: old, to: file.titleId, keys }];
      });
      const marks = await readMarks(
        transaction,
        store,
        profileIds,
        moves.map((move) => move.from),
      );
      moveMarks(transaction, store, marks, moves, now);
    });
  }
}

/** Each can also change marks and remove a title. */
const MOVES_AT_ONCE = 50;

/** Writes needed for one call of saveGrouped, at most, without the marks of the profiles. */
export const writesForGroups = (files: number): number =>
  files + 2 + 32 * Math.ceil(files / MOVES_AT_ONCE);

export type Grouped = Omit<Identified, "films"> & {
  /** The titles that these files had, by file. */
  from: ReadonlyMap<string, string>;
  /** Those of them that have no other files. */
  emptied: ReadonlySet<string>;
};

/** The titles that a person always hides or always shows in a profile. */
const listedTitles = (profiles: Awaited<ReturnType<typeof readProfiles>>): Set<string> =>
  new Set(
    profiles.flatMap((record) => {
      const limits = profileSchema.safeParse(record.data()).data?.limits;
      return [...(limits?.alwaysHide ?? []), ...(limits?.alwaysShow ?? [])].flatMap((target) =>
        target.type === "title" ? [target.id] : [],
      );
    }),
  );

const isTouched = (title: Title | undefined): boolean =>
  !title || title.source === "user" || title.userFields.length > 0;

/**
 * Moves videos that had a page each into their web series. A video stays where it is when a person
 * chose its title, changed anything about that title, or decided who may see it.
 */
export async function saveGrouped(
  store: Store,
  { titleId, newTitle, episodes, links, from, emptied }: Grouped,
  now = Date.now(),
): Promise<void> {
  const profiles = await readProfiles(store);
  const listed = listedTitles(profiles);
  const profileIds = profiles.map(({ id }) => id);
  for (let start = 0; start < links.length; start += MOVES_AT_ONCE) {
    const part = links.slice(start, start + MOVES_AT_ONCE);
    const oldIds = [...new Set(part.flatMap(({ fileId }) => from.get(fileId) ?? []))];
    await runTransaction(store.db, async (transaction) => {
      const [files, known, oldTitles, marks] = await Promise.all([
        readFiles(
          transaction,
          store,
          part.map(({ fileId }) => fileId),
        ),
        transaction.get(at(store, "titles", titleId)),
        Promise.all(oldIds.map((id) => transaction.get(at(store, "titles", id)))),
        readMarks(transaction, store, profileIds, oldIds),
      ]);
      // It was in the library, but a person has removed it meanwhile.
      if (!newTitle && !known.exists()) return;
      const free = new Set(
        oldTitles.flatMap((record) => {
          const title = titleSchema.safeParse(record.data()).data;
          return isTouched(title) || listed.has(record.id) ? [] : [record.id];
        }),
      );
      const index = new IndexChanges();
      const moves: Move[] = [];
      const kept = new Set<string>();
      for (const { fileId, link } of part) {
        const file = files.get(fileId);
        const old = from.get(fileId);
        if (!file || !old) continue;
        if (file.titleId !== old || file.identifiedBy === "user" || !free.has(old)) {
          kept.add(old);
          continue;
        }
        const change = { ...link, titleId, updatedAt: now };
        const next = { ...file, ...change };
        transaction.set(at(store, "files", fileId), change, { merge: true });
        index.file(fileId, next);
        moves.push({ fileId, from: old, to: titleId, keys: marksOf({ ...next, id: fileId }).keys });
      }
      if (moves.length === 0) return;
      if (newTitle && !known.exists()) {
        const title = withOutline(newTitle, episodes, now);
        transaction.set(at(store, "titles", titleId), title);
        index.title(titleId, title);
        if (episodes) writeEpisodes(transaction, store, titleId, episodes, now);
      }
      for (const id of new Set(moves.map((move) => move.from))) {
        // Its other copies may be in the next part, and then it is removed there.
        const isLast = links
          .slice(start + MOVES_AT_ONCE)
          .every((one) => from.get(one.fileId) !== id);
        if (!emptied.has(id) || kept.has(id) || !isLast) continue;
        transaction.delete(at(store, "titles", id));
        transaction.delete(at(store, "pictures", id));
        index.title(id, null);
      }
      moveMarks(transaction, store, marks, moves, now);
      index.write(transaction, store);
    });
  }
}

/** A new and certain answer for videos on the review list. */
export type Retried = Pick<Identified, "titleId" | "newTitle" | "episodes"> & {
  /** `from` is the title that the file has, and `siblings` are all files of that title. */
  links: { fileId: string; link: FileLink; from: string; siblings: string[] }[];
};

/** Writes needed for one call of saveRetried, at most: a title can be new and replace another. */
export const writesForRetries = (files: number, titles: number): number =>
  4 * files + 2 * titles + 32 * Math.ceil(files / MOVES_AT_ONCE);

/**
 * Gives videos on the review list their new title, and returns those that were changed. A video
 * that a person decided about stays as it is. It also keeps its title when a person changed, marked
 * or watched that title, or decided who may see it.
 */
export async function saveRetried(
  store: Store,
  found: Retried[],
  now = Date.now(),
): Promise<ReadonlySet<string>> {
  const profiles = await readProfiles(store);
  const listed = listedTitles(profiles);
  const profileIds = profiles.map(({ id }) => id);
  const links = found.flatMap((target) => target.links.map((link) => ({ ...link, target })));
  const changed = new Set<string>();
  /** Files that have another title now. */
  const moved = new Set<string>();
  for (let start = 0; start < links.length; start += MOVES_AT_ONCE) {
    const part = links.slice(start, start + MOVES_AT_ONCE);
    const oldIds = [
      ...new Set(part.flatMap(({ from, target }) => (from === target.titleId ? [] : [from]))),
    ];
    const newIds = [...new Set(part.map(({ target }) => target.titleId))];
    const result = await runTransaction(store.db, async (transaction) => {
      const readTitles = async (ids: string[]) =>
        new Map(
          (await Promise.all(ids.map((id) => transaction.get(at(store, "titles", id))))).map(
            (record) => [record.id, titleSchema.safeParse(record.data()).data],
          ),
        );
      const [files, oldTitles, newTitles, marks] = await Promise.all([
        readFiles(
          transaction,
          store,
          part.map(({ fileId }) => fileId),
        ),
        readTitles(oldIds),
        readTitles(newIds),
        readMarks(transaction, store, profileIds, oldIds),
      ]);
      const marked = new Set(marks.map(({ titleId }) => titleId));
      const index = new IndexChanges();
      const done = { changed: new Set<string>(), moved: new Set<string>() };
      for (const { fileId, link, from, target } of part) {
        const { titleId, newTitle, episodes } = target;
        const file = files.get(fileId);
        if (!file || file.titleId !== from || !file.needsReview || file.identifiedBy === "user")
          continue;
        const isMoved = from !== titleId;
        if (isMoved && (isTouched(oldTitles.get(from)) || listed.has(from) || marked.has(from)))
          continue;
        if (!newTitles.get(titleId)) {
          // It was in the library, but a person has removed it meanwhile.
          if (!newTitle) continue;
          const title = withOutline(newTitle, episodes, now);
          newTitles.set(titleId, title);
          transaction.set(at(store, "titles", titleId), title);
          index.title(titleId, title);
          if (episodes) writeEpisodes(transaction, store, titleId, episodes, now);
        }
        const change = { ...link, titleId, updatedAt: now };
        transaction.set(at(store, "files", fileId), change, { merge: true });
        index.file(fileId, { ...file, ...change });
        done.changed.add(fileId);
        if (isMoved) done.moved.add(fileId);
      }
      for (const id of new Set(part.map(({ from }) => from))) {
        const { siblings } = part.find(({ from }) => from === id)!;
        const isEmptied = siblings.every((one) => moved.has(one) || done.moved.has(one));
        // Another video in this part may have got this very title.
        if (!isEmptied || newIds.includes(id)) continue;
        transaction.delete(at(store, "titles", id));
        if (oldTitles.get(id)?.picture) transaction.delete(at(store, "pictures", id));
        if (oldTitles.get(id)?.kind === "series") {
          transaction.delete(at(store, "episodes", id));
          transaction.delete(at(store, "youtube", id));
        }
        index.title(id, null);
      }
      if (done.changed.size > 0) index.write(transaction, store);
      return done;
    });
    for (const id of result.changed) changed.add(id);
    for (const id of result.moved) moved.add(id);
  }
  return changed;
}

/** Adds titles that have no files, for what is only on disc. One that is there by now stays. */
export async function saveNewTitles(
  store: Store,
  found: readonly { titleId: string; newTitle: Title; episodes: EpisodeInfo[] | null }[],
  now = Date.now(),
): Promise<void> {
  if (found.length === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const known = await Promise.all(
      found.map(({ titleId }) => transaction.get(at(store, "titles", titleId))),
    );
    const index = new IndexChanges();
    for (const [i, { titleId, newTitle, episodes }] of found.entries()) {
      if (known[i]!.exists()) continue;
      const title = withOutline(newTitle, episodes, now);
      transaction.set(at(store, "titles", titleId), title);
      index.title(titleId, title);
      if (episodes) writeEpisodes(transaction, store, titleId, episodes, now);
    }
    index.write(transaction, store);
  });
}

/** Removes a title that lost its last file, unless a profile has marked it. */
export async function removeIfUnused(store: Store, titleId: string): Promise<void> {
  const profiles = await readProfiles(store);
  const marks = await Promise.all(profiles.map(({ id }) => getDoc(itemAt(store, id, titleId))));
  const isKept = marks.some((mark) => {
    if (!mark.exists()) return false;
    const item = profileItemSchema.safeParse(mark.data()).data;
    return !item || isMarked(item);
  });
  if (isKept) return;
  await runTransaction(store.db, async (transaction) => {
    transaction.delete(at(store, "titles", titleId));
    transaction.delete(at(store, "pictures", titleId));
    transaction.delete(at(store, "episodes", titleId));
    transaction.delete(at(store, "youtube", titleId));
    const index = new IndexChanges();
    index.title(titleId, null);
    index.write(transaction, store);
  });
}

export interface StillImage {
  fileId: string;
  width: number;
  height: number;
  jpegBase64: string;
}

export async function saveStills(
  store: Store,
  stills: StillImage[],
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const files = await readFiles(
      transaction,
      store,
      stills.map((still) => still.fileId),
    );
    const index = new IndexChanges();
    for (const { fileId, width, height, jpegBase64 } of stills) {
      const file = files.get(fileId);
      if (!file) continue;
      const image = Bytes.fromBase64String(jpegBase64);
      const meta = { mime: "image/jpeg", width, height, createdAt: now };
      transaction.set(at(store, "thumbnails", fileId), { ...meta, image });
      const change = { hasThumbnail: true, updatedAt: now };
      transaction.set(at(store, "files", fileId), change, { merge: true });
      index.file(fileId, { ...file, ...change });
    }
    index.write(transaction, store);
  });
}

/** What was found for a title without a poster. */
export interface FoundPictures {
  titleId: string;
  /** The file that has the still image of this title, or gets one. */
  fileId: string;
  pictures: NewPicture[];
  /** The position of the one to show. Null when nothing was found. */
  chosen: number | null;
}

/** Writes needed for one call of savePictures, at most. */
export const writesForPictures = (titles: number): number => 4 * titles + 32;

const hasPoster = (title: Title) => unpackTitle(packTitle(title)).posterPath !== null;

/** Later than before, or the index, which has only whole seconds, would not show the change. */
const nextChange = (title: Title, now: number) =>
  Math.max(now, (title.picture?.changedAt ?? 0) + 1000);

/** Shows the chosen picture of each title, and keeps the others until a person has looked. */
export async function savePictures(
  store: Store,
  found: FoundPictures[],
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const [files, titles] = await Promise.all([
      readFiles(
        transaction,
        store,
        found.map(({ fileId }) => fileId),
      ),
      Promise.all(found.map(({ titleId }) => transaction.get(at(store, "titles", titleId)))),
    ]);
    const index = new IndexChanges();
    let hasChanges = false;
    for (const [i, { titleId, fileId, pictures, chosen }] of found.entries()) {
      const title = titleSchema.safeParse(titles[i]!.data()).data;
      const file = files.get(fileId);
      // Corrected or removed meanwhile.
      if (!title || file?.titleId !== titleId || hasPoster(title)) continue;
      // Another PC was faster, and a person has chosen since.
      if (title.userFields.includes("picture") && file.hasThumbnail) continue;
      const changedAt = nextChange(title, now);
      const picture = chosen === null ? undefined : pictures[chosen];
      if (picture)
        writeStill(transaction, store, index, fileId, file, {
          ...picture,
          image: Bytes.fromBase64String(picture.jpegBase64),
          at: changedAt,
        });
      const isOpen = pictures.length > 1;
      const state = isOpen ? "review" : picture || file.hasThumbnail ? "settled" : "none";
      const change = {
        picture: { state, changedAt } as const,
        userFields: title.userFields.filter((field) => field !== "picture"),
        updatedAt: now,
      };
      transaction.set(at(store, "titles", titleId), change, { merge: true });
      index.title(titleId, { ...title, ...change });
      if (isOpen)
        transaction.set(at(store, "pictures", titleId), {
          createdAt: now,
          chosen,
          options: pictures.map(({ from, page, seconds, width, height, jpegBase64 }) => ({
            from, page, seconds, width, height, image: Bytes.fromBase64String(jpegBase64),
          })), // prettier-ignore
        });
      hasChanges = true;
    }
    if (hasChanges) index.write(transaction, store);
  });
}

function writeStill(
  transaction: Transaction,
  store: Store,
  index: IndexChanges,
  fileId: string,
  file: VideoFile,
  { width, height, image, at: now }: { width: number; height: number; image: Bytes; at: number },
): void {
  const meta = { mime: "image/jpeg", width, height, createdAt: now };
  transaction.set(at(store, "thumbnails", fileId), { ...meta, image });
  if (file.hasThumbnail) return;
  const change = { hasThumbnail: true, updatedAt: now };
  transaction.set(at(store, "files", fileId), change, { merge: true });
  index.file(fileId, { ...file, ...change });
}

/** What a person chose for a title: a picture, or null for none. */
export async function choosePicture(
  store: Store,
  titleId: string,
  fileId: string,
  picture: { width: number; height: number; image: Bytes } | null,
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const [files, record] = await Promise.all([
      readFiles(transaction, store, [fileId]),
      transaction.get(at(store, "titles", titleId)),
    ]);
    const title = titleSchema.safeParse(record.data()).data;
    const file = files.get(fileId);
    if (!title || file?.titleId !== titleId)
      throw new Error("This video was changed on another device. Open this page again.");
    const index = new IndexChanges();
    const changedAt = nextChange(title, now);
    if (picture) writeStill(transaction, store, index, fileId, file, { ...picture, at: changedAt });
    const change = {
      picture: { state: picture ? "settled" : "none", changedAt } as const,
      userFields: [...new Set([...title.userFields, "picture"])],
      updatedAt: now,
    };
    transaction.set(at(store, "titles", titleId), change, { merge: true });
    index.title(titleId, { ...title, ...change });
    transaction.delete(at(store, "pictures", titleId));
    index.write(transaction, store);
  });
}

/** A person agrees with the pictures that these titles have now. */
export async function keepPictures(
  store: Store,
  titleIds: string[],
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      titleIds.map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const [i, id] of titleIds.entries()) {
      const title = titleSchema.safeParse(records[i]!.data()).data;
      if (title?.picture?.state !== "review") continue;
      const change = {
        picture: { ...title.picture, state: "settled" as const },
        userFields: [...new Set([...title.userFields, "picture"])],
        updatedAt: now,
      };
      transaction.set(at(store, "titles", id), change, { merge: true });
      index.title(id, { ...title, ...change });
      transaction.delete(at(store, "pictures", id));
    }
    index.write(transaction, store);
  });
}

/** Saves lists of the movies of film series, and removes those that are null. */
export async function saveFilms(
  store: Store,
  lists: ReadonlyMap<number, FilmList | null>,
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const index = new IndexChanges();
    for (const [id, list] of lists) index.films(id, list);
    index.write(transaction, store);
    return Promise.resolve();
  });
}

/**
 * Saves what OMDb says about titles, and removes what is null. That is up to 32 writes for any number
 * of titles. Each title is read, to keep only what it lacks.
 */
export async function saveOmdb(
  store: Store,
  found: ReadonlyMap<string, OmdbFound | null>,
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const index = new IndexChanges();
    await Promise.all(
      [...found].map(async ([id, one]) => {
        if (!one) return index.omdb(id, null);
        const title = titleSchema.safeParse(
          (await transaction.get(at(store, "titles", id))).data(),
        );
        // It may have been removed meanwhile.
        if (title.success) index.omdb(id, omdbFacts(one, title.data));
      }),
    );
    index.write(transaction, store);
  });
}

/** Saves whether songs are on the albums of their folders, and removes what is null. Up to 32 writes. */
export async function saveAlbums(
  store: Store,
  found: ReadonlyMap<string, AlbumCheck | null>,
): Promise<void> {
  await runTransaction(store.db, (transaction) => {
    const index = new IndexChanges();
    for (const [key, check] of found) index.album(key, check);
    index.write(transaction, store);
    return Promise.resolve();
  });
}

/** Saves the trailers in YouTube, and removes what is null: up to 32 writes for any number of titles. */
export async function saveTrailers(
  store: Store,
  found: ReadonlyMap<string, TrailerFacts | null>,
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const index = new IndexChanges();
    for (const [id, facts] of found) index.trailers(id, facts);
    index.write(transaction, store);
    return Promise.resolve();
  });
}

/** Remembers that these videos did not play, so that others are looked for. */
export async function saveBrokenTrailers(
  store: Store,
  titleId: string,
  broken: readonly string[],
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const shard = indexShardSchema.safeParse(
      (await transaction.get(at(store, "index", shardOf(titleId)))).data(),
    ).data;
    const packed = shard?.trailers[titleId];
    if (packed === undefined) return;
    const facts = unpackTrailers(packed);
    // They may have been replaced meanwhile.
    if (!facts.ids.some((id) => broken.includes(id))) return;
    const index = new IndexChanges();
    index.trailers(titleId, withoutBroken(facts, broken));
    index.write(transaction, store);
  });
}

const TITLES_AT_ONCE = 200;

/** Writes needed for one call of saveRatings, at most. */
export const writesForRatings = (titles: number): number =>
  titles + 32 * Math.ceil(titles / TITLES_AT_ONCE);

/** Changes the age ratings of titles, and returns what they were, to undo it. */
export async function saveRatings(
  store: Store,
  titleIds: string[],
  ratingOf: (title: Title, id: string) => Rating,
  now = Date.now(),
): Promise<Map<string, Rating>> {
  const before = new Map<string, Rating>();
  for (let start = 0; start < titleIds.length; start += TITLES_AT_ONCE) {
    const part = titleIds.slice(start, start + TITLES_AT_ONCE);
    await runTransaction(store.db, async (transaction) => {
      const records = await Promise.all(part.map((id) => transaction.get(at(store, "titles", id))));
      const index = new IndexChanges();
      for (const [i, id] of part.entries()) {
        const title = titleSchema.safeParse(records[i]!.data()).data;
        if (!title) continue;
        const { minimumAge, ratingLabel, userFields } = title;
        before.set(id, { minimumAge, ratingLabel, userFields });
        const rating = ratingOf(title, id);
        const change = { ...rating, updatedAt: now };
        // TMDB's own rating was not kept, so it is fetched again.
        const isDue = title.tmdb && isRatedByHand(title) && !isRatedByHand(rating);
        transaction.set(
          at(store, "titles", id),
          isDue ? { ...change, tmdb: { refreshAt: 0 } } : change,
          { merge: true },
        );
        index.title(id, { ...title, ...change });
      }
      index.write(transaction, store);
    });
  }
  return before;
}

/** `tvdb` is the series in TheTVDB that the episodes are from. */
export type RefreshDue = { id: string; tvdb: number | null } & TitleRefs;

/**
 * Titles whose content is due for a refresh, or was fetched before the
 * person chose another country for the ratings.
 */
export async function titlesToRefresh(
  { db, uid }: Store,
  most: number,
  countryChangedAt = 0,
  now = Date.now(),
): Promise<RefreshDue[]> {
  const titles = collection(db, libraryPath(uid, "titles"));
  let { docs } = await getDocs(query(titles, where("tmdb.refreshAt", "<=", now), limit(most)));
  // Shows that only TVmaze has. The others are found by the first query.
  if (docs.length === 0)
    ({ docs } = await getDocs(query(titles, where("tvmaze.refreshAt", "<=", now), limit(most))));
  // Series that only TheTVDB has.
  if (docs.length === 0)
    ({ docs } = await getDocs(query(titles, where("tvdb.refreshAt", "<=", now), limit(most))));
  // A device whose clock is ahead must not make this one fetch the same titles again and again.
  if (docs.length === 0 && countryChangedAt > 0 && countryChangedAt <= now)
    ({ docs } = await getDocs(
      query(titles, where("tmdb.fetchedAt", "<", countryChangedAt), limit(most)),
    ));
  return docs.flatMap((record) => {
    const title = titleSchema.safeParse(record.data()).data;
    if (!title) return [];
    const { tmdb, tvmaze, tvdb } = title;
    return [{ id: record.id, tmdb, tvmaze, tvdb: tvdb?.id ?? null }];
  });
}

export interface Refreshed {
  id: string;
  details: TitleDetails | null;
  episodes: EpisodeInfo[] | null;
  tvdb: number | null;
}

/**
 * `details` is null for a title that no source has now. `episodes` are from the series `tvdb` in
 * TheTVDB, or from the other sources when that is null.
 */
export async function saveRefreshed(
  store: Store,
  fresh: Refreshed[],
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      fresh.map(({ id }) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const [i, { id, details, tvdb, ...one }] of fresh.entries()) {
      const title = titleSchema.safeParse(records[i]!.data()).data;
      if (!title) continue;
      // Another PC may have changed the source meanwhile, and that one numbers in its own way.
      const episodes = (title.tvdb?.id ?? null) === tvdb ? one.episodes : null;
      const next = withOutline(
        details ? refreshTitle(title, details, now) : withoutDetails(title, now),
        episodes,
        now,
      );
      if (next.tvdb?.id) next.tvdb = { ...next.tvdb, refreshAt: tvdbTime(next, now) };
      transaction.set(at(store, "titles", id), next);
      if (packTitle(next) !== packTitle(title)) index.title(id, next);
      if (episodes) writeEpisodes(transaction, store, id, episodes, now);
      else if (!details && !title.tvdb?.id) transaction.delete(at(store, "episodes", id));
    }
    index.write(transaction, store);
  });
}

/** What TMDB calls a series. */
export type TmdbNames = Pick<TitleDetails, "name" | "originalName" | "language">;

/** Shows the English names of series, by title with what TMDB calls them; see englishFirst. */
export async function saveNames(
  store: Store,
  names: ReadonlyMap<string, TmdbNames | null>,
  now = Date.now(),
): Promise<void> {
  if (names.size === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      [...names.keys()].map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const record of records) {
      const title = titleSchema.safeParse(record.data()).data;
      // One with a listed name has its English name already, from another PC.
      if (!title || title.userFields.includes("name") || title.listedName !== null) continue;
      const change = englishFirst(title, names.get(record.id)!);
      if (change.name === title.name && change.englishName === title.englishName) continue;
      transaction.update(record.ref, { ...change, updatedAt: now });
      index.title(record.id, { ...title, ...change });
    }
    index.write(transaction, store);
  });
}

/** Adds what was found about the songs of music videos that are in the library already. */
export async function saveSongs(
  store: Store,
  songs: ReadonlyMap<string, SongDetails>,
  now = Date.now(),
): Promise<void> {
  if (songs.size === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      [...songs.keys()].map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const record of records) {
      const title = titleSchema.safeParse(record.data()).data;
      if (!title) continue;
      const next = title.song ? title : withSong(title, songs.get(record.id)!, now);
      if (next !== title) transaction.set(record.ref, next);
      // Another PC may have looked meanwhile, and then only this index is behind.
      index.title(record.id, next);
    }
    index.write(transaction, store);
  });
}

/** What is saved about the songs of these titles. */
export async function readSongs(
  { db, uid }: Store,
  titleIds: string[],
): Promise<Map<string, Song>> {
  const records = await Promise.all(
    titleIds.map((id) => getDoc(doc(db, libraryPath(uid, "titles", id)))),
  );
  return new Map(
    records.flatMap((record): [string, Song][] => {
      const song = titleSchema.safeParse(record.data()).data?.song;
      return song ? [[record.id, song]] : [];
    }),
  );
}

/** Adds covers to songs that were looked up already, and changes nothing else about them. */
export async function saveCovers(
  store: Store,
  covers: ReadonlyMap<string, Cover>,
  now = Date.now(),
): Promise<void> {
  if (covers.size === 0) return;
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      [...covers.keys()].map((id) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const record of records) {
      const title = titleSchema.safeParse(record.data()).data;
      if (!title?.song) continue;
      // Another PC may have found it meanwhile, and then only this index is behind.
      const song = { ...title.song, cover: title.song.cover ?? covers.get(record.id)! };
      if (!title.song.cover) transaction.update(record.ref, { song, updatedAt: now });
      index.title(record.id, { ...title, song });
    }
    index.write(transaction, store);
  });
}

/** What became of a look at YouTube, for one web series. */
export type YoutubeResult =
  | { content: YoutubeContent }
  /** Nothing fits. `videos` is how many had no number. */
  | { content: null; videos: number }
  /** What was found before is not there any more, or may not be kept any longer. */
  | "gone";

/** Firestore refuses records over 1 MiB. The oldest videos go first. */
function fitVideos(videos: YoutubeContent["videos"]): YoutubeContent["videos"] {
  const fits = (list: typeof videos) => new Blob([JSON.stringify(list)]).size < 800_000;
  if (fits(videos)) return videos;
  const newest = videos.toSorted((a, b) => (a.date < b.date ? 1 : -1));
  while (!fits(newest)) newest.splice(-500);
  return newest;
}

/** Saves the videos of a web series. What a person chose stays, unless a person asks. */
export async function saveYoutube(
  store: Store,
  titleId: string,
  result: YoutubeResult,
  by: "user" | "app",
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const record = at(store, "youtube", titleId);
    const snapshot = await transaction.get(at(store, "titles", titleId));
    const title = titleSchema.safeParse(snapshot.data()).data;
    if (!title) {
      transaction.delete(record);
      return;
    }
    const content = result === "gone" ? null : result.content;
    const listId = content?.id ?? null;
    const known = title.youtube?.listId ?? null;
    const isChosen = title.userFields.includes("youtube");
    // A person chose something else meanwhile.
    if (by === "app" && isChosen && result !== "gone" && listId !== known) return;
    if (content)
      transaction.set(
        record,
        youtubeListSchema.parse(
          youtubeRecord({ ...content, videos: fitVideos(content.videos) }, now),
        ),
      );
    else transaction.delete(record);
    // Most refreshes end here, with one write.
    if (by === "app" && listId !== null && listId === known) return;
    const others = title.userFields.filter((field) => field !== "youtube");
    const change = {
      youtube: result === "gone" ? null : { listId, videos: result.content ? 0 : result.videos },
      userFields:
        by === "user" ? [...others, "youtube"] : result === "gone" ? others : title.userFields,
      updatedAt: now,
    };
    transaction.update(snapshot.ref, change);
    const index = new IndexChanges();
    index.title(titleId, { ...title, ...change });
    index.write(transaction, store);
  });
}

export interface YoutubeDue {
  titleId: string;
  listId: string;
  fetchedAt: number;
}

/** The web series whose videos have to be fetched again. */
export async function youtubeToRefresh(
  { db, uid }: Store,
  most: number,
  now = Date.now(),
): Promise<YoutubeDue[]> {
  const { docs } = await getDocs(
    query(collection(db, libraryPath(uid, "youtube")), where("refreshAt", "<=", now), limit(most)),
  );
  return docs.map((record) => {
    // A damaged record is treated as too old to keep.
    const { id = "", fetchedAt = 0 } = youtubeListSchema.safeParse(record.data()).data ?? {};
    return { titleId: record.id, listId: id, fetchedAt };
  });
}
