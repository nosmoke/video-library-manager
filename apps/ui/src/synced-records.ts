/**
 * Follows a whole collection without reading it again at every start: it takes
 * the records saved on this device, and asks the server only for newer ones.
 * Every write must set `field` to serverTimestamp(), and records are emptied
 * rather than deleted, because a deletion would go unnoticed.
 */
import {
  Timestamp,
  getDocFromCache,
  getDocsFromCache,
  onSnapshot,
  query,
  where,
  type CollectionReference,
  type DocumentData,
  type FirestoreError,
} from "./metered.ts";

/** The newest change the server has sent this device, and how many records there were. */
interface Progress {
  seconds: number;
  nanoseconds: number;
  records: number;
}

function readProgress(key: string): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Progress | null;
    const numbers = [saved?.seconds, saved?.nanoseconds, saved?.records];
    return numbers.every(Number.isInteger) ? saved : null;
  } catch {
    return null;
  }
}

/** Calls `changed` with every record now and after each change, until stopped. */
export function followRecords<T>(options: {
  records: CollectionReference;
  field: string;
  /** Where this device remembers how far it got. */
  progressKey: string;
  /** Null leaves a damaged record out. */
  parse: (data: DocumentData) => T | null;
  changed: (all: ReadonlyMap<string, T>) => void;
  failed: (error: FirestoreError) => void;
}): () => void {
  const { records, field, progressKey, parse, changed, failed } = options;
  const all = new Map<string, T>();
  /** Every record, damaged ones too, to notice when the device dropped some. */
  const seen = new Set<string>();
  let stop = () => {};
  let closed = false;

  const take = (id: string, data: DocumentData | undefined) => {
    const value = data ? parse(data) : null;
    if (data) seen.add(id);
    else seen.delete(id);
    if (value === null) all.delete(id);
    else all.set(id, value);
  };

  async function start() {
    const progress = readProgress(progressKey);
    let since: Timestamp | null = null;
    if (progress) {
      const saved = await getDocsFromCache(records).catch(() => null);
      if (closed) return;
      // The device may have dropped some records to save space. Then read all of them again.
      if (saved && saved.size >= progress.records) {
        for (const record of saved.docs) take(record.id, record.data());
        since = new Timestamp(progress.seconds, progress.nanoseconds);
        changed(new Map(all));
      }
    }

    let first = since === null;
    stop = onSnapshot(
      since ? query(records, where(field, ">", since)) : records,
      { includeMetadataChanges: true },
      (snapshot) => {
        const { fromCache, hasPendingWrites } = snapshot.metadata;
        const changes = snapshot.docChanges();
        for (const { type, doc } of changes) {
          if (type !== "removed") take(doc.id, doc.data());
          else {
            // The server refused a change made here, so the record is its older self again.
            getDocFromCache(doc.ref)
              .catch(() => null)
              .then((older) => {
                if (closed) return;
                take(doc.id, older?.data());
                changed(new Map(all));
              })
              .catch(console.error);
          }
        }
        if (!fromCache && !hasPendingWrites && snapshot.size > 0) {
          const newest = snapshot.docs
            .map((doc) => doc.get(field) as unknown)
            .filter((value) => value instanceof Timestamp)
            .reduce((a, b) => (a.valueOf() > b.valueOf() ? a : b), since ?? new Timestamp(0, 0));
          const { seconds, nanoseconds } = newest;
          const next: Progress = { seconds, nanoseconds, records: seen.size };
          localStorage.setItem(progressKey, JSON.stringify(next));
        }
        // An empty answer from this device does not mean that there is nothing.
        if (changes.length > 0 || (first && !fromCache)) {
          first = false;
          changed(new Map(all));
        }
      },
      failed,
    );
  }

  start().catch((error: unknown) => failed(error as FirestoreError));
  return () => {
    closed = true;
    stop();
  };
}
