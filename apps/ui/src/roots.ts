/** The library folders: their names in the database, and where they are on this PC. */
import { libraryPath, rootSchema, type LibraryRoot } from "@vlm/core";
import { createContext, useContext, useEffect, useState } from "react";
import { getLocalSettings, updateLocalSettings } from "./local-settings.ts";
import { collection, deleteDoc, doc, onSnapshot, setDoc, type Firestore } from "./metered.ts";
import type { FolderAccess } from "./platform.ts";
import { markerFor, rootInMarker } from "./scanner.ts";

export type Roots = ReadonlyMap<string, LibraryRoot>;

export function useLibraryRoots(db: Firestore | null, uid: string | null): Roots {
  const [roots, setRoots] = useState<Roots>(new Map());
  useEffect(() => {
    if (!db || !uid) return;
    const stop = onSnapshot(collection(db, libraryPath(uid, "roots")), {}, (snapshot) =>
      setRoots(
        new Map(
          snapshot.docs.flatMap((record): [string, LibraryRoot][] => {
            const root = rootSchema.safeParse(record.data()).data;
            return root ? [[record.id, root]] : [];
          }),
        ),
      ),
    );
    return () => {
      stop();
      setRoots(new Map());
    };
  }, [db, uid]);
  return roots;
}

export const RootsContext = createContext<Roots>(new Map());
export const useRoots = (): Roots => useContext(RootsContext);

/** For comparing Windows paths: no slash at the end, and capitals do not matter. */
const comparable = (location: string) =>
  `${location.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase()}\\`;

/** "D:\Media\Movies" → "Movies", and "D:\" → "D:". */
export const folderName = (location: string): string =>
  location.split(/[\\/]/).findLast((part) => part !== "") ?? location;

export interface FolderChoice {
  rootId: string;
  /** False when the folder is known already, from this PC earlier or from another one. */
  isNew: boolean;
}

/**
 * Decides which library folder a chosen folder is. Its marker file tells, so
 * that a folder added on another PC or in an earlier installation is recognised.
 */
export async function identifyFolder(
  location: string,
  here: Record<string, string>,
  roots: Roots,
  folders: Pick<FolderAccess, "readMarker">,
): Promise<FolderChoice> {
  const chosen = comparable(location);
  const nameOf = (rootId: string) => roots.get(rootId)?.name ?? folderName(here[rootId] ?? rootId);
  for (const [rootId, other] of Object.entries(here)) {
    if (comparable(other) === chosen) throw new Error("This folder is in your library already.");
    // Its videos would be in the library twice.
    if (chosen.startsWith(comparable(other)))
      throw new Error(`This folder is inside “${nameOf(rootId)}”, which is in your library.`);
    if (comparable(other).startsWith(chosen))
      throw new Error(`This folder contains “${nameOf(rootId)}”, which is in your library.`);
  }
  const marked = rootInMarker(await folders.readMarker(location));
  if (marked === null) return { rootId: crypto.randomUUID(), isNew: true };
  if (here[marked] !== undefined)
    throw new Error(
      `This is the same library folder as “${nameOf(marked)}”, which this PC has at ` +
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
): Promise<void> {
  const { rootLocations } = getLocalSettings();
  const { rootId, isNew } = await identifyFolder(location, rootLocations, roots, folders);
  // Without permission to write there, only this PC knows the folder. The scan tries again.
  await folders.writeMarker(location, markerFor(rootId)).catch(() => {});
  if (isNew) {
    const now = Date.now();
    const root: LibraryRoot = {
      name: folderName(location),
      createdAt: now,
      updatedAt: now,
      lastScanAt: null,
    };
    // Not awaited: it would wait for a connection, and it is shown at once anyway.
    setDoc(doc(db, libraryPath(uid, "roots", rootId)), root).catch((error: unknown) =>
      console.error("The folder was not saved", error),
    );
  }
  updateLocalSettings((now) => ({
    rootLocations: { ...now.rootLocations, [rootId]: location },
  }));
}

/** This PC no longer scans the folder. The library keeps its videos. */
export function forgetFolder(rootId: string): void {
  updateLocalSettings(({ rootLocations }) => {
    const { [rootId]: _, ...others } = rootLocations;
    return { rootLocations: others };
  });
}

/** The last step of taking a folder out of the library, after its files. */
export function deleteFolder(db: Firestore, uid: string, rootId: string): void {
  forgetFolder(rootId);
  deleteDoc(doc(db, libraryPath(uid, "roots", rootId))).catch((error: unknown) =>
    console.error("The folder was not removed", error),
  );
}
