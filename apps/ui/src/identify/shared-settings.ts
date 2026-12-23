import { libraryPath, sharedSettingsSchema, type SharedSettings } from "@vlm/core";
import { useEffect, useState } from "react";
import { doc, getDoc, onRecord, setDoc, type Firestore } from "../metered.ts";
import type { Store } from "./save.ts";

const settingsRef = (db: Firestore, uid: string) => doc(db, libraryPath(uid, "settings", "shared"));
const parse = (data: unknown): SharedSettings => {
  const parsed = sharedSettingsSchema.safeParse(data ?? {});
  return parsed.success ? parsed.data : sharedSettingsSchema.parse({});
};

export const readSharedSettings = async ({ db, uid }: Store): Promise<SharedSettings> =>
  parse((await getDoc(settingsRef(db, uid))).data());

export const changeSharedSettings = (
  { db, uid }: Store,
  change: Partial<SharedSettings>,
): Promise<void> => setDoc(settingsRef(db, uid), change, { merge: true });

/** Null while loading. */
export function useSharedSettings(store: Store | null): SharedSettings | null {
  const [settings, setSettings] = useState<SharedSettings | null>(null);
  const { db, uid } = store ?? {};
  useEffect(() => {
    if (!db || !uid) return;
    return onRecord(settingsRef(db, uid), (record) => setSettings(parse(record.data())));
  }, [db, uid]);
  return settings;
}
