/** Reads the whole library for a backup, and writes what planRestore found. */
import {
  BackupBuilder,
  INDEX_SHARDS,
  discShardOf,
  discShardSchema,
  fileSchema,
  ignoredMarksSchema,
  indexShardSchema,
  libraryPath,
  packFileEntry,
  packTitle,
  profileItemSchema,
  profileSchema,
  recordsToCompare,
  restoredEntry,
  sharedSettingsSchema,
  shardOf,
  titleSchema,
  unpackFile,
  type Backup,
  type CurrentLibrary,
  type FileEntry,
  type Profile,
  type ProfileItem,
  type RestorePlan,
  type TitleEntry,
} from "@vlm/core";
import { unpackShard } from "./library-index.ts";
import {
  Bytes,
  Timestamp,
  collection,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  where,
  type DocumentData,
  type DocumentSnapshot,
  type Transaction,
} from "./metered.ts";
import type { Store } from "./shared-settings.ts";

/** Called before each step with what it takes at most. Waits, or fails to stop the work. */
export type Gate = (need: { reads?: number; writes?: number; deletes?: number }) => Promise<void>;

/** Firestore answers from this device when there is no connection, and that may be old. */
export class OfflineError extends Error {}

const PAGE = 500;
const IDS_PER_QUERY = 30;

const at = ({ db, uid }: Store, ...segments: string[]) => doc(db, libraryPath(uid, ...segments));

async function readOne(store: Store, gate: Gate, ...segments: string[]) {
  await gate({ reads: 1 });
  const record = await getDoc(at(store, ...segments));
  if (record.metadata.fromCache) throw new OfflineError();
  return record.data();
}

/** Reads a collection in pages, so that a large one can wait for the next day in between. */
async function readEach(
  { db, uid }: Store,
  gate: Gate,
  segments: string[],
  each: (id: string, data: DocumentData) => void,
): Promise<void> {
  const records = collection(db, libraryPath(uid, ...segments));
  let last: DocumentSnapshot | null = null;
  for (;;) {
    await gate({ reads: PAGE });
    const page: { docs: DocumentSnapshot[]; size: number; metadata: { fromCache: boolean } } =
      await getDocs(
        query(records, orderBy(documentId()), ...(last ? [startAfter(last.id)] : []), limit(PAGE)),
      );
    if (page.metadata.fromCache) throw new OfflineError();
    for (const record of page.docs) each(record.id, record.data()!);
    if (page.size < PAGE) return;
    last = page.docs.at(-1)!;
  }
}

/** Without what only Firestore has: the times that it sets itself, and images. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, each]) => !(each instanceof Timestamp || each instanceof Bytes))
      .map(([key, each]) => [key, plain(each)]),
  );
}

/** Reads everything that a backup holds. `progress` gets the number of records so far. */
export async function readLibrary(
  store: Store,
  gate: Gate,
  progress: (records: number) => void,
): Promise<BackupBuilder> {
  const backup = new BackupBuilder();
  let count = 0;
  const all = async (segments: string[], add: (id: string, data: unknown) => void) => {
    await readEach(store, gate, segments, (id, data) => {
      add(id, plain(data));
      if (++count % 100 === 0) progress(count);
    });
  };
  backup.settings(plain(await readOne(store, gate, "settings", "shared")));
  backup.ignored(plain(await readOne(store, gate, "settings", "ignored")));
  const profiles: string[] = [];
  await all(["profiles"], (id, data) => {
    backup.profile(id, data);
    profiles.push(id);
  });
  for (const id of profiles)
    for (const kind of ["items", "history"] as const)
      await all(["profiles", id, kind], (key, data) => backup.profileRecord(id, kind, key, data));
  await all(["discs"], (_, data) => backup.discs(data));
  // Files before titles: what is identified meanwhile then has its title.
  for (const kind of ["roots", "files", "titles", "episodes"] as const)
    await all([kind], (id, data) => backup.record(kind, id, data));
  return backup;
}

/** What planRestore compares the backup with. Titles and files come from the index: 32 reads. */
export async function readCurrent(
  store: Store,
  gate: Gate,
  backup: Backup,
): Promise<CurrentLibrary> {
  const settings = await readOne(store, gate, "settings", "shared");
  const ignored = await readOne(store, gate, "settings", "ignored");
  const roots = new Set<string>();
  await readEach(store, gate, ["roots"], (id) => roots.add(id));
  const discs = new Map<string, string>();
  const answers = new Map<string, string>();
  const purchases = new Map<string, string>();
  await readEach(store, gate, ["discs"], (_, data) => {
    const shard = discShardSchema.safeParse(data).data;
    for (const [id, text] of Object.entries(shard?.discs ?? {})) discs.set(id, text);
    for (const [id, text] of Object.entries(shard?.answers ?? {})) answers.set(id, text);
    for (const [id, text] of Object.entries(shard?.purchases ?? {})) purchases.set(id, text);
  });
  const profiles = new Map<
    string,
    { profile: Profile; items: Map<string, ProfileItem>; history: Set<string> }
  >();
  await readEach(store, gate, ["profiles"], (id, data) => {
    const profile = profileSchema.safeParse(data).data;
    if (profile) profiles.set(id, { profile, items: new Map(), history: new Set() });
  });
  for (const [id, { items, history }] of profiles) {
    await readEach(store, gate, ["profiles", id, "items"], (key, data) => {
      const item = profileItemSchema.safeParse(data).data;
      if (item) items.set(key, item);
    });
    await readEach(store, gate, ["profiles", id, "history"], (key) => history.add(key));
  }

  // Not the library that the app shows, which can be older than the server's while the app starts.
  const titles = new Map<string, TitleEntry>();
  const files = new Map<string, FileEntry>();
  await readEach(store, gate, ["index"], (_, data) => {
    const shard = unpackShard(data);
    for (const [id, title] of shard.titles) titles.set(id, title);
    for (const [id, file] of shard.files) files.set(id, file);
  });

  const wanted = recordsToCompare(backup, { titles, files });
  const compared = { files: new Map(), titles: new Map() } as {
    files: Map<string, ReturnType<typeof fileSchema.parse>>;
    titles: Map<string, ReturnType<typeof titleSchema.parse>>;
  };
  const readThese = async (kind: "files" | "titles", take: (id: string, data: unknown) => void) => {
    const records = collection(store.db, libraryPath(store.uid, kind));
    for (let start = 0; start < wanted[kind].length; start += IDS_PER_QUERY) {
      const ids = wanted[kind].slice(start, start + IDS_PER_QUERY);
      await gate({ reads: ids.length });
      const found = await getDocs(query(records, where(documentId(), "in", ids)));
      if (found.metadata.fromCache) throw new OfflineError();
      for (const record of found.docs) take(record.id, record.data());
    }
  };
  await readThese("files", (id, data) => {
    const file = fileSchema.safeParse(data).data;
    if (file) compared.files.set(id, file);
  });
  await readThese("titles", (id, data) => {
    const title = titleSchema.safeParse(data).data;
    if (title) compared.titles.set(id, title);
  });
  return {
    titles,
    files,
    ignored: ignoredMarksSchema.safeParse(ignored ?? {}).data ?? ignoredMarksSchema.parse({}),
    settings: sharedSettingsSchema.safeParse(settings ?? {}).data ?? sharedSettingsSchema.parse({}),
    roots,
    discs,
    answers,
    purchases,
    profiles,
    compared,
  };
}

/** One transaction. Doing it twice does no harm, so it can be tried again. */
export interface Step {
  reads: number;
  writes: number;
  deletes: number;
  run: () => Promise<void>;
}

/** Firestore accepts 10 MB in one transaction, and long lists of episodes are large. */
const STEP_RECORDS = 200;
const STEP_SIZE = 3_000_000;

/** Splits into parts that fit in one transaction. */
export function inParts<T>(all: readonly T[], sizeOf: (one: T) => number): T[][] {
  const parts: T[][] = [];
  let size = 0;
  for (const one of all) {
    const own = sizeOf(one);
    const part = parts.at(-1);
    if (!part || part.length >= STEP_RECORDS || size + own > STEP_SIZE) {
      parts.push([one]);
      size = own;
    } else {
      part.push(one);
      size += own;
    }
  }
  return parts;
}

/** The parts of each index record, so that a step writes one of these and no more. */
function byShard<T>(all: Iterable<[string, T]>, sizeOf: (one: [string, T]) => number) {
  const shards = new Map<string, [string, T][]>();
  for (const one of all) shards.set(shardOf(one[0]), [...(shards.get(shardOf(one[0])) ?? []), one]);
  return [...shards].flatMap(([shard, own]) =>
    inParts(own, sizeOf).map((part) => ({ shard, part })),
  );
}

const jsonSize = (value: unknown) => JSON.stringify(value).length;

/**
 * The writes of a plan, in an order in which the library makes sense after each one: titles come
 * before the files that need them, and are removed last.
 */
export function restoreSteps(store: Store, plan: RestorePlan): Step[] {
  const steps: Step[] = [];
  const add = (
    cost: Partial<Omit<Step, "run">>,
    work: (transaction: Transaction) => Promise<void> | void,
  ) =>
    steps.push({
      reads: 0,
      writes: 0,
      deletes: 0,
      ...cost,
      // Not a batch, which would wait for a connection without saying so.
      run: () => runTransaction(store.db, async (transaction) => work(transaction)),
    });

  const first: [ref: ReturnType<typeof at>, data: object, merge: boolean][] = [];
  if (Object.keys(plan.settings).length > 0)
    first.push([at(store, "settings", "shared"), plan.settings, true]);
  const { files: marks, folders, kept, dismissed } = plan.ignored;
  const hasKept = Object.keys(kept).length > 0;
  const hasDismissed = Object.keys(dismissed).length > 0;
  if (Object.keys(marks).length > 0 || folders || hasKept || hasDismissed)
    first.push([
      at(store, "settings", "ignored"),
      // An empty map would replace all marks.
      {
        ...(Object.keys(marks).length > 0 && { files: marks }),
        ...(folders && { folders }),
        ...(hasKept && { kept }),
        ...(hasDismissed && { dismissed }),
      },
      true,
    ]);
  for (const [id, root] of plan.roots) first.push([at(store, "roots", id), root, false]);
  for (const [id, profile] of plan.profiles)
    first.push([at(store, "profiles", id), { ...profile, updatedAt: Date.now() }, true]);
  const discs = new Map<string, { discs: object; answers: object; purchases: object }>();
  for (const kind of ["discs", "answers", "purchases"] as const)
    for (const [id, text] of plan[kind]) {
      const shard = discs.get(discShardOf(id)) ?? { discs: {}, answers: {}, purchases: {} };
      discs.set(discShardOf(id), shard);
      Object.assign(shard[kind], { [id]: text });
    }
  for (const [shard, change] of discs) {
    const given = Object.entries(change).filter(([, all]) => Object.keys(all).length > 0);
    const data = { ...Object.fromEntries(given), updatedAt: serverTimestamp() };
    first.push([at(store, "discs", shard), data, true]);
  }
  for (const part of inParts(first, ([, data]) => jsonSize(data)))
    add({ writes: part.length }, (transaction) => {
      for (const [ref, data, merge] of part) transaction.set(ref, data, { merge });
    });

  for (const { shard, part } of byShard(plan.titles, ([, value]) => jsonSize(value))) {
    const withEpisodes = part.filter(([, { episodes }]) => episodes).length;
    const withVideos = part.filter(([, { title }]) => title.youtube?.listId).length;
    add({ writes: part.length + withEpisodes + withVideos + 1 }, (transaction) => {
      const titles: Record<string, string> = {};
      for (const [id, { title, episodes }] of part) {
        transaction.set(at(store, "titles", id), { ...title, updatedAt: Date.now() });
        if (episodes) transaction.set(at(store, "episodes", id), episodes);
        // YouTube's own data is not in a backup. An outdated list makes the app fetch it again.
        const listId = title.youtube?.listId;
        if (listId)
          transaction.set(at(store, "youtube", id), {
            id: listId,
            name: "YouTube",
            channel: "YouTube",
            videos: [],
            fetchedAt: 0,
            refreshAt: 0,
          });
        titles[id] = packTitle(title);
      }
      const change = { titles, updatedAt: serverTimestamp() };
      transaction.set(at(store, "index", shard), change, { merge: true });
    });
  }

  for (const { shard, part } of byShard(plan.files, ([, value]) => jsonSize(value)))
    add({ reads: 1, writes: part.length + 1 }, async (transaction) => {
      // A scan may have moved a file meanwhile, so its place comes from the index as it is now.
      const index = await transaction.get(at(store, "index", shard));
      const packed = indexShardSchema.safeParse(index.data()).data?.files ?? {};
      const files: Record<string, string> = {};
      for (const [id, change] of part) {
        const current = unpackOrNull(packed[id]);
        const entry = restoredEntry(change, current);
        if (!entry) continue;
        const now = { updatedAt: Date.now() };
        if (current)
          transaction.set(at(store, "files", id), { ...change.link, ...now }, { merge: true });
        else transaction.set(at(store, "files", id), { ...change.record, ...now });
        files[id] = packFileEntry(entry);
      }
      if (Object.keys(files).length > 0)
        transaction.set(index.ref, { files, updatedAt: serverTimestamp() }, { merge: true });
    });

  for (const part of inParts(plan.items, jsonSize))
    add({ writes: part.length }, (transaction) => {
      for (const { profileId, key, change } of part)
        transaction.set(
          at(store, "profiles", profileId, "items", key),
          { ...change, updatedAt: Date.now(), syncedAt: serverTimestamp() },
          { merge: true },
        );
    });
  for (const part of inParts(plan.history, jsonSize))
    add({ writes: part.length }, (transaction) => {
      for (const { profileId, id, entry } of part)
        transaction.set(at(store, "profiles", profileId, "history", id), entry);
    });

  for (const part of inParts(plan.removedTitles, () => 1))
    add(
      { reads: INDEX_SHARDS, writes: INDEX_SHARDS, deletes: 3 * part.length },
      async (transaction) => {
        // This may be a day later, and another video may have one of these titles now.
        const shards = await Promise.all(
          Array.from({ length: INDEX_SHARDS }, (_, shard) =>
            transaction.get(at(store, "index", String(shard).padStart(2, "0"))),
          ),
        );
        const used = new Set(
          shards.flatMap((shard) =>
            unpackShard(shard.data() ?? {}).files.map(([, { titleId }]) => titleId),
          ),
        );
        const changes = new Map<string, Record<string, unknown>>();
        for (const id of part) {
          if (used.has(id)) continue;
          for (const kind of ["titles", "episodes", "youtube", "pictures"])
            transaction.delete(at(store, kind, id));
          changes.set(shardOf(id), { ...changes.get(shardOf(id)), [id]: deleteField() });
        }
        for (const [shard, titles] of changes)
          transaction.set(
            at(store, "index", shard),
            { titles, updatedAt: serverTimestamp() },
            { merge: true },
          );
      },
    );
  return steps;
}

function unpackOrNull(text: string | undefined): FileEntry | null {
  if (text === undefined) return null;
  try {
    return unpackFile(text);
  } catch {
    return null;
  }
}
