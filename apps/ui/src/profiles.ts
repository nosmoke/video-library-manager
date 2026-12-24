/**
 * The people who use this library, and what each of them has marked and
 * watched. Everything here is stored below profiles/{id}, so that profiles
 * cannot mix.
 */
import {
  historyEntrySchema,
  libraryPath,
  marksOf,
  parseTargetKey,
  profileItemSchema,
  profileLimitsSchema,
  profileSchema,
  targetKey,
  watchKey,
  type HistoryEntry,
  type ItemTarget,
  type PlaybackReport,
  type Profile,
  type ProfileItems,
  type ProfileLimits,
  type Stop,
  type ViewableFile,
} from "@vlm/core";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  writeBatch,
  type Firestore,
  type FirestoreError,
  type WriteBatch,
} from "./metered.ts";
import { followRecords } from "./synced-records.ts";

export interface Library {
  db: Firestore;
  uid: string;
}
export interface ProfileRef extends Library {
  profileId: string;
}
export type NamedProfile = Profile & { id: string };

const profilesOf = ({ db, uid }: Library) => collection(db, libraryPath(uid, "profiles"));
const profileOf = (library: Library, id: string) => doc(profilesOf(library), id);
const itemsOf = ({ db, uid, profileId }: ProfileRef) =>
  collection(db, libraryPath(uid, "profiles", profileId, "items"));
const historyOf = ({ db, uid, profileId }: ProfileRef) =>
  collection(db, libraryPath(uid, "profiles", profileId, "history"));

export const PROFILE_COLORS = [
  "#5b8def",
  "#e0678f",
  "#4fb286",
  "#d9903d",
  "#9a7be0",
  "#3fa9c4",
] as const;

/** Reports the profiles, oldest first, and again after every change. */
export function followProfiles(
  library: Library,
  changed: (profiles: NamedProfile[]) => void,
  failed: (error: FirestoreError) => void,
): () => void {
  return onSnapshot(
    profilesOf(library),
    { includeMetadataChanges: true },
    (snapshot) => {
      // Offline and never loaded is not the same as having no profiles.
      if (snapshot.empty && snapshot.metadata.fromCache) return;
      const profiles = snapshot.docs.flatMap((record) => {
        const profile = profileSchema.safeParse(record.data());
        return profile.success ? [{ ...profile.data, id: record.id }] : [];
      });
      changed(profiles.toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)));
    },
    failed,
  );
}

/** Its ID is fixed, so that two devices starting at once make one profile. */
const FIRST_PROFILE = "first";

export async function createFirstProfile(library: Library, name: string): Promise<void> {
  await runTransaction(library.db, async (transaction) => {
    const ref = profileOf(library, FIRST_PROFILE);
    if ((await transaction.get(ref)).exists()) return;
    transaction.set(ref, newProfile(name, PROFILE_COLORS[0]));
  });
}

function newProfile(name: string, color: string): Profile {
  const now = Date.now();
  return profileSchema.parse({ name: name.trim(), color, createdAt: now, updatedAt: now });
}

/** Returns the ID at once. The promise is for the server, and waits while offline. */
export function createProfile(
  library: Library,
  profile: { name: string; color: string },
): { id: string; saved: Promise<void> } {
  const ref = doc(profilesOf(library));
  return { id: ref.id, saved: setDoc(ref, newProfile(profile.name, profile.color)) };
}

export function changeProfile(
  library: Library,
  id: string,
  change: { name?: string; color?: string },
): Promise<void> {
  const checked = profileSchema.pick({ name: true, color: true }).partial().parse(change);
  return setDoc(profileOf(library, id), { ...checked, updatedAt: Date.now() }, { merge: true });
}

/** Changes only the given parts of what a profile may see. */
export function changeLimits(
  library: Library,
  id: string,
  change: Partial<ProfileLimits>,
): Promise<void> {
  const checked = profileLimitsSchema.partial().parse(change);
  return updateDoc(profileOf(library, id), {
    ...Object.fromEntries(
      Object.keys(change).map((key) => [`limits.${key}`, checked[key as keyof ProfileLimits]]),
    ),
    updatedAt: Date.now(),
  });
}

/** Puts an item on one of a profile's two lists, or on neither. */
export function setVisibility(
  library: Library,
  id: string,
  { type, id: itemId }: ItemTarget,
  list: "show" | "hide" | null,
): Promise<void> {
  const target = { type, id: itemId };
  return updateDoc(profileOf(library, id), {
    "limits.alwaysShow": list === "show" ? arrayUnion(target) : arrayRemove(target),
    "limits.alwaysHide": list === "hide" ? arrayUnion(target) : arrayRemove(target),
    updatedAt: Date.now(),
  });
}

/** Firestore accepts at most 500 changes in one batch. */
const BATCH = 400;

/**
 * Deletes a profile with all its marks and history. The profile itself goes
 * last, so that it can be tried again after an interruption.
 */
export async function deleteProfile(profile: ProfileRef): Promise<void> {
  for (const records of [itemsOf(profile), historyOf(profile)]) {
    for (;;) {
      const some = await getDocs(query(records, limit(BATCH)));
      if (some.empty) break;
      const batch = writeBatch(profile.db);
      for (const record of some.docs) batch.delete(record.ref);
      await batch.commit();
    }
  }
  await writeBatch(profile.db).delete(profileOf(profile, profile.profileId)).commit();
}

/** Everything a profile has marked, by targetKey. */
export function followItems(
  profile: ProfileRef,
  changed: (items: ProfileItems) => void,
  failed: (error: FirestoreError) => void,
): () => void {
  return followRecords({
    records: itemsOf(profile),
    field: "syncedAt",
    progressKey: `vlm.items.${profile.uid}.${profile.profileId}`,
    parse: (data) => {
      const parsed = profileItemSchema.safeParse(data);
      return parsed.success ? parsed.data : null;
    },
    changed,
    failed,
  });
}

function mark(batch: WriteBatch, profile: ProfileRef, target: string, change: object): void {
  batch.set(
    doc(itemsOf(profile), target),
    { ...change, updatedAt: Date.now(), syncedAt: serverTimestamp() },
    { merge: true },
  );
}

/** Stars a title or puts it on the wishlist, or takes it off again. */
export function setMark(
  profile: ProfileRef,
  target: string,
  kind: "favoriteAt" | "wishlistAt",
  on: boolean,
): Promise<void> {
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, { [kind]: on ? Date.now() : null });
  return batch.commit();
}

const watchedChange = (keys: readonly string[], at: number | null) => ({
  watched: Object.fromEntries(keys.map((key) => [key, at ?? deleteField()])),
});

/** The history entry of something marked by hand. Marking it again changes the same one. */
const byHandId = (target: string, key: string) => `hand_${target}_${key}`;

/**
 * Marks one video as watched or unwatched by hand. This also adds it to the
 * history, or removes the entry that marking it had added; real viewings stay.
 */
export function setFileWatched(
  profile: ProfileRef,
  items: ProfileItems,
  file: ViewableFile,
  watched: boolean,
): Promise<void> {
  const { target, keys } = marksOf(file);
  const now = Date.now();
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, watchedChange(keys, watched ? now : null));
  // A mark from before the file was identified would keep it watched.
  const early = targetKey({ type: "file", id: file.id });
  if (!watched && target !== early && items.get(early)?.watched[watchKey({ type: "main" })])
    mark(batch, profile, early, watchedChange([watchKey({ type: "main" })], null));

  const history = doc(historyOf(profile), byHandId(target, keys[0]!));
  if (watched) {
    batch.set(history, {
      fileId: file.id,
      titleId: file.titleId,
      watchKey: keys[0]!,
      startedAt: now,
      watchedSeconds: null,
      completed: true,
      deviceId: null,
    } satisfies HistoryEntry);
  } else batch.delete(history);
  return batch.commit();
}

/**
 * Sets when many parts of one title were watched, such as a season; null means
 * unwatched. This leaves the history alone, where it would only push out what
 * was really watched.
 */
export function setWatchedTimes(
  profile: ProfileRef,
  target: string,
  times: Readonly<Record<string, number | null>>,
): Promise<void> {
  if (Object.keys(times).length === 0) return Promise.resolve();
  const batch = writeBatch(profile.db);
  const watched = Object.fromEntries(
    Object.entries(times).map(([key, at]) => [key, at ?? deleteField()]),
  );
  mark(batch, profile, target, { watched });
  return batch.commit();
}

/** Notes that a video was started, so that it is in the history whatever happens next. */
export function startViewing(
  profile: ProfileRef,
  file: ViewableFile,
  deviceId: string,
): { id: string; saved: Promise<void> } {
  const ref = doc(historyOf(profile));
  const entry: HistoryEntry = {
    fileId: file.id,
    titleId: file.titleId,
    watchKey: marksOf(file).keys[0]!,
    startedAt: Date.now(),
    watchedSeconds: 0,
    completed: false,
    deviceId,
  };
  return { id: ref.id, saved: setDoc(ref, entry) };
}

/** Forgets where a video was stopped, or says so again. */
export function setStop(
  profile: ProfileRef,
  items: ProfileItems,
  file: ViewableFile,
  stop: Stop | null,
): Promise<void> {
  const { target, keys } = marksOf(file);
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, { stopped: { [keys[0]!]: stop ?? deleteField() } });
  // One from before the file was identified would come back.
  const early = targetKey({ type: "file", id: file.id });
  if (!stop && target !== early && items.get(early)?.stopped[watchKey({ type: "main" })])
    mark(batch, profile, early, { stopped: { [watchKey({ type: "main" })]: deleteField() } });
  return batch.commit();
}

/**
 * Completes the entry when the player closes. `place` is where to go on another time; without one,
 * an earlier place stays, because a short look from the beginning should not lose it.
 */
export function endViewing(
  profile: ProfileRef,
  id: string,
  file: ViewableFile,
  report: PlaybackReport,
  completed: boolean,
  place: Pick<Stop, "seconds" | "durationSeconds"> | null = null,
): Promise<void> {
  const batch = writeBatch(profile.db);
  const watchedSeconds = Math.round(report.playedSeconds ?? report.openSeconds);
  batch.set(doc(historyOf(profile), id), { watchedSeconds, completed }, { merge: true });
  const { target, keys } = marksOf(file);
  const now = Date.now();
  if (completed)
    mark(batch, profile, target, {
      ...watchedChange(keys, now),
      stopped: { [keys[0]!]: deleteField() },
    });
  else if (place)
    mark(batch, profile, target, {
      stopped: { [keys[0]!]: { ...place, fileId: file.id, at: now } satisfies Stop },
    });
  return batch.commit();
}

export type NamedHistoryEntry = HistoryEntry & { id: string };

/** One page of the history, newest first. `next` is null at the end. */
export async function readHistory(
  profile: ProfileRef,
  after: number | null = null,
  count = 50,
): Promise<{ entries: NamedHistoryEntry[]; next: number | null }> {
  const page = await getDocs(
    query(
      historyOf(profile),
      orderBy("startedAt", "desc"),
      ...(after === null ? [] : [startAfter(after)]),
      limit(count),
    ),
  );
  const entries = page.docs.flatMap((record) => {
    const entry = historyEntrySchema.safeParse(record.data());
    return entry.success ? [{ ...entry.data, id: record.id }] : [];
  });
  const last: unknown = page.docs.at(-1)?.get("startedAt");
  return { entries, next: page.size === count && typeof last === "number" ? last : null };
}

/** Removes one viewing. Whether the video counts as watched does not change. */
export function deleteHistoryEntry(profile: ProfileRef, id: string): Promise<void> {
  return writeBatch(profile.db)
    .delete(doc(historyOf(profile), id))
    .commit();
}

/** Marked titles, the most recently marked first. */
export function markedTargets(
  items: ProfileItems,
  kind: "favoriteAt" | "wishlistAt",
): ItemTarget[] {
  return [...items]
    .filter(([, item]) => item[kind] !== null)
    .toSorted(([, a], [, b]) => b[kind]! - a[kind]!)
    .map(([key]) => parseTargetKey(key))
    .filter((target) => target !== null);
}
