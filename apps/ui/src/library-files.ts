/** Writes the results of a scan. Each record goes together with its compact index entry. */
import {
  fileEntry,
  checkChange,
  fileSchema,
  indexShardSchema,
  libraryPath,
  packFileEntry,
  shardOf,
  shortTracks,
  unpackFile,
  type Change,
  type Content,
  type FileEntry,
  type Listed,
  type Tracks,
  type Outcome,
  type VideoFile,
} from "@vlm/core";
import {
  collection,
  deleteField,
  doc,
  documentId,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type Transaction,
} from "./metered.ts";

/** Firestore accepts this many values in one `in` filter. */
const IDS_PER_QUERY = 30;

type Files = ReadonlyMap<string, FileEntry>;

export interface FileWriter {
  /** Reads what the database holds for these files. Costs one read for each. */
  loadContents(ids: string[]): Promise<Map<string, Content>>;
  /**
   * Resolves when the server has everything, with the outcome for each file ID.
   * `planned` is the library that the changes were worked out from. Fails when
   * the server cannot be reached.
   */
  save(changes: Change[], planned: Files): Promise<Map<string, Outcome>>;
  /** Saves audio tracks and subtitles. Fails without a connection. */
  saveTracks(tracks: ReadonlyMap<string, Tracks>): Promise<void>;
  /**
   * Adds the dates and sizes of files to one index record, where they are not in it yet. The records of the
   * files have them already.
   */
  saveListed(shard: string, listed: ReadonlyMap<string, Listed>): Promise<void>;
  remove(ids: string[], library: Files): Promise<void>;
  markScanned(rootIds: string[]): Promise<void>;
}

/** The record and index entry after a change. Identification is left as it is. */
export function applyChange(
  change: Change,
  before: FileEntry | undefined,
  now: number,
): { record: Partial<VideoFile>; entry: FileEntry } | null {
  if (change.kind === "missing") {
    if (!before) return null;
    return { record: { status: "missing", updatedAt: now }, entry: { ...before, missing: true } };
  }
  const { rootId, path, facts } = change;
  // Windows may fail to read these from a video it could read before.
  const keep = change.kind === "updated" && !change.replaced;
  const media = Object.fromEntries(
    Object.entries({
      durationSeconds: facts.durationSeconds,
      width: facts.width,
      height: facts.height,
    }).filter(([, value]) => value !== null || !keep),
  );
  const record: Partial<VideoFile> = {
    rootId,
    path,
    size: facts.size,
    modifiedAt: facts.modifiedAt,
    fingerprint: facts.fingerprint,
    ...media,
    ...change.tracks,
    status: "present",
    updatedAt: now,
  };
  if (change.kind === "added") {
    record.addedAt = now;
    return { record, entry: fileEntry(fileSchema.parse(record)) };
  }
  if (!before) return null;
  return {
    record,
    entry: {
      ...before,
      ...(change.tracks && shortTracks(change.tracks)),
      rootId,
      path,
      modifiedAt: facts.modifiedAt,
      size: facts.size,
      missing: false,
      durationSeconds: facts.durationSeconds ?? (keep ? before.durationSeconds : null),
      height: facts.height ?? (keep ? before.height : null),
    },
  };
}

/** A damaged entry counts as unchanged, so that saving repairs it. */
function unpacked(text: string | undefined, planned: FileEntry | undefined) {
  if (text === undefined) return undefined;
  try {
    return unpackFile(text);
  } catch {
    return planned;
  }
}

export function fileWriter(db: Firestore, uid: string): FileWriter {
  const at = (...segments: string[]) => doc(db, libraryPath(uid, ...segments));
  /** Adds index changes to a batch: one write for each index record involved. */
  function addIndex(
    batch: Pick<Transaction | ReturnType<typeof writeBatch>, "set">,
    entries: Map<string, unknown>,
  ) {
    const shards = new Map<string, Record<string, unknown>>();
    for (const [id, packed] of entries) {
      const shard = shardOf(id);
      shards.set(shard, { ...shards.get(shard), [id]: packed });
    }
    for (const [shard, files] of shards)
      batch.set(at("index", shard), { files, updatedAt: serverTimestamp() }, { merge: true });
  }

  /** The packed entries of the index records that hold these files. */
  async function readIndex(transaction: Transaction, ids: string[]) {
    const records = await Promise.all(
      [...new Set(ids.map(shardOf))].map((shard) => transaction.get(at("index", shard))),
    );
    const files = records.map((record) => indexShardSchema.safeParse(record.data()).data?.files);
    return Object.assign({}, ...files) as Record<string, string | undefined>;
  }

  return {
    async loadContents(ids) {
      const contents = new Map<string, Content>();
      const files = collection(db, libraryPath(uid, "files"));
      for (let start = 0; start < ids.length; start += IDS_PER_QUERY) {
        const some = ids.slice(start, start + IDS_PER_QUERY);
        const found = await getDocs(query(files, where(documentId(), "in", some)));
        for (const record of found.docs) {
          const file = fileSchema.safeParse(record.data()).data;
          if (file) contents.set(record.id, { size: file.size, fingerprint: file.fingerprint });
        }
      }
      return contents;
    },

    // An index entry also holds what the video was identified as. Another PC may
    // have written that, or moved the file, since this one last heard from the
    // server. So the entries are read again here, which costs one read for each
    // index record and not for each file.
    save(changes, planned) {
      return runTransaction(db, async (transaction) => {
        const packed = await readIndex(
          transaction,
          changes.map(({ id }) => id),
        );
        const outcomes = new Map<string, Outcome>();
        const entries = new Map<string, string>();
        const now = Date.now();
        for (const change of changes) {
          const before = planned.get(change.id);
          const current = unpacked(packed[change.id], before);
          const outcome = checkChange(change, before, current);
          outcomes.set(change.id, outcome);
          const result = outcome === "saved" && applyChange(change, current, now);
          if (!result) continue;
          transaction.set(at("files", change.id), result.record, { merge: true });
          entries.set(change.id, packFileEntry(result.entry));
        }
        addIndex(transaction, entries);
        return outcomes;
      });
    },

    saveTracks(tracks) {
      return runTransaction(db, async (transaction) => {
        const packed = await readIndex(transaction, [...tracks.keys()]);
        const entries = new Map<string, string>();
        for (const [id, found] of tracks) {
          if (!packed[id]) continue;
          const entry = { ...unpackFile(packed[id]), ...shortTracks(found) };
          transaction.set(
            at("files", id),
            { audio: found.audio, subtitles: found.subtitles, updatedAt: Date.now() },
            { merge: true },
          );
          entries.set(id, packFileEntry(entry));
        }
        addIndex(transaction, entries);
      });
    },

    saveListed(shard, listed) {
      return runTransaction(db, async (transaction) => {
        const record = await transaction.get(at("index", shard));
        const packed = indexShardSchema.safeParse(record.data()).data?.files ?? {};
        const entries = new Map<string, string>();
        for (const [id, { modifiedAt, size }] of listed) {
          const entry = unpacked(packed[id], undefined);
          if (!entry || (entry.modifiedAt !== null && entry.size !== null)) continue;
          // What another PC has saved since is left alone.
          const added = { modifiedAt: entry.modifiedAt ?? modifiedAt, size: entry.size ?? size };
          entries.set(id, packFileEntry({ ...entry, ...added }));
        }
        addIndex(transaction, entries);
      });
    },

    async remove(ids, library) {
      const batch = writeBatch(db);
      for (const id of ids) {
        batch.delete(at("files", id));
        if (library.get(id)?.hasThumbnail) batch.delete(at("thumbnails", id));
      }
      addIndex(batch, new Map(ids.map((id) => [id, deleteField()])));
      await batch.commit();
    },

    async markScanned(rootIds) {
      const now = Date.now();
      await Promise.all(
        rootIds.map((id) =>
          // Not setDoc, which would bring back a folder that another PC has just removed.
          updateDoc(at("roots", id), { lastScanAt: now, updatedAt: now }).catch((error: unknown) =>
            console.warn("The time of the scan was not saved", error),
          ),
        ),
      );
    },
  };
}
