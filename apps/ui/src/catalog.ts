/** The library as items to browse, and single records for the pages that need more. */
import { buildCatalog, libraryPath, type Catalog } from "@vlm/core";
import { createContext, useContext, useEffect, useState } from "react";
import { services } from "./firebase.ts";
import { useLibrary } from "./library-index.ts";
import { doc, getDoc, getDocFromCache, onRecord, type Bytes } from "./metered.ts";

export const CatalogContext = createContext<Catalog>(buildCatalog(new Map(), new Map()));

export const useCatalog = (): Catalog => useContext(CatalogContext);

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

/** Images that were shown lately, as addresses of data in memory. */
const stills = new Map<string, string>();
const MAX_STILLS = 400;

/** Scrolling past a poster quickly should not cost a read. */
const STILL_DELAY = 150;

/** Those on their way, so that two places that show the same one cost one read. */
const loading = new Map<string, Promise<string | null>>();

async function fetchStill(uid: string, fileId: string): Promise<string | null> {
  const ref = doc(services!.db, libraryPath(uid, "thumbnails", fileId));
  const snapshot = await getDocFromCache(ref).catch(() => getDoc(ref));
  const image = snapshot.get("image") as Bytes | undefined;
  if (!image) return null;
  const type = snapshot.get("mime") === "image/webp" ? "image/webp" : "image/jpeg";
  const address = URL.createObjectURL(new Blob([new Uint8Array(image.toUint8Array())], { type }));
  stills.set(fileId, address);
  for (const [oldest, old] of stills) {
    if (stills.size <= MAX_STILLS) break;
    URL.revokeObjectURL(old);
    stills.delete(oldest);
  }
  return address;
}

/** The address of a still image: from this device if it was shown before. */
export async function loadStill(uid: string, fileId: string): Promise<string | null> {
  if (!services) return null;
  const known = stills.get(fileId);
  if (known) return known;
  let request = loading.get(fileId);
  if (!request) {
    request = fetchStill(uid, fileId).finally(() => loading.delete(fileId));
    loading.set(fileId, request);
  }
  return request;
}

/** The still image of a video without a poster. */
export function useStill(fileId: string | null): string | null {
  const { uid } = useLibrary();
  const [, setLoaded] = useState<string | null>(null);
  const known = fileId === null ? null : (stills.get(fileId) ?? null);
  useEffect(() => {
    if (!uid || fileId === null || stills.has(fileId)) return;
    let gone = false;
    const timer = setTimeout(async () => {
      if ((await loadStill(uid, fileId)) && !gone) setLoaded(fileId);
    }, STILL_DELAY);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [uid, fileId]);
  return known;
}
