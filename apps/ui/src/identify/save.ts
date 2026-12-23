/** Everything that identification and corrections write to the database. */
import {
  episodeListSchema,
  fileSchema,
  libraryPath,
  packFile,
  packTitle,
  refreshTitle,
  shardOf,
  titleSchema,
  withoutDetails,
  type EpisodeInfo,
  type FileLink,
  type Resolution,
  type Title,
  type TitleRefs,
  type TitleDetails,
  type Tracks,
  type VideoFile,
} from "@vlm/core";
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
}

const at = ({ db, uid }: Store, name: string, id: string) => doc(db, libraryPath(uid, name, id));

/** Collects the index entries of one transaction, to write each index record once. */
class IndexChanges {
  readonly #shards = new Map<
    string,
    Record<"titles" | "files", Record<string, string | FieldValue>>
  >();

  #in(id: string) {
    const shard = this.#shards.get(shardOf(id)) ?? { titles: {}, files: {} };
    this.#shards.set(shardOf(id), shard);
    return shard;
  }
  title(id: string, title: Title | null): void {
    this.#in(id).titles[id] = title ? packTitle(title) : deleteField();
  }
  file(id: string, file: VideoFile): void {
    this.#in(id).files[id] = packFile(file);
  }
  write(transaction: Transaction, store: Store): void {
    for (const [shard, { titles, files }] of this.#shards)
      transaction.set(
        at(store, "index", shard),
        {
          ...(Object.keys(titles).length > 0 ? { titles } : {}),
          ...(Object.keys(files).length > 0 ? { files } : {}),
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

export type Identified = Omit<Resolution, "details" | "links"> & {
  episodes: EpisodeInfo[] | null;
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
        transaction.set(at(store, "titles", snapshot.id), item.newTitle);
        index.title(snapshot.id, item.newTitle);
        if (item.episodes) writeEpisodes(transaction, store, snapshot.id, item.episodes, now);
      }
      index.write(transaction, store);
    });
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
        transaction.set(at(store, "titles", titleId), newTitle);
        index.title(titleId, newTitle);
        if (episodes) writeEpisodes(transaction, store, titleId, episodes, now);
      }
      index.write(transaction, store);
    });
  }
}

/** Removes a title that lost its last file, unless a profile has marked it. */
export async function removeIfUnused(store: Store, titleId: string): Promise<void> {
  const { db, uid } = store;
  const profiles = await getDocs(collection(db, libraryPath(uid, "profiles")));
  const marks = await Promise.all(
    profiles.docs.map((profile) =>
      getDoc(doc(db, libraryPath(uid, "profiles", profile.id, "items", `title_${titleId}`))),
    ),
  );
  if (marks.some((mark) => mark.exists())) return;
  await runTransaction(db, async (transaction) => {
    transaction.delete(at(store, "titles", titleId));
    transaction.delete(at(store, "episodes", titleId));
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

/** Titles whose content is due for a refresh. */
export async function titlesToRefresh(
  { db, uid }: Store,
  most: number,
  now = Date.now(),
): Promise<({ id: string } & TitleRefs)[]> {
  const titles = collection(db, libraryPath(uid, "titles"));
  let due = await getDocs(query(titles, where("tmdb.refreshAt", "<=", now), limit(most)));
  // Shows that only TVmaze has. The others are found by the first query.
  if (due.empty)
    due = await getDocs(query(titles, where("tvmaze.refreshAt", "<=", now), limit(most)));
  return due.docs.flatMap((record) => {
    const title = titleSchema.safeParse(record.data()).data;
    return title ? [{ id: record.id, tmdb: title.tmdb, tvmaze: title.tvmaze }] : [];
  });
}

/** `details` is null for a title that no source has now. */
export async function saveRefreshed(
  store: Store,
  fresh: { id: string; details: TitleDetails | null; episodes: EpisodeInfo[] | null }[],
  now = Date.now(),
): Promise<void> {
  await runTransaction(store.db, async (transaction) => {
    const records = await Promise.all(
      fresh.map(({ id }) => transaction.get(at(store, "titles", id))),
    );
    const index = new IndexChanges();
    for (const [i, { id, details, episodes }] of fresh.entries()) {
      const title = titleSchema.safeParse(records[i]!.data()).data;
      if (!title) continue;
      const next = details ? refreshTitle(title, details, now) : withoutDetails(title, now);
      transaction.set(at(store, "titles", id), next);
      if (packTitle(next) !== packTitle(title)) index.title(id, next);
      if (episodes) writeEpisodes(transaction, store, id, episodes, now);
      else if (!details) transaction.delete(at(store, "episodes", id));
    }
    index.write(transaction, store);
  });
}
