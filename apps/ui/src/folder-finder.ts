/**
 * Finds the library folders of other PCs on this one, where they may have
 * another drive letter or be a network share. A marker file proves which folder
 * it is. Without one, the names and sizes of its videos are compared.
 */
import { pathKey, type Content, type FileEntry } from "@vlm/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { fileWriter } from "./library-files.ts";
import type { LibraryIndex } from "./library-index.ts";
import { getLocalSettings } from "./local-settings.ts";
import type { Firestore } from "./metered.ts";
import { can, native } from "./platform.ts";
import { NO_ROOTS, setLocation, type Roots } from "./roots.ts";
import { rootInMarker } from "./scanner.ts";

/** Names that a folder is recognised by while searching. */
const NAMES = 40;
/** Videos whose names are compared, and how many of those also by size, at one read each. */
const VIDEOS = 200;
const SIZES = 10;
const ENOUGH = 0.6;

type Files = ReadonlyMap<string, FileEntry>;

export interface FinderParts {
  roots: Roots;
  files: Files;
  native: Pick<typeof native, "findFolders" | "listVideos" | "readMarker">;
  loadContents: (ids: string[]) => Promise<Map<string, Content>>;
}

export interface FoundFolder {
  rootId: string;
  location: string;
  /** A marker file says so, and it is not a guess. */
  isMarked: boolean;
}

/** Takes up to `count` items, spread over the whole list. */
function spread<T>(items: T[], count: number): T[] {
  const step = Math.max(1, items.length / count);
  return Array.from(
    { length: Math.min(count, items.length) },
    (_, n) => items[Math.floor(n * step)]!,
  );
}

const videosOf = (files: Files, rootId: string) =>
  [...files].filter(([, file]) => file.rootId === rootId && !file.missing);

/** Whether a folder holds the videos of a library folder. */
async function holds(location: string, rootId: string, parts: FinderParts): Promise<boolean> {
  const known = spread(videosOf(parts.files, rootId), VIDEOS);
  if (known.length === 0) return false;
  const listing = await parts.native.listVideos(location);
  const sizes = new Map(listing.files.map(({ path, size }) => [pathKey(path), size]));
  const here = known.filter(([, { path }]) => sizes.has(pathKey(path)));
  if (here.length < known.length * ENOUGH) return false;
  // Two folders may hold files with the same names, such as "S01E01.mkv".
  const some = spread(here, SIZES);
  const contents = await parts.loadContents(some.map(([id]) => id));
  const same = some.filter(([id, { path }]) => contents.get(id)?.size === sizes.get(pathKey(path)));
  return same.length >= some.length * ENOUGH;
}

/** Which of these library folders an unmarked folder is, or null. */
export async function recognizeFolder(
  location: string,
  rootIds: string[],
  parts: FinderParts,
): Promise<string | null> {
  for (const rootId of rootIds) if (await holds(location, rootId, parts)) return rootId;
  return null;
}

/** The library folders that this PC does not have, or no longer finds where they were. */
export async function missingFolders(
  { roots, native: { readMarker } }: FinderParts,
  here: Record<string, string>,
): Promise<string[]> {
  const missing = [...roots].map(async ([rootId, { removing }]) => {
    if (removing) return [];
    const location = here[rootId];
    if (location === undefined) return [rootId];
    return readMarker(location).then(
      () => [],
      () => [rootId],
    );
  });
  return (await Promise.all(missing)).flat();
}

/** Searches the drives of this PC, and the shares of the servers it already uses. */
export async function findFolders(
  rootIds: string[],
  here: Record<string, string>,
  parts: FinderParts,
): Promise<FoundFolder[]> {
  if (rootIds.length === 0) return [];
  const wanted = rootIds.map((rootId) => {
    const names = videosOf(parts.files, rootId).map(([, { path }]) => path.split("/")[0]!);
    return spread([...new Set(names)], NAMES);
  });
  const candidates = await parts.native.findFolders(wanted, Object.values(here));
  const found: FoundFolder[] = [];
  for (const { location, marker, resembles } of candidates) {
    const marked = rootInMarker(marker);
    if (marked !== null) {
      if (rootIds.includes(marked)) found.push({ rootId: marked, location, isMarked: true });
      continue;
    }
    const likely = resembles.map((index) => rootIds[index]!);
    // One unreadable folder must not hide the others.
    const rootId = await recognizeFolder(location, likely, parts).catch(() => null);
    if (rootId !== null) found.push({ rootId, location, isMarked: false });
  }
  // A guess is not needed for a folder that is found for certain.
  const certain = new Set(found.filter(({ isMarked }) => isMarked).map(({ rootId }) => rootId));
  return found.filter(({ rootId, isMarked }) => isMarked || !certain.has(rootId));
}

/**
 * The folders to use without asking: marked, found in one place only, and never
 * had by this PC. One that was here before may be on a drive that is
 * switched off, and what is found instead may be its backup.
 */
export const usableAtOnce = (found: FoundFolder[], here: Record<string, string>): FoundFolder[] =>
  found.filter(
    ({ rootId, isMarked }) =>
      isMarked &&
      here[rootId] === undefined &&
      found.filter((other) => other.rootId === rootId).length === 1,
  );

export interface FinderStatus {
  state: "idle" | "looking" | "done" | "failed";
  /** Used without asking. */
  used: FoundFolder[];
  /** The person decides about these. */
  offered: FoundFolder[];
}

const NOTHING: FinderStatus = { state: "idle", used: [], offered: [] };
let status = NOTHING;
const listeners = new Set<() => void>();

function show(next: FinderStatus): void {
  status = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useFinderStatus = (): FinderStatus => useSyncExternalStore(subscribe, () => status);

export const finderParts = (
  db: Firestore,
  uid: string,
  roots: Roots,
  files: Files,
): FinderParts => ({ roots, files, native, loadContents: fileWriter(db, uid).loadContents });

/** Looks for all folders that are not here; by itself, only for those the person did not refuse. */
export async function lookForFolders(parts: FinderParts, asked: boolean): Promise<void> {
  if (status.state === "looking") return;
  const { rootLocations: here, unwantedRoots } = getLocalSettings();
  try {
    const missing = (await missingFolders(parts, here)).filter(
      (rootId) => asked || !unwantedRoots.includes(rootId),
    );
    if (missing.length === 0) return show(NOTHING);
    show({ ...NOTHING, state: "looking" });
    const found = await findFolders(missing, here, parts);
    // The person may have added one meanwhile.
    const now = getLocalSettings().rootLocations;
    const current = found.filter(({ rootId }) => now[rootId] === here[rootId]);
    const used = usableAtOnce(current, now);
    for (const { rootId, location } of used) setLocation(rootId, location);
    show({ state: "done", used, offered: current.filter((folder) => !used.includes(folder)) });
  } catch (error) {
    console.warn("Looking for library folders failed", error);
    show({ ...NOTHING, state: "failed" });
  }
}

/** Uses a folder that was offered. */
export function acceptFolder({ rootId, location }: FoundFolder): void {
  setLocation(rootId, location);
  show({ ...status, offered: status.offered.filter((other) => other.rootId !== rootId) });
}

/** Looks once each time the app opens. Used once, by App. */
export function useFolderFinder(
  db: Firestore | null,
  uid: string | null,
  { ready, files }: LibraryIndex,
  roots: Roots,
): void {
  const lookedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!can("scan") || !db || !uid || !ready || roots === NO_ROOTS) return;
    // Later changes of the library are no reason to search the disks again.
    if (lookedFor.current === uid) return;
    lookedFor.current = uid;
    void lookForFolders(finderParts(db, uid, roots, files), false);
  }, [db, uid, ready, roots, files]);
}
