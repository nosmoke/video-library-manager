/** The library as items to browse, and single records for the pages that need more. */
import { buildCatalog, libraryPath, type Catalog } from "@vlm/core";
import { createContext, useContext, useEffect, useState } from "react";
import { services } from "./firebase.ts";
import { useLibrary } from "./library-index.ts";
import { doc, getDoc, getDocFromCache, onRecord, type Bytes } from "./metered.ts";

export const CatalogContext = createContext<Catalog>(buildCatalog(new Map(), new Map()));

/** Everything that the profile may see, for the pages of single titles and for looking things up. */
export const useCatalog = (): Catalog => useContext(CatalogContext);

/** Without the titles of the categories that the profile hides. */
export const ShownCatalogContext = createContext<Catalog>(buildCatalog(new Map(), new Map()));

/** For everything that lists or suggests titles. */
export const useShownCatalog = (): Catalog => useContext(ShownCatalogContext);

/** What a page of posters chooses from. Trailers are a category too, whatever they belong to. */
export function usePageCatalog(page: string): Catalog {
  const all = useCatalog();
  const shown = useShownCatalog();
  return page === "trailers" ? all : shown;
}

interface Schema<T> {
  safeParse: (data: unknown) => { data?: T | undefined };
}

/** Follows one record. Null while it loads, or if it does not exist or is damaged. */
export function useRecord<T>(collection: string, id: string | null, schema: Schema<T>): T | null {
  const { uid } = useLibrary();
  const [found, setFound] = useState<{ id: string; record: T | null } | null>(null);
  useEffect(() => {
    if (!services || !uid || id === null) return;
    return onRecord(
      doc(services.db, libraryPath(uid, collection, id)),
      (snapshot) => setFound({ id, record: schema.safeParse(snapshot.data()).data ?? null }),
      (error) => console.warn(`Could not read ${collection}`, error),
    );
  }, [uid, collection, id, schema]);
  return found && found.id === id ? found.record : null;
}

/** Images that were shown lately, as addresses of data in memory, and when each was made. */
const stills = new Map<string, { address: string; createdAt: number }>();
const MAX_STILLS = 400;

/** Scrolling past a poster quickly should not cost a read. */
const STILL_DELAY = 150;

/** Those on their way, so that two places that show the same one cost one read. */
const loading = new Map<string, Promise<string | null>>();

const createdAtOf = (snapshot: Awaited<ReturnType<typeof getDoc>>) =>
  Number(snapshot.get("createdAt") ?? 0);

async function fetchStill(uid: string, fileId: string, since: number): Promise<string | null> {
  const ref = doc(services!.db, libraryPath(uid, "thumbnails", fileId));
  let snapshot = await getDocFromCache(ref).catch(() => getDoc(ref));
  // A person has chosen another picture since this device kept this one.
  if (createdAtOf(snapshot) < since) snapshot = await getDoc(ref);
  const image = snapshot.get("image") as Bytes | undefined;
  if (!image) return null;
  const type = snapshot.get("mime") === "image/webp" ? "image/webp" : "image/jpeg";
  const address = URL.createObjectURL(new Blob([new Uint8Array(image.toUint8Array())], { type }));
  // To the end of the line.
  stills.delete(fileId);
  stills.set(fileId, { address, createdAt: Math.max(since, createdAtOf(snapshot)) });
  for (const [oldest, old] of stills) {
    if (stills.size <= MAX_STILLS) break;
    URL.revokeObjectURL(old.address);
    stills.delete(oldest);
  }
  return address;
}

const knownStill = (fileId: string, since: number): string | null => {
  const known = stills.get(fileId);
  return known && known.createdAt >= since ? known.address : null;
};

/**
 * The address of a still image: from this device if it was shown before and has not changed since
 * then.
 */
export async function loadStill(
  uid: string,
  fileId: string,
  since: number,
): Promise<string | null> {
  if (!services) return null;
  const known = knownStill(fileId, since);
  if (known) return known;
  const key = `${fileId} ${since}`;
  let request = loading.get(key);
  if (!request) {
    request = fetchStill(uid, fileId, since).finally(() => loading.delete(key));
    loading.set(key, request);
  }
  return request;
}

/** The still image of a video without a poster. */
export function useStill(fileId: string | null, since: number): string | null {
  const { uid } = useLibrary();
  const [, setLoaded] = useState<string | null>(null);
  const known = fileId === null ? null : knownStill(fileId, since);
  useEffect(() => {
    if (!uid || fileId === null || knownStill(fileId, since)) return;
    let gone = false;
    const timer = setTimeout(async () => {
      if ((await loadStill(uid, fileId, since)) && !gone) setLoaded(`${fileId} ${since}`);
    }, STILL_DELAY);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [uid, fileId, since]);
  return known;
}
