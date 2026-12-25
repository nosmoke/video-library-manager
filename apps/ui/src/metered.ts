/**
 * Firestore, with everything counted against the free limits. Import database
 * functions from here and never from "firebase/firestore"; lint enforces it.
 * The counts follow https://firebase.google.com/docs/firestore/pricing.
 */
import { recordSize, type Usage } from "@vlm/core";
import * as firestore from "firebase/firestore";
import type {
  DocumentData,
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  FirestoreError,
  PartialWithFieldValue,
  Query,
  QuerySnapshot,
  SetOptions,
  SnapshotListenOptions,
  UpdateData,
  WithFieldValue,
} from "firebase/firestore";
import { usageMeter } from "./usage-meter.ts";

export {
  Bytes,
  Timestamp,
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  documentId,
  getDocFromCache,
  getDocsFromCache,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
} from "firebase/firestore";
export type * from "firebase/firestore";

const sizeOf = (snapshot: DocumentSnapshot): number =>
  snapshot.exists() ? recordSize(snapshot.ref.path, snapshot.data()) : 0;

/** A record that does not exist still costs a read. */
function received(snapshots: DocumentSnapshot[], quiet = false): void {
  const downloadedBytes = snapshots.reduce((sum, snapshot) => sum + sizeOf(snapshot), 0);
  usageMeter.record({ reads: Math.max(1, snapshots.length), downloadedBytes }, quiet);
}

export async function getDoc<T extends DocumentData>(
  ref: DocumentReference<T>,
): Promise<DocumentSnapshot<T>> {
  const snapshot = await firestore.getDoc(ref);
  if (!snapshot.metadata.fromCache) received([snapshot]);
  return snapshot;
}

export async function getDocs<T extends DocumentData>(query: Query<T>): Promise<QuerySnapshot<T>> {
  const snapshot = await firestore.getDocs(query);
  if (!snapshot.metadata.fromCache) received(snapshot.docs);
  return snapshot;
}

/** How many records a query finds. Google charges one read for each 1,000 of them. */
export async function countRecords(query: Query): Promise<number> {
  const { count } = (await firestore.getCountFromServer(query)).data();
  usageMeter.record({ reads: Math.max(1, Math.ceil(count / 1000)) });
  return count;
}

export function setDoc<T extends DocumentData>(
  ref: DocumentReference<T>,
  data: PartialWithFieldValue<T>,
  options: SetOptions = {},
): Promise<void> {
  usageMeter.record({ writes: 1 });
  return firestore.setDoc(ref, data, options);
}

export function updateDoc<T extends DocumentData>(
  ref: DocumentReference<T>,
  data: UpdateData<T>,
): Promise<void> {
  usageMeter.record({ writes: 1 });
  return firestore.updateDoc(ref, data);
}

export function deleteDoc(ref: DocumentReference): Promise<void> {
  usageMeter.record({ deletes: 1 });
  return firestore.deleteDoc(ref);
}

/** The part of a batch or a transaction that writes. */
class Writer {
  writes = 0;
  deletes = 0;
  /** Both have the same writing methods, but TypeScript cannot call a union of overloads. */
  private readonly writer: firestore.WriteBatch;
  constructor(writer: firestore.WriteBatch | firestore.Transaction) {
    this.writer = writer as firestore.WriteBatch;
  }

  set<T extends DocumentData>(
    ref: DocumentReference<T>,
    data: PartialWithFieldValue<T>,
    options: SetOptions = {},
  ): this {
    this.writes++;
    this.writer.set(ref, data as WithFieldValue<T>, options);
    return this;
  }

  update<T extends DocumentData>(ref: DocumentReference<T>, data: UpdateData<T>): this {
    this.writes++;
    this.writer.update(ref, data);
    return this;
  }

  delete(ref: DocumentReference): this {
    this.deletes++;
    this.writer.delete(ref);
    return this;
  }

  protected count(): void {
    const { writes, deletes } = this;
    if (writes + deletes > 0) usageMeter.record({ writes, deletes });
  }
}

export class WriteBatch extends Writer {
  private readonly batch: firestore.WriteBatch;
  constructor(batch: firestore.WriteBatch) {
    super(batch);
    this.batch = batch;
  }

  /** Resolves when the server has the batch, so it waits while offline. */
  commit(): Promise<void> {
    this.count();
    return this.batch.commit();
  }
}

export function writeBatch(db: Firestore): WriteBatch {
  return new WriteBatch(firestore.writeBatch(db));
}

export class Transaction extends Writer {
  private readonly transaction: firestore.Transaction;
  constructor(transaction: firestore.Transaction) {
    super(transaction);
    this.transaction = transaction;
  }

  async get<T extends DocumentData>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
    const snapshot = await this.transaction.get(ref);
    received([snapshot]);
    return snapshot;
  }

  finished(): void {
    this.count();
  }
}

export async function runTransaction<Result>(
  db: Firestore,
  work: (transaction: Transaction) => Promise<Result>,
): Promise<Result> {
  let last: Transaction | undefined;
  const result = await firestore.runTransaction(db, (inner) => {
    last = new Transaction(inner);
    return work(last);
  });
  // An attempt that failed wrote nothing, but its reads are counted in get().
  last?.finished();
  return result;
}

/** After this long without a connection, a listener is charged like a new query. */
const LISTENER_KEPT = 30 * 60_000;

/** Counts what one listener receives. Exported for the tests. */
export function listenerCounter(quiet: boolean, now: () => number = Date.now) {
  let synced = false;
  let offlineSince: number | null = null;
  return (fromCache: boolean, all: () => DocumentSnapshot[], changed: () => DocumentSnapshot[]) => {
    if (fromCache) {
      if (synced) offlineSince ??= now();
      return;
    }
    if (offlineSince !== null && now() - offlineSince > LISTENER_KEPT) synced = false;
    offlineSince = null;
    // The first answer may be cheaper when the listener continues an earlier one. That is not
    // visible here, so this counts too much rather than too little.
    const snapshots = synced ? changed() : all();
    if (!synced || snapshots.length > 0) received(snapshots, quiet);
    synced = true;
  };
}

function listen<T extends DocumentData>(
  query: Query<T>,
  options: SnapshotListenOptions,
  next: (snapshot: QuerySnapshot<T>) => void,
  failed: (error: FirestoreError) => void,
  quiet: boolean,
): () => void {
  const count = listenerCounter(quiet);
  let first = true;
  return firestore.onSnapshot(
    query,
    // Needed to see when the answer comes from the server.
    { includeMetadataChanges: true },
    (snapshot) => {
      const changes = snapshot.docChanges();
      count(
        snapshot.metadata.fromCache,
        () => snapshot.docs,
        // A change made here arrives twice: at once, and, as a read, when the server has it.
        () =>
          snapshot
            .docChanges({ includeMetadataChanges: true })
            .filter(({ type, doc }) => type !== "removed" && !doc.metadata.hasPendingWrites)
            .map(({ doc }) => doc),
      );
      if (first || changes.length > 0 || options.includeMetadataChanges) next(snapshot);
      first = false;
    },
    failed,
  );
}

const report = (error: FirestoreError) => console.error("A database listener stopped", error);

/** Listens to a query. For a single record, use onRecord. */
export function onSnapshot<T extends DocumentData>(
  query: Query<T>,
  options: SnapshotListenOptions,
  next: (snapshot: QuerySnapshot<T>) => void,
  failed: (error: FirestoreError) => void = report,
): () => void {
  return listen(query, options, next, failed, false);
}

/** Listens to one record. */
export function onRecord<T extends DocumentData>(
  ref: DocumentReference<T>,
  next: (snapshot: DocumentSnapshot<T>) => void,
  failed: (error: FirestoreError) => void = report,
): () => void {
  const count = listenerCounter(false);
  let shown: string | null = null;
  let counted: string | null = null;
  return firestore.onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snapshot) => {
      const data = JSON.stringify(snapshot.data() ?? null);
      count(
        snapshot.metadata.fromCache,
        () => [snapshot],
        () => (data === counted || snapshot.metadata.hasPendingWrites ? [] : [snapshot]),
      );
      if (!snapshot.metadata.hasPendingWrites) counted = data;
      if (data !== shown) next(snapshot);
      shown = data;
    },
    failed,
  );
}

/** Only for usage-meter.ts, which counts these itself. */
export function sendUsage(db: Firestore, id: string, usage: Usage): Promise<void> {
  return firestore.setDoc(firestore.doc(db, "usage", id), usage);
}

/** Only for usage-meter.ts. */
export function watchUsage(
  db: Firestore,
  fromDay: string,
  next: (records: DocumentData[]) => void,
): () => void {
  const days = firestore.query(
    firestore.collection(db, "usage"),
    firestore.where("day", ">=", fromDay),
  );
  const update = (snapshot: QuerySnapshot) => next(snapshot.docs.map((record) => record.data()));
  return listen(days, {}, update, (error) => console.warn("Usage is not visible", error), true);
}
