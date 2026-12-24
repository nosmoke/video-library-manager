import { libraryPath, sharedSettingsSchema, type SharedSettings } from "@vlm/core";
import { useEffect, useState } from "react";
import { doc, getDoc, onRecord, setDoc, type Firestore } from "./metered.ts";

export interface Store {
  db: Firestore;
  uid: string;
}

export const DEFAULT_SHARED_SETTINGS: SharedSettings = sharedSettingsSchema.parse({});

export const settingsOf = ({ db, uid }: Store) => doc(db, libraryPath(uid, "settings", "shared"));

function parse(data: unknown): SharedSettings {
  const parsed = sharedSettingsSchema.safeParse(data ?? {});
  if (parsed.success) return parsed.data;
  console.warn("The shared settings are damaged and were ignored", parsed.error);
  return DEFAULT_SHARED_SETTINGS;
}

export const readSharedSettings = async (store: Store): Promise<SharedSettings> =>
  parse((await getDoc(settingsOf(store))).data());

/** Reports the settings that apply on every device, now and after each change. */
export const followSharedSettings = (
  store: Store,
  changed: (settings: SharedSettings) => void,
): (() => void) => onRecord(settingsOf(store), (record) => changed(parse(record.data())));

/** Changes only what is given. */
export function changeSharedSettings(store: Store, change: Partial<SharedSettings>): Promise<void> {
  const checked = sharedSettingsSchema.partial().parse(change);
  const given = Object.fromEntries(Object.keys(change).map((key) => [key, checked[key]]));
  return setDoc(settingsOf(store), given, { merge: true });
}

/** Null while loading. */
export function useSharedSettings(store: Store | null): SharedSettings | null {
  const [settings, setSettings] = useState<SharedSettings | null>(null);
  const { db, uid } = store ?? {};
  useEffect(() => {
    if (!db || !uid) return;
    return followSharedSettings({ db, uid }, setSettings);
  }, [db, uid]);
  return settings;
}
