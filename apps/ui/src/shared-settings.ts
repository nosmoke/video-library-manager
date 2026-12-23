import { libraryPath, sharedSettingsSchema, type SharedSettings } from "@vlm/core";
import { doc, onRecord, setDoc, type Firestore } from "./metered.ts";

export const DEFAULT_SHARED_SETTINGS: SharedSettings = sharedSettingsSchema.parse({});

const settingsOf = (db: Firestore, uid: string) => doc(db, libraryPath(uid, "settings", "shared"));

/** Reports the settings that apply on every device, now and after each change. */
export function followSharedSettings(
  db: Firestore,
  uid: string,
  changed: (settings: SharedSettings) => void,
): () => void {
  return onRecord(settingsOf(db, uid), (record) => {
    const parsed = sharedSettingsSchema.safeParse(record.data() ?? {});
    if (parsed.success) changed(parsed.data);
    else console.warn("The shared settings are damaged and were ignored", parsed.error);
  });
}

/** Changes only what is given. */
export function changeSharedSettings(
  db: Firestore,
  uid: string,
  change: Partial<SharedSettings>,
): Promise<void> {
  const checked = sharedSettingsSchema.partial().parse(change);
  const given = Object.fromEntries(Object.keys(change).map((key) => [key, checked[key]]));
  return setDoc(settingsOf(db, uid), given, { merge: true });
}
