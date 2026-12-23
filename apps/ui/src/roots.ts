/** The library folders: their names in the database, and where they are on this PC. */
import { libraryPath, rootSchema, type LibraryRoot } from "@vlm/core";
import { createContext, useContext, useEffect, useState } from "react";
import { forgetLocation, getLocalSettings, updateLocalSettings } from "./local-settings.ts";
import {
  collection,
  deleteDoc,
  doc,
  getDocFromCache,
  onSnapshot,
  setDoc,
  updateDoc,
  type Firestore,
} from "./metered.ts";
import type { FolderAccess } from "./platform.ts";
import { NO_ROOTS, markerFor, rootInMarker, scanner, type Roots } from "./scanner.ts";

export { NO_ROOTS, type Roots };

export function useLibraryRoots(db: Firestore | null, uid: string | null): Roots {
  const [roots, setRoots] = useState<Roots>(NO_ROOTS);
  useEffect(() => {
    if (!db || !uid) return;
    const stop = onSnapshot(collection(db, libraryPath(uid, "roots")), {}, (snapshot) => {
      // Before the server answers, a new device knows no folders. That does not mean there are none.
      if (snapshot.metadata.fromCache && snapshot.empty) return;
      setRoots(
        new Map(
          snapshot.docs.flatMap((record): [string, LibraryRoot][] => {
            const root = rootSchema.safeParse(record.data()).data;
            return root ? [[record.id, root]] : [];
          }),
        ),
      );
    });
    return () => {
      stop();
      setRoots(NO_ROOTS);
    };
  }, [db, uid]);
  return roots;
}

export const RootsContext = createContext<Roots>(NO_ROOTS);
export const useRoots = (): Roots => useContext(RootsContext);

/** For comparing Windows paths: no slash at the end, and capitals do not matter. */
const comparable = (location: string) =>
  `${location.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase()}\\`;

/** "D:\Media\Movies" → "Movies", and "D:\" → "D:". */
export const folderName = (location: string): string =>
  location.split(/[\\/]/).findLast((part) => part !== "") ?? location;

/** Fails when a folder is, holds or lies in one that this PC has already. */
export function checkOverlap(location: string, here: Record<string, string>, roots: Roots): void {
  const chosen = comparable(location);
  const nameOf = (rootId: string) => roots.get(rootId)?.name ?? folderName(here[rootId]!);
  for (const [rootId, other] of Object.entries(here)) {
    if (comparable(other) === chosen) throw new Error("This folder is in your library already.");
    // Its videos would be in the library twice.
    if (chosen.startsWith(comparable(other)))
      throw new Error(`This folder is inside “${nameOf(rootId)}”, which is in your library.`);
    if (comparable(other).startsWith(chosen))
      throw new Error(`This folder contains “${nameOf(rootId)}”, which is in your library.`);
  }
}

export interface FolderChoice {
  rootId: string;
  /** False when the folder is known already, from this PC earlier or from another one. */
  isNew: boolean;
}

/**
 * Decides which library folder a chosen folder is. Its marker file tells, so
 * that a folder added on another PC or in an earlier installation is recognised.
 * There is none if no PC with the app may write there.
 */
export async function identifyFolder(
  location: string,
  here: Record<string, string>,
  roots: Roots,
  folders: Pick<FolderAccess, "readMarker">,
  /** Tells which library folder an unmarked one is, by what is in it. */
  recognize: (location: string) => Promise<string | null> = async () => null,
): Promise<FolderChoice> {
  checkOverlap(location, here, roots);
  const marked = rootInMarker(await folders.readMarker(location));
  if (marked === null) {
    const rootId = await recognize(location);
    return { rootId: rootId ?? crypto.randomUUID(), isNew: rootId === null };
  }
  // The folder may have moved, for example to another drive letter. Then this is its new place.
  const isElsewhere =
    here[marked] !== undefined &&
    (await folders.readMarker(here[marked]).then(
      (text) => rootInMarker(text) === marked,
      () => false,
    ));
  if (isElsewhere)
    throw new Error(
      `This is the same library folder as “${roots.get(marked)?.name ?? folderName(here[marked]!)}”, which this PC has at ` +
        `${here[marked]}. If it is a copy, delete the hidden file .video-library-manager.json in it.`,
    );
  return { rootId: marked, isNew: !roots.has(marked) };
}

/** Adds a folder of this PC to the library. Scanning it is a separate step. */
export async function addFolder(
  db: Firestore,
  uid: string,
  location: string,
  roots: Roots,
  folders: FolderAccess,
  recognize?: (location: string) => Promise<string | null>,
): Promise<void> {
  const { rootLocations } = getLocalSettings();
  const { rootId, isNew } = await identifyFolder(
    location,
    rootLocations,
    roots,
    folders,
    recognize,
  );
  // Without permission to write there, only this PC knows the folder. The scan tries again.
  await folders.writeMarker(location, markerFor(rootId)).catch(() => {});
  if (isNew) {
    const now = Date.now();
    const root: LibraryRoot = {
      name: folderName(location),
      createdAt: now,
      updatedAt: now,
      lastScanAt: null,
      removing: false,
    };
    scanner.expectRoot(rootId);
    const record = doc(db, libraryPath(uid, "roots", rootId));
    // Not awaited: it would wait for a connection.
    setDoc(record, root).catch((error: unknown) =>
      console.error("The folder was not saved", error),
    );
    // This answers once the change is safe on this device. If the app closed before
    // that, the next start would take the folder for one that left the library.
    await getDocFromCache(record).catch(() => {});
  }
  setLocation(rootId, location);
}

/** From now on this PC scans the folder at this place, and plays its videos from there. */
export function setLocation(rootId: string, location: string): void {
  updateLocalSettings((now) => ({
    rootLocations: { ...now.rootLocations, [rootId]: location },
    unwantedRoots: now.unwantedRoots.filter((id) => id !== rootId),
  }));
}

/** This PC no longer scans the folder, or looks for it. The library keeps its videos. */
export function forgetFolder(rootId: string): void {
  forgetLocation(rootId);
  updateLocalSettings(({ unwantedRoots }) => ({
    unwantedRoots: [...unwantedRoots.filter((id) => id !== rootId), rootId],
  }));
}

/** Tells the other PCs to leave the folder alone while its files are removed, or no longer. */
export function setRemoving(db: Firestore, uid: string, rootId: string, removing: boolean): void {
  const change = { removing, updatedAt: Date.now() };
  // Not awaited: without a connection it is sent later, before the removals that follow it.
  updateDoc(doc(db, libraryPath(uid, "roots", rootId)), change).catch((error: unknown) =>
    console.error("The folder was not changed", error),
  );
}

/** The last step of taking a folder out of the library, after its files. */
export function deleteFolder(db: Firestore, uid: string, rootId: string): void {
  forgetLocation(rootId);
  deleteDoc(doc(db, libraryPath(uid, "roots", rootId))).catch((error: unknown) =>
    console.error("The folder was not removed", error),
  );
}
