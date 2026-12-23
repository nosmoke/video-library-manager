/**
 * Finds the library folders of other PCs on this one, where they may have
 * another drive letter or be a network share. A marker file proves which folder
 * it is. Without one, the names and sizes of its videos are compared.
 */
import type { Content, FileEntry } from "@vlm/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { fileWriter } from "./library-files.ts";
import type { LibraryIndex } from "./library-index.ts";
import { getLocalSettings } from "./local-settings.ts";
import type { Firestore } from "./metered.ts";
import { can, native, type FolderCandidate } from "./platform.ts";
import { NO_ROOTS, setLocation, type Roots } from "./roots.ts";
import { rootInMarker } from "./scanner.ts";

/** Names that a folder is recognised by while searching. */
const NAMES = 40;
/** Videos whose names are compared, and how many of those also by size, at one read each. */
const VIDEOS = 200;
const SIZES = 10;
const ENOUGH = 0.6;
/** A server that is switched off may not answer at all. Longer than find.rs takes to give up. */
const PATIENCE = 75_000;

type Files = ReadonlyMap<string, FileEntry>;

export interface FinderParts {
  roots: Roots;
  files: Files;
  native: Pick<typeof native, "placesToSearch" | "searchPlace" | "videoSizes" | "readMarker">;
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

/** How many of the known videos of a library folder are in a folder, out of those looked for. */
export async function compareVideos(
  location: string,
  rootId: string,
  parts: FinderParts,
): Promise<{ here: number; of: number }> {
  const known = spread(videosOf(parts.files, rootId), VIDEOS);
  if (known.length === 0) return { here: 0, of: 0 };
  const sizes = await parts.native.videoSizes(
    location,
    known.map(([, { path }]) => path),
  );
  const here = known.flatMap(([id], index) =>
    sizes[index] == null ? [] : [{ id, size: sizes[index] }],
  );
  if (here.length < known.length * ENOUGH) return { here: here.length, of: known.length };
  // Two folders may hold files with the same names, such as "S01E01.mkv".
  const some = spread(here, SIZES);
  const contents = await parts.loadContents(some.map(({ id }) => id));
  const same = some.filter(({ id, size }) => contents.get(id)?.size === size).length;
  return { here: Math.round((here.length * same) / some.length), of: known.length };
}

export const isEnough = ({ here, of }: { here: number; of: number }): boolean =>
  of > 0 && here >= of * ENOUGH;

/** Which of these library folders an unmarked folder is, or null. */
export async function recognizeFolder(
  location: string,
  rootIds: string[],
  parts: FinderParts,
): Promise<string | null> {
  for (const rootId of rootIds)
    if (isEnough(await compareVideos(location, rootId, parts))) return rootId;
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

/** Names in each library folder, by which a folder is likely to be the same. */
const namesIn = (rootIds: string[], { files }: FinderParts): string[][] =>
  rootIds.map((rootId) => {
    const names = videosOf(files, rootId).map(([, { path }]) => path.split("/")[0]!);
    return spread([...new Set(names)], NAMES);
  });

/** Which of the folders that a search came across are the wanted library folders. */
async function judge(
  candidates: FolderCandidate[],
  rootIds: string[],
  parts: FinderParts,
): Promise<FoundFolder[]> {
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
  return found;
}

/** Looks for library folders in one drive, server or folder, and everything not too deep in it. */
export async function findBelow(
  place: string,
  rootIds: string[],
  parts: FinderParts,
): Promise<FoundFolder[]> {
  const { found } = await parts.native.searchPlace(place, namesIn(rootIds, parts));
  return judge(found, rootIds, parts);
}

export interface Search {
  found: FoundFolder[];
  /** Places that have not answered yet. */
  looking: string[];
  /** Places that could not be opened, or did not answer in time. */
  unanswered: string[];
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), PATIENCE);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Searches the drives of this PC, and the shares of the servers it already
 * uses, all at the same time. Tells about each step, so that one slow place
 * does not hide what is found elsewhere.
 */
export async function findFolders(
  rootIds: string[],
  here: Record<string, string>,
  parts: FinderParts,
  onStep: (search: Search) => void = () => {},
): Promise<Search> {
  const places = await parts.native.placesToSearch(Object.values(here));
  const all: FoundFolder[] = [];
  const looking = new Set(places);
  const unanswered: string[] = [];
  const now = (): Search => {
    // A guess is not needed for a folder that is found for certain.
    const certain = new Set(all.filter(({ isMarked }) => isMarked).map(({ rootId }) => rootId));
    const found = all.filter(({ rootId, isMarked }) => isMarked || !certain.has(rootId));
    return { found, looking: [...looking], unanswered: [...unanswered] };
  };
  onStep(now());
  await Promise.all(
    places.map(async (place) => {
      try {
        all.push(...(await inTime(findBelow(place, rootIds, parts))));
      } catch (error) {
        console.info(`${place} was not searched`, error);
        unanswered.push(place);
      }
      looking.delete(place);
      onStep(now());
    }),
  );
  return now();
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
  looking: string[];
  unanswered: string[];
}

const NOTHING: FinderStatus = {
  state: "idle",
  used: [],
  offered: [],
  looking: [],
  unanswered: [],
};
let status = NOTHING;
/** Changes with each search and each stop, so that a search can tell that it is over. */
let round = 0;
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
  const mine = ++round;
  const { rootLocations: here, unwantedRoots } = getLocalSettings();
  show({ ...NOTHING, state: "looking" });
  try {
    const missing = (await missingFolders(parts, here)).filter(
      (rootId) => asked || !unwantedRoots.includes(rootId),
    );
    if (mine !== round) return;
    if (missing.length === 0) return show(NOTHING);
    // The person may have linked one meanwhile.
    const stillWanted = (found: FoundFolder[]) => {
      const now = getLocalSettings().rootLocations;
      return found.filter(({ rootId }) => now[rootId] === here[rootId]);
    };
    const result = await findFolders(missing, here, parts, ({ found, looking, unanswered }) => {
      if (mine !== round) return;
      show({ ...NOTHING, state: "looking", offered: stillWanted(found), looking, unanswered });
    });
    if (mine !== round) return;
    const current = stillWanted(result.found);
    // Only now, because the same folder may turn up in a second place.
    const used = usableAtOnce(current, getLocalSettings().rootLocations);
    for (const { rootId, location } of used) setLocation(rootId, location);
    const offered = current.filter((folder) => !used.includes(folder));
    show({ ...NOTHING, state: "done", used, offered, unanswered: result.unanswered });
  } catch (error) {
    if (mine !== round) return;
    console.warn("Looking for library folders failed", error);
    show({ ...NOTHING, state: "failed" });
  }
}

/** Ends the search. What it has found stays offered. */
export function stopLooking(): void {
  if (status.state !== "looking") return;
  round++;
  show({ ...status, state: status.offered.length > 0 ? "done" : "idle", looking: [] });
}

/** Uses a folder that was offered, or that the person chose. */
export function acceptFolder({ rootId, location }: Pick<FoundFolder, "rootId" | "location">): void {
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
