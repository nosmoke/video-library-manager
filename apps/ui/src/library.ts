import {
  FORMAT_VERSION,
  checkCompatibility,
  databaseMetaSchema,
  deviceSchema,
  type Platform,
} from "@vlm/core";
import { doc, getDoc, runTransaction, setDoc, type Firestore } from "firebase/firestore";

export type Connection =
  | { state: "ready"; databaseVersion: number }
  | { state: "update-app"; databaseVersion: number }
  | { state: "not-allowed" }
  | { state: "offline" }
  | { state: "failed"; message: string };

const codeOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";

/**
 * Opens the database for a signed-in account: checks that the account may use
 * it and that this app understands its format, and prepares an empty database.
 */
export async function connect(db: Firestore): Promise<Connection> {
  const metaRef = doc(db, "meta/database");
  try {
    const snapshot = await getDoc(metaRef);
    if (!snapshot.exists() && snapshot.metadata.fromCache) return { state: "offline" };

    let version = snapshot.exists()
      ? databaseMetaSchema.parse(snapshot.data()).formatVersion
      : null;

    if (version === null) {
      // Another device may be doing the same thing right now.
      version = await runTransaction(db, async (transaction) => {
        const current = await transaction.get(metaRef);
        if (current.exists()) return databaseMetaSchema.parse(current.data()).formatVersion;
        transaction.set(metaRef, { formatVersion: FORMAT_VERSION, updatedAt: Date.now() });
        return FORMAT_VERSION;
      });
    }

    switch (checkCompatibility(version)) {
      case "update-app":
        return { state: "update-app", databaseVersion: version };
      case "upgrade-database":
        // Format 1 is the first one. The version that adds format 2 adds the upgrade.
        return { state: "failed", message: `Database format ${version} cannot be upgraded.` };
      default:
        return { state: "ready", databaseVersion: version };
    }
  } catch (error) {
    const code = codeOf(error);
    if (code === "permission-denied") return { state: "not-allowed" };
    if (code === "unavailable") return { state: "offline" };
    return { state: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}

const ONE_DAY = 24 * 60 * 60 * 1000;

/** Records this app or browser, at most once a day to save writes. */
export async function registerDevice(
  db: Firestore,
  device: { id: string; name: string; platform: Platform; appVersion: string },
  now = Date.now(),
): Promise<void> {
  const ref = doc(db, "devices", device.id);
  const snapshot = await getDoc(ref);
  const known = snapshot.exists() ? deviceSchema.safeParse(snapshot.data()).data : undefined;
  if (known?.appVersion === device.appVersion && now - known.lastSeenAt < ONE_DAY) return;
  await setDoc(
    ref,
    {
      name: device.name,
      platform: device.platform,
      appVersion: device.appVersion,
      firstSeenAt: known?.firstSeenAt ?? now,
      lastSeenAt: now,
    },
    { merge: true },
  );
}

/** A random ID that stays with this installation or browser. */
export function deviceId(storage: Storage = localStorage): string {
  const key = "vlm.deviceId";
  let id = storage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    storage.setItem(key, id);
  }
  return id;
}
