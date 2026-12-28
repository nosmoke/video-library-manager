/**
 * Reads the compact index, and keeps it up to date while the app is open.
 * docs/DATA_FORMAT.md explains why it is read this way.
 */
import {
  DEFAULT_LANGUAGES,
  indexShardSchema,
  libraryPath,
  unpackAlbumCheck,
  unpackFile,
  unpackFilms,
  unpackOmdb,
  unpackTitle,
  unpackTrailers,
  withOmdb,
} from "@vlm/core";
import type {
  AlbumCheck,
  FileEntry,
  FilmList,
  IgnoredMarks,
  OmdbFacts,
  TitleEntry,
  TrailerFacts,
} from "@vlm/core";
import {
  Timestamp,
  collection,
  getDocsFromCache,
  onSnapshot,
  query,
  where,
  type DocumentData,
  type Firestore,
} from "./metered.ts";
import { createContext, useContext, useEffect, useState } from "react";

export interface LibraryIndex {
  /** Whose library it is. Null while nobody is signed in. */
  uid: string | null;
  /** False until there is something to show, from the server or this device. */
  ready: boolean;
  /** Why the library may be out of date, or null. */
  problem: "offline" | "limit" | "failed" | null;
  titles: ReadonlyMap<string, TitleEntry>;
  /** Every file, also the missing and the ignored ones. */
  files: ReadonlyMap<string, FileEntry>;
  /** All movies of the film series in TMDB, by the number of the series. */
  films: ReadonlyMap<number, FilmList>;
  /** What OMDb says, by title. The titles have what they lacked from it already. */
  omdb: ReadonlyMap<string, OmdbFacts>;
  /** Whether songs are on the album of their folder, by the key of the folder. */
  albums: ReadonlyMap<string, AlbumCheck>;
  /** The trailers in YouTube, by title; use trailersFor. */
  trailers: ReadonlyMap<string, TrailerFacts>;
  /** The IDs of the files that are ignored, themselves or with their folder. See ignored.ts. */
  ignored: ReadonlySet<string>;
  ignoredMarks: IgnoredMarks;
  /** Those that the person knows, which decide the names of titles; see shownName. */
  languages: readonly string[];
}

export const EMPTY_INDEX: LibraryIndex = {
  uid: null,
  ready: false,
  problem: null,
  titles: new Map(),
  files: new Map(),
  films: new Map(),
  omdb: new Map(),
  albums: new Map(),
  trailers: new Map(),
  ignored: new Set(),
  ignoredMarks: { files: {}, folders: [], kept: {}, dismissed: {} },
  languages: DEFAULT_LANGUAGES,
};

export interface Shard {
  titles: [string, TitleEntry][];
  files: [string, FileEntry][];
  films: [number, FilmList][];
  omdb: [string, OmdbFacts][];
  albums: [string, AlbumCheck][];
  trailers: [string, TrailerFacts][];
}

function unpackAll<T>(packed: Record<string, string>, unpack: (text: string) => T): [string, T][] {
  return Object.entries(packed).flatMap(([id, text]): [string, T][] => {
    try {
      return [[id, unpack(text)]];
    } catch (error) {
      // One damaged entry must not hide the rest of the library.
      console.warn(`Skipped a damaged index entry: ${id}`, error);
      return [];
    }
  });
}

export function unpackShard(data: DocumentData): Shard {
  const shard = indexShardSchema.safeParse(data).data;
  return shard
    ? {
        titles: unpackAll(shard.titles, unpackTitle),
        files: unpackAll(shard.files, unpackFile),
        films: unpackAll(shard.films, unpackFilms).map(([id, list]) => [Number(id), list]),
        omdb: unpackAll(shard.omdb, unpackOmdb),
        albums: unpackAll(shard.albums, unpackAlbumCheck),
        trailers: unpackAll(shard.trailers, unpackTrailers),
      }
    : { titles: [], files: [], films: [], omdb: [], albums: [], trailers: [] };
}

/** The newest change the server has sent this device, and how many records there were. */
interface Progress {
  seconds: number;
  nanoseconds: number;
  records: number;
}

/**
 * Until the free downloads of December 2026 reset, at midnight Pacific time, an open app takes changes
 * at most every half hour. Each change to a record makes the server send all of it again to every open
 * app, and the first identification of a library changes nearly all records many times an hour. After
 * this moment nothing waits any more, and SLOW_UNTIL with all that uses it can go.
 */
export const SLOW_UNTIL = Date.parse("2027-01-01T08:00:00Z");
export const SLOW_WAIT = 30 * 60_000;
/** How long changes arrive at once after a person changed something here. */
const OWN_CHANGE = 60_000;

const followers = new Set<(isOwn: boolean) => void>();

/** Takes all changes now, for example when a step of the background work has ended. */
export function catchUp(): void {
  for (const follower of followers) follower(false);
}

/** Called when a person changes the index here, because they want to see it at once. */
export function expectOwnChange(): void {
  for (const follower of followers) follower(true);
}

const progressKey = (uid: string) => `vlm.index.${uid}`;

function readProgress(uid: string): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey(uid)) ?? "null") as Progress | null;
    return Number.isInteger(saved?.seconds) && Number.isInteger(saved?.nanoseconds) ? saved : null;
  } catch {
    return null;
  }
}

/**
 * Calls `onChange` with the library now and after every change, until the
 * returned function is called.
 */
export function openLibraryIndex(
  db: Firestore,
  uid: string,
  onChange: (index: LibraryIndex) => void,
  // The end-to-end tests compare two apps.
  slowUntil: number = __EMULATORS__ ? 0 : SLOW_UNTIL,
): () => void {
  const records = collection(db, libraryPath(uid, "index"));
  const shards = new Map<string, Shard>();
  let current: LibraryIndex = { ...EMPTY_INDEX, uid };
  let stop: (() => void) | null = null;
  let closed = false;
  /** How far this app is. Another tab may be further, and shares what is in localStorage. */
  let reached: Progress | null = null;
  let isOpening = true;
  let nextLook: ReturnType<typeof setTimeout> | null = null;
  let ownChangeUntil = 0;

  const publish = (change: Partial<LibraryIndex>) => {
    current = { ...current, ...change };
    onChange(current);
  };
  const merged = () => ({
    titles: new Map(
      [...shards.values()].flatMap((shard) => {
        // Both are in the same record.
        const omdb = new Map(shard.omdb);
        return shard.titles.map(([id, title]) => [id, withOmdb(title, omdb.get(id))] as const);
      }),
    ),
    files: new Map([...shards.values()].flatMap((shard) => shard.files)),
    films: new Map([...shards.values()].flatMap((shard) => shard.films)),
    omdb: new Map([...shards.values()].flatMap((shard) => shard.omdb)),
    albums: new Map([...shards.values()].flatMap((shard) => shard.albums)),
    trailers: new Map([...shards.values()].flatMap((shard) => shard.trailers)),
  });

  async function start() {
    const progress = readProgress(uid);
    if (progress) {
      const saved = await getDocsFromCache(records).catch(() => null);
      if (closed) return;
      // The device may have dropped some records to save space. Then read all of them again.
      if (saved && saved.size > 0 && saved.size >= progress.records) {
        for (const record of saved.docs) shards.set(record.id, unpackShard(record.data()));
        reached = progress;
        publish({ ready: true, ...merged() });
      }
    }

    // Progress is remembered here and not worked out from the saved records:
    // another part of the app may have saved one newer record but not the others.
    follow();
  }

  /** Stops listening for a while, unless that time is over or a person waits for a change. */
  function rest() {
    const now = Date.now();
    if (now >= slowUntil || now < ownChangeUntil) return;
    stop?.();
    stop = null;
    nextLook = setTimeout(follow, Math.min(SLOW_WAIT, slowUntil - now));
  }

  function follow() {
    if (nextLook) clearTimeout(nextLook);
    nextLook = null;
    let hasChanged = false;
    const wanted = reached
      ? query(records, where("updatedAt", ">", new Timestamp(reached.seconds, reached.nanoseconds)))
      : records;

    stop = onSnapshot(
      wanted,
      { includeMetadataChanges: true },
      (snapshot) => {
        const { fromCache, hasPendingWrites } = snapshot.metadata;
        const changes = snapshot.docChanges();
        for (const { type, doc } of changes) {
          if (type === "removed") shards.delete(doc.id);
          else shards.set(doc.id, unpackShard(doc.data()));
        }
        if (!fromCache && !hasPendingWrites && snapshot.size > 0) {
          const newest = snapshot.docs
            .map((doc) => doc.get("updatedAt") as unknown)
            .filter((value) => value instanceof Timestamp)
            .reduce((a, b) => (a.valueOf() > b.valueOf() ? a : b), new Timestamp(0, 0));
          const { seconds, nanoseconds } = newest;
          const next: Progress = { seconds, nanoseconds, records: shards.size };
          localStorage.setItem(progressKey(uid), JSON.stringify(next));
          reached = next;
        }
        const offline = fromCache && !navigator.onLine;
        const problem = offline ? "offline" : null;
        if (changes.length > 0 || !current.ready) {
          publish({ ready: current.ready || !fromCache || shards.size > 0, problem, ...merged() });
        } else if (problem !== current.problem) publish({ problem });
        hasChanged ||= changes.length > 0;
        if (!fromCache && !hasPendingWrites) {
          // What came while the app was closed does not count, so the next change still comes at once.
          if (hasChanged && !isOpening) rest();
          isOpening = false;
          hasChanged = false;
        }
      },
      (error) => {
        console.warn("The library is no longer updated", error);
        publish({ problem: error.code === "resource-exhausted" ? "limit" : "failed" });
      },
    );
  }

  const follower = (isOwn: boolean) => {
    if (isOwn) ownChangeUntil = Date.now() + OWN_CHANGE;
    if (nextLook) follow();
  };
  followers.add(follower);

  start().catch((error: unknown) => {
    console.warn("The library could not be read", error);
    publish({ problem: "failed" });
  });
  return () => {
    closed = true;
    followers.delete(follower);
    if (nextLook) clearTimeout(nextLook);
    stop?.();
  };
}

/** The library of the signed-in account. Use it once, and useLibrary elsewhere. */
export function useLibraryIndex(db: Firestore | null, uid: string | null): LibraryIndex {
  const [index, setIndex] = useState(EMPTY_INDEX);
  useEffect(() => {
    if (!db || !uid) return;
    const close = openLibraryIndex(db, uid, setIndex);
    return () => {
      close();
      setIndex(EMPTY_INDEX);
    };
  }, [db, uid]);
  return index;
}

/** Everything, whatever the limits of the profile. For managing the library, not for showing it. */
export const WholeLibraryContext = createContext<LibraryIndex>(EMPTY_INDEX);
export const useWholeLibrary = (): LibraryIndex => useContext(WholeLibraryContext);

/** What the profile may see. */
export const LibraryContext = createContext<LibraryIndex>(EMPTY_INDEX);

export const useLibrary = (): LibraryIndex => useContext(LibraryContext);
