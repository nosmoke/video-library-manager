/**
 * The people who use this library, and what each of them has marked and
 * watched. Everything here is stored below profiles/{id}, so that profiles
 * cannot mix.
 */
import {
  copyKey,
  hasOwnVideo,
  historyEntrySchema,
  libraryPath,
  marksOf,
  parseTargetKey,
  profileItemSchema,
  profileLimitsSchema,
  profileSchema,
  stopKey,
  targetKey,
  THUMB_RATINGS,
  watchKey,
  type CategoryId,
  type EpisodeMark,
  type HistoryEntry,
  type ItemTarget,
  type PlaybackReport,
  type Profile,
  type ProfileItems,
  type ProfileLimits,
  type Span,
  type Stop,
  type Thumb,
  type UnclearCopy,
  type ViewableFile,
  type WatchedChange,
} from "@vlm/core";
import {
  arrayRemove,
  arrayUnion,
  collection,
  countRecords,
  deleteField,
  doc,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type FirestoreError,
  type QuerySnapshot,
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

function newProfile(name: string, color: string, animal: string | null = null): Profile {
  const now = Date.now();
  return profileSchema.parse({ name: name.trim(), color, animal, createdAt: now, updatedAt: now });
}

/** Returns the ID at once. The promise is for the server, and waits while offline. */
export function createProfile(
  library: Library,
  profile: { name: string; color: string; animal?: string | null },
): { id: string; saved: Promise<void> } {
  const ref = doc(profilesOf(library));
  return {
    id: ref.id,
    saved: setDoc(ref, newProfile(profile.name, profile.color, profile.animal)),
  };
}

export function changeProfile(
  library: Library,
  id: string,
  change: { name?: string; color?: string; animal?: string | null },
): Promise<void> {
  const checked = profileSchema
    .pick({ name: true, color: true, animal: true })
    .partial()
    .parse(change);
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

/** Shows a category in a profile, or hides it. */
export function showCategory(
  library: Library,
  id: string,
  category: CategoryId,
  isShown: boolean,
): Promise<void> {
  return updateDoc(profileOf(library, id), {
    hiddenCategories: isShown ? arrayRemove(category) : arrayUnion(category),
    updatedAt: Date.now(),
  });
}

/** Chooses the page that a profile starts with. See first-page.tsx. */
export function setFirstPage(library: Library, id: string, firstPage: string): Promise<void> {
  return updateDoc(profileOf(library, id), { firstPage, updatedAt: Date.now() });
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

export type MarkKind = "favoriteAt" | "wishlistAt" | "notFollowingAt";

/** Stars a title, puts it on the wishlist or stops following it, or takes that back. */
export function setMark(
  profile: ProfileRef,
  target: string,
  kind: MarkKind,
  on: boolean,
): Promise<void> {
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, { [kind]: on ? Date.now() : null });
  return batch.commit();
}

/** Stars single episodes of a series, or passes on them. Null takes a mark back. */
export function setEpisodeMarks(
  profile: ProfileRef,
  target: string,
  kind: EpisodeMark,
  times: Readonly<Record<string, number | null>>,
): Promise<void> {
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, { [kind]: orDeleted(times).watched });
  return batch.commit();
}

/** Gives a title a thumbs up or down, or takes it back. */
export function setThumb(profile: ProfileRef, target: string, thumb: Thumb | null): Promise<void> {
  const batch = writeBatch(profile.db);
  mark(batch, profile, target, { rating: thumb && THUMB_RATINGS[thumb] });
  return batch.commit();
}

const orDeleted = (times: Readonly<Record<string, number | null>>) => ({
  watched: Object.fromEntries(Object.entries(times).map(([key, at]) => [key, at ?? deleteField()])),
});

/** An empty map would replace all that is there. */
const firstWatched = (times: Readonly<Record<string, number | null>> = {}) =>
  Object.keys(times).length > 0 ? { firstWatched: orDeleted(times).watched } : {};

/** The history entry of something marked by hand. Marking it again changes the same one. */
const byHandId = (target: string, key: string) => `hand_${target}_${key}`;

/** Before 0.9.12, all copies of a video shared one entry, under the key of the video. */
const handKey = (file: ViewableFile) =>
  hasOwnVideo(file) ? marksOf(file).keys[0]! : copyKey(file);

export interface WatchedSave {
  profile: ProfileRef;
  change: WatchedChange;
  /** What to add to the history, or to take out of it. */
  byHand?: readonly ViewableFile[];
  /** The same for a change of what has no video here, such as an episode on a disc. */
  isKeyByHand?: boolean;
  /** What changes in `firstWatched`, by record; see firstTimes. */
  first?: WatchedChange;
}

/**
 * Saves what changeWatched found, for everyone who is watching in one batch. What was marked by hand, such as a movie, is also added to the
 * history, or the entry that marking it had added is removed; real viewings stay. Marking many
 * parts of a title, such as a season, leaves the history alone, where it would only push out what
 * was really watched.
 */
export function saveWatched(saves: readonly WatchedSave[]): Promise<void> {
  const [first] = saves;
  if (!first || saves.every(({ change }) => change.size === 0)) return Promise.resolve();
  const batch = writeBatch(first.profile.db);
  for (const save of saves) addWatched(batch, save);
  return batch.commit();
}

function addWatched(
  batch: WriteBatch,
  { profile, change, byHand = [], isKeyByHand = false, first }: WatchedSave,
): void {
  if (change.size === 0) return;
  for (const [target, times] of change)
    mark(batch, profile, target, {
      ...orDeleted(times),
      ...firstWatched(first?.get(target)),
    });
  const removed = new Set<string>();
  const add = (
    id: string,
    entry: Pick<HistoryEntry, "fileId" | "titleId" | "watchKey">,
    at: number,
  ) =>
    batch.set(doc(historyOf(profile), id), {
      ...entry,
      startedAt: at,
      watchedSeconds: null,
      completed: true,
      deviceId: null,
    } satisfies HistoryEntry);
  for (const [record, times] of isKeyByHand ? change : []) {
    const target = parseTargetKey(record);
    if (!target) continue;
    const [titleId, fileId] = target.type === "title" ? [target.id, null] : [null, target.id];
    for (const [key, at] of Object.entries(times)) {
      if (at === null) removed.add(byHandId(record, key));
      else add(byHandId(record, key), { fileId, titleId, watchKey: key }, at);
    }
  }
  for (const file of byHand) {
    const { target, keys } = marksOf(file);
    const times = change.get(target) ?? {};
    const at = times[handKey(file)] ?? null;
    if (at === null) {
      removed.add(byHandId(target, handKey(file)));
      if (times[keys[0]!] === null) removed.add(byHandId(target, keys[0]!));
    } else
      add(
        byHandId(target, handKey(file)),
        { fileId: file.id, titleId: file.titleId, watchKey: keys[0]! },
        at,
      );
  }
  for (const id of removed) batch.delete(doc(historyOf(profile), id));
}

/** The most that one query may ask for. */
const IDS_IN_QUERY = 30;

/**
 * Gives the marks from before 0.9.12 to the files that were watched, as far as the history knows.
 * The others stay with the file that markCopies chose.
 */
export async function settleCopies(
  profile: ProfileRef,
  unclear: readonly UnclearCopy[],
): Promise<void> {
  const ids = [...new Set(unclear.flatMap(({ fileIds }) => fileIds))];
  const viewings: HistoryEntry[] = [];
  for (let start = 0; start < ids.length; start += IDS_IN_QUERY) {
    const some = ids.slice(start, start + IDS_IN_QUERY);
    const found = await getDocs(query(historyOf(profile), where("fileId", "in", some)));
    // Without a connection, the history looks empty.
    if (found.metadata.fromCache) return;
    for (const record of found.docs) {
      const entry = historyEntrySchema.safeParse(record.data()).data;
      if (entry?.completed) viewings.push(entry);
    }
  }
  const changes = new Map<string, Record<string, number>>();
  for (const { target, at, fileIds, chosen } of unclear) {
    const times = changes.get(target) ?? {};
    changes.set(target, times);
    const seen = viewings.filter(({ fileId }) => fileId !== null && fileIds.includes(fileId));
    for (const { fileId, startedAt } of seen) {
      const key = copyKey({ id: fileId! });
      times[key] = Math.max(times[key] ?? 0, Math.min(startedAt, at));
    }
    if (seen.length === 0) for (const id of chosen) times[copyKey({ id })] = at;
  }
  const all = [...changes];
  for (let start = 0; start < all.length; start += WRITES_AT_ONCE) {
    const batch = writeBatch(profile.db);
    for (const [target, times] of all.slice(start, start + WRITES_AT_ONCE))
      mark(batch, profile, target, { watched: times });
    await batch.commit();
  }
}
const WRITES_AT_ONCE = 200;

/**
 * Notes that a video was started, so that it is in the history whatever happens next. Everyone who
 * watches together gets an entry with the same ID, in one batch.
 */
export function startViewing(
  viewers: readonly [ProfileRef, ...ProfileRef[]],
  file: ViewableFile,
  deviceId: string,
): { id: string; saved: Promise<void> } {
  const { id } = doc(historyOf(viewers[0]));
  const batch = writeBatch(viewers[0].db);
  const entry: HistoryEntry = {
    fileId: file.id,
    titleId: file.titleId,
    watchKey: marksOf(file).keys[0]!,
    startedAt: Date.now(),
    watchedSeconds: 0,
    completed: false,
    deviceId,
  };
  for (const viewer of viewers) batch.set(doc(historyOf(viewer), id), entry);
  return { id, saved: batch.commit() };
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
  const stopped = { [stopKey(file)]: stop ?? deleteField() };
  // One from before 0.9.12, or from before the file was identified, would come back.
  if (!stop && items.get(target)?.stopped[keys[0]!]?.fileId === file.id)
    stopped[keys[0]!] = deleteField();
  mark(batch, profile, target, { stopped });
  const early = targetKey({ type: "file", id: file.id });
  if (!stop && target !== early && items.get(early)?.stopped[watchKey({ type: "main" })])
    mark(batch, profile, early, { stopped: { [watchKey({ type: "main" })]: deleteField() } });
  return batch.commit();
}

/**
 * Completes the entry of each viewer when the player closes. All get the same time, by which marks
 * that were made together are known. `place` is where to go on another time; without one,
 * an earlier place stays, because a short look from the beginning should not lose it.
 */
export function endViewing(
  viewers: readonly [ProfileRef, ...ProfileRef[]],
  id: string,
  file: ViewableFile,
  report: PlaybackReport,
  completed: boolean,
  place: Pick<Stop, "seconds" | "durationSeconds"> | null = null,
  /** What changes in `firstWatched` of each viewer, in the same order. */
  first: readonly Readonly<Record<string, number | null>>[] = [],
): Promise<void> {
  const batch = writeBatch(viewers[0].db);
  const watchedSeconds = Math.round(report.playedSeconds ?? report.openSeconds);
  const { target, keys } = marksOf(file);
  const now = Date.now();
  const watched = [...keys, ...(hasOwnVideo(file) ? [] : [copyKey(file)])];
  for (const [at, viewer] of viewers.entries()) {
    batch.set(doc(historyOf(viewer), id), { watchedSeconds, completed }, { merge: true });
    if (completed)
      mark(batch, viewer, target, {
        ...orDeleted(Object.fromEntries(watched.map((key) => [key, now]))),
        stopped: { [stopKey(file)]: deleteField() },
        ...firstWatched(first[at]),
      });
    else if (place)
      mark(batch, viewer, target, {
        stopped: { [stopKey(file)]: { ...place, fileId: file.id, at: now } satisfies Stop },
      });
  }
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

const readEntries = (page: QuerySnapshot): HistoryEntry[] =>
  page.docs.flatMap((record) => historyEntrySchema.safeParse(record.data()).data ?? []);

/** A viewing that another device was still adding when this one looked may have changed since. */
const MAY_CHANGE_MS = 24 * 60 * 60_000;

/**
 * All viewings of a span. Those that this device has already are not read again: it asks for the
 * newer ones, and for how many there are. Only when that differs, because some were removed or came
 * back from a backup, does it read the whole span. `isCurrent` is false without a connection.
 */
export async function readViewings(
  profile: ProfileRef,
  { from, to }: Span,
): Promise<{ entries: HistoryEntry[]; isCurrent: boolean }> {
  const since = (start: number) =>
    query(historyOf(profile), where("startedAt", ">=", start), where("startedAt", "<", to));
  const span = since(from);
  const saved = await getDocsFromCache(span);
  if (saved.size > 0) {
    const newest = Math.max(...saved.docs.map((one) => Number(one.get("startedAt"))));
    try {
      const [count] = await Promise.all([
        countRecords(span),
        getDocs(since(Math.max(from, newest - MAY_CHANGE_MS))),
      ]);
      const all = await getDocsFromCache(span);
      if (all.size === count) return { entries: readEntries(all), isCurrent: true };
    } catch (error) {
      console.warn("The history could not be updated", error);
      return { entries: readEntries(saved), isCurrent: false };
    }
  }
  const all = await getDocs(span);
  return { entries: readEntries(all), isCurrent: !all.metadata.fromCache };
}

/** When the oldest viewing began, or null without any. */
export async function firstViewing(profile: ProfileRef): Promise<number | null> {
  const found = await getDocs(query(historyOf(profile), orderBy("startedAt"), limit(1)));
  return readEntries(found)[0]?.startedAt ?? null;
}

/** Removes one viewing. Whether the video counts as watched does not change. */
export function deleteHistoryEntry(profile: ProfileRef, id: string): Promise<void> {
  return writeBatch(profile.db)
    .delete(doc(historyOf(profile), id))
    .commit();
}

type Restored = (profile: ProfileRef, entry: NamedHistoryEntry, saved: Promise<void>) => void;
const restoredListeners = new Set<Restored>();

/** Reports each viewing that is put back, because the person may have opened another page since. */
export function onHistoryRestored(listener: Restored): () => void {
  restoredListeners.add(listener);
  return () => void restoredListeners.delete(listener);
}

/** Puts a removed viewing back as it was, under the same ID. */
export function restoreHistoryEntry(profile: ProfileRef, entry: NamedHistoryEntry): Promise<void> {
  const { id, ...record } = entry;
  const saved = writeBatch(profile.db)
    .set(doc(historyOf(profile), id), record)
    .commit();
  for (const listener of restoredListeners) listener(profile, entry, saved);
  return saved;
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
