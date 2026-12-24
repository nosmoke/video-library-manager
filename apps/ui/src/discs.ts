/** The discs from DVD Profiler, as the database holds them. disc-collection.ts explains them. */
import {
  discShardOf,
  discShardSchema,
  libraryPath,
  packAnswer,
  unpackAnswer,
  unpackDisc,
  type DiscCollection,
  type DiscGroup,
  type DiscTitle,
} from "@vlm/core";
import { createContext, useContext, useEffect, useState } from "react";
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  writeBatch,
  type FieldValue,
  type Firestore,
} from "./metered.ts";
import { followRecords } from "./synced-records.ts";

export interface Discs {
  /** Whatever the profile may see. Null while loading. */
  collection: DiscCollection | null;
  /** What the profile may see. Null while loading. */
  groups: DiscGroup[] | null;
}

export const DiscsContext = createContext<Discs>({ collection: null, groups: null });
export const useDiscs = (): Discs => useContext(DiscsContext);

function unpackAll<T>(packed: Record<string, string>, unpack: (text: string) => T): [string, T][] {
  return Object.entries(packed).flatMap(([id, text]): [string, T][] => {
    try {
      return [[id, unpack(text)]];
    } catch (error) {
      console.warn(`Skipped a damaged disc: ${id}`, error);
      return [];
    }
  });
}

/** All discs of the signed-in account. Use it once, and useDiscs elsewhere. */
export function useDiscCollection(db: Firestore | null, uid: string | null): DiscCollection | null {
  const [found, setFound] = useState<DiscCollection | null>(null);
  useEffect(() => {
    if (!db || !uid) return;
    const stop = followRecords({
      records: collection(db, libraryPath(uid, "discs")),
      field: "updatedAt",
      progressKey: `vlm.discs.${uid}`,
      parse: (data) => {
        const shard = discShardSchema.safeParse(data).data;
        return shard
          ? {
              discs: unpackAll(shard.discs, unpackDisc),
              answers: unpackAll(shard.answers, unpackAnswer),
            }
          : null;
      },
      changed: (all) => {
        const shards = [...all.values()];
        setFound({
          discs: new Map(shards.flatMap(({ discs }) => discs)),
          answers: new Map(shards.flatMap(({ answers }) => answers)),
        });
      },
      failed: (error) => console.warn("The discs are no longer updated", error),
    });
    return () => {
      stop();
      setFound(null);
    };
  }, [db, uid]);
  return found;
}

interface Store {
  db: Firestore;
  uid: string;
}
const recordOf = ({ db, uid }: Store, shard: string) => doc(db, libraryPath(uid, "discs", shard));

/** Saves what discChanges found, with at most one write for each record. */
export async function saveDiscs(
  store: Store,
  changes: ReadonlyMap<string, string | null>,
): Promise<void> {
  const shards = new Map<string, Record<string, string | FieldValue>>();
  for (const [id, packed] of changes) {
    const shard = discShardOf(id);
    shards.set(shard, { ...shards.get(shard), [id]: packed ?? deleteField() });
  }
  if (shards.size === 0) return;
  const batch = writeBatch(store.db);
  for (const [shard, discs] of shards) {
    batch.set(recordOf(store, shard), { discs, updatedAt: serverTimestamp() }, { merge: true });
  }
  await batch.commit();
}

/** What a person says is on a disc. Null takes it back, so that the app's own finding counts. */
export function saveAnswer(
  store: Store,
  id: string,
  titles: readonly DiscTitle[] | null,
): Promise<void> {
  const answers = { [id]: titles ? packAnswer(titles) : deleteField() };
  return setDoc(
    recordOf(store, discShardOf(id)),
    { answers, updatedAt: serverTimestamp() },
    { merge: true },
  );
}
