/**
 * Links a library folder of another PC to its place on this one, when the
 * person says where that is. What they typed is checked, because a wrong folder
 * would make its videos look missing.
 */
import {
  compareVideos,
  findBelow,
  isEnough,
  type FinderParts,
  type FoundFolder,
} from "./folder-finder.ts";
import { checkOverlap } from "./roots.ts";
import { rootInMarker } from "./scanner.ts";

export type LinkAnswer =
  | { state: "found"; location: string }
  /** Only a few of its videos are there, so the person decides. */
  | { state: "unsure"; location: string; here: number; of: number };

/** Accepts what people copy from File Explorer. Null for what is not a full Windows path. */
export function typedLocation(text: string): string | null {
  const path = text
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim()
    .replaceAll("/", "\\");
  if (/^[a-z]:\\*$/i.test(path)) return `${path.slice(0, 2)}\\`;
  // A drive or a server; "\\\\?\" and "\\\\.\" are for programs.
  if (!/^([a-z]:\\|\\\\[^\\?.][^\\]*(\\|$))/i.test(path)) return null;
  return path.replace(/\\+$/, "");
}

const isServer = (location: string) => /^\\\\[^\\]+$/.test(location);

/** The typed place, or an error that says how to write it. */
function placeOf(typed: string): string {
  const location = typedLocation(typed);
  if (location === null)
    throw new Error("Type the full path, such as \\\\PC\\Movies or M:\\Movies.");
  return location;
}

function unreachable(location: string, error: unknown): Error {
  console.info(`${location} was not opened`, error);
  return new Error(
    `This PC cannot open ${location}. Check the name, and open it once in File Explorer, ` +
      "which asks for a password if it needs one.",
  );
}

/** The one place for a folder; a marker file counts more than a likeness. */
function placesFor(rootId: string, found: FoundFolder[]): string[] {
  const all = found.filter((one) => one.rootId === rootId);
  const marked = all.filter(({ isMarked }) => isMarked);
  return (marked.length > 0 ? marked : all).map(({ location }) => location);
}

/** Finds one library folder at the given place, or below it. Fails with a text for the person. */
export async function findLink(
  rootId: string,
  typed: string,
  hereNow: Record<string, string>,
  parts: FinderParts,
): Promise<LinkAnswer> {
  const location = placeOf(typed);
  const { [rootId]: _, ...here } = hereNow;
  const nameOf = (id: string) => parts.roots.get(id)?.name ?? "this folder";

  let compared = { here: 0, of: 0 };
  if (!isServer(location)) {
    const marker = await parts.native.readMarker(location).catch((error: unknown) => {
      throw unreachable(location, error);
    });
    const marked = rootInMarker(marker);
    if (marked !== null && marked !== rootId && parts.roots.has(marked))
      throw new Error(
        `This is your library folder “${nameOf(marked)}”, and not “${nameOf(rootId)}”.`,
      );
    if (marked === null) compared = await compareVideos(location, rootId, parts);
    if (marked === rootId || isEnough(compared)) {
      checkOverlap(location, here, parts.roots);
      return { state: "found", location };
    }
  }

  // Often the share holds the folder, and is not the folder itself.
  const below = await findBelow(location, [rootId], parts).catch((error: unknown) => {
    throw unreachable(location, error);
  });
  const places = placesFor(rootId, below);
  if (places.length > 1)
    throw new Error(
      `“${nameOf(rootId)}” is there more than once. Type one of these: ${places.join(", ")}`,
    );
  if (places.length === 1) {
    checkOverlap(places[0]!, here, parts.roots);
    return { state: "found", location: places[0]! };
  }
  if (isServer(location))
    throw new Error(
      `“${nameOf(rootId)}” was not found in what ${location} shares openly. Type the share too, ` +
        `such as ${location}\\Movies.`,
    );
  // Nothing of it is known yet that could be compared.
  if (compared.of === 0 || compared.here > 0) {
    checkOverlap(location, here, parts.roots);
    return { state: "unsure", location, ...compared };
  }
  throw new Error(
    `None of the videos of “${nameOf(rootId)}” were found in ${location} or in the folders below it.`,
  );
}

export interface SeveralLinks {
  /** By root ID. */
  found: Map<string, string>;
  /** The others, with the places if there was more than one. */
  missing: Map<string, string[]>;
}

/**
 * Finds several library folders in one that holds them all. Each is tried at
 * once under its own name, and only the others are searched for.
 */
export async function findSeveral(
  rootIds: string[],
  typed: string,
  hereNow: Record<string, string>,
  parts: FinderParts,
): Promise<SeveralLinks> {
  const location = placeOf(typed);
  const here = { ...hereNow };
  for (const rootId of rootIds) delete here[rootId];
  const found = new Map<string, string>();
  const missing = new Map<string, string[]>();
  const accept = (rootId: string, place: string) => {
    try {
      checkOverlap(place, { ...here, ...Object.fromEntries(found) }, parts.roots);
      found.set(rootId, place);
    } catch {
      missing.set(rootId, []);
    }
  };

  const direct = await Promise.all(
    rootIds.map(async (rootId) => {
      const place = `${location.replace(/\\+$/, "")}\\${parts.roots.get(rootId)?.name ?? rootId}`;
      try {
        const marked = rootInMarker(await parts.native.readMarker(place));
        const isIt =
          marked === null ? isEnough(await compareVideos(place, rootId, parts)) : marked === rootId;
        return isIt ? place : null;
      } catch {
        return null; // It is not there under this name.
      }
    }),
  );
  rootIds.forEach((rootId, index) => {
    if (direct[index]) accept(rootId, direct[index]);
  });

  const left = rootIds.filter((rootId) => !found.has(rootId) && !missing.has(rootId));
  if (left.length > 0) {
    const below = await findBelow(location, left, parts).catch((error: unknown) => {
      // What was found by name is still good.
      if (found.size > 0) return [];
      throw unreachable(location, error);
    });
    for (const rootId of left) {
      const places = placesFor(rootId, below);
      if (places.length === 1) accept(rootId, places[0]!);
      else missing.set(rootId, places);
    }
  }
  return { found, missing };
}
