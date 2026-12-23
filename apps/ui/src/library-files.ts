/** Writes the results of a scan. Each record goes together with its compact index entry. */
import {
  fileSchema,
  libraryPath,
  packFileEntry,
  shardOf,
  type Change,
  type Content,
  type FileEntry,
  type VideoFile,
} from "@vlm/core";
import {
  collection,
  deleteField,
  doc,
  documentId,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from "./metered.ts";

/** Firestore accepts this many values in one `in` filter. */
const IDS_PER_QUERY = 30;

type Files = ReadonlyMap<string, FileEntry>;

export interface FileWriter {
  /** Reads what the database holds for these files. Costs one read for each. */
  loadContents(ids: string[]): Promise<Map<string, Content>>;
  /** Resolves when the server has everything. */
  save(changes: Change[], library: Files): Promise<void>;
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
    status: "present",
    updatedAt: now,
  };
  if (change.kind === "added") {
    record.addedAt = now;
    const file = fileSchema.parse(record);
    return { record, entry: { ...file, missing: false } };
  }
  if (!before) return null;
  return {
    record,
    entry: {
      ...before,
      rootId,
      path,
      missing: false,
      durationSeconds: facts.durationSeconds ?? (keep ? before.durationSeconds : null),
      height: facts.height ?? (keep ? before.height : null),
    },
  };
}

export function fileWriter(db: Firestore, uid: string): FileWriter {
  const at = (...segments: string[]) => doc(db, libraryPath(uid, ...segments));
  /** Adds index changes to a batch: one write for each index record involved. */
  function addIndex(batch: ReturnType<typeof writeBatch>, entries: Map<string, unknown>) {
    const shards = new Map<string, Record<string, unknown>>();
    for (const [id, packed] of entries) {
      const shard = shardOf(id);
      shards.set(shard, { ...shards.get(shard), [id]: packed });
    }
    for (const [shard, files] of shards)
      batch.set(at("index", shard), { files, updatedAt: serverTimestamp() }, { merge: true });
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

    async save(changes, library) {
      const batch = writeBatch(db);
      const entries = new Map<string, string>();
      const now = Date.now();
      for (const change of changes) {
        const result = applyChange(change, library.get(change.id), now);
        if (!result) continue;
        batch.set(at("files", change.id), result.record, { merge: true });
        entries.set(change.id, packFileEntry(result.entry));
      }
      addIndex(batch, entries);
      await batch.commit();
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
          setDoc(at("roots", id), { lastScanAt: now, updatedAt: now }, { merge: true }),
        ),
      );
    },
  };
}
