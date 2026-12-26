/** Updates the discs from DVD Profiler by itself, when they changed there and nobody uses this PC. */
import { DISC_SHARDS, type LocalSettings } from "@vlm/core";
import { useEffect, useMemo, useRef } from "react";
import { useDiscs } from "./discs.ts";
import { isUpdating, updateAlone, type OwnUpdate, type UpdateParts } from "./dvd-profiler.ts";
import { services } from "./firebase.ts";
import { useWholeLibrary } from "./library-index.ts";
import { getLocalSettings, updateLocalSettings } from "./local-settings.ts";
import { closeNotice, notify } from "./notices.tsx";
import { isPlaying } from "./playback.ts";
import { native, type DvdProfilerCollection } from "./platform.ts";
import { go, href } from "./route.ts";
import { useSharedSettings } from "./shared-settings.ts";
import { plural } from "./text.ts";
import { usageMeter } from "./usage-meter.ts";
import { useWatching } from "./watching.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Looking at the files again and again could keep a drive from sleeping. */
const LOOK_EVERY = 60 * MINUTE;
const UNUSED_SECONDS = 5 * 60;

/** The one that the person chose, or the only one. */
export const chosenCollection = (
  collections: readonly DvdProfilerCollection[],
  folder: string | null,
): DvdProfilerCollection | undefined =>
  collections.find((one) => one.folder === folder) ??
  (collections.length === 1 ? collections[0] : undefined);

/** What an update needs, or null until all of it has loaded. */
export function useUpdateParts(): UpdateParts | null {
  const library = useWholeLibrary();
  const { whole } = useWatching();
  // Not those in useWatching, which are the defaults until the real ones have loaded.
  const shared = useSharedSettings(
    services && library.uid ? { db: services.db, uid: library.uid } : null,
  );
  const { collection } = useDiscs();
  return useMemo(() => {
    if (!services || !library.uid || !library.ready || !collection || !shared) return null;
    return {
      db: services.db,
      uid: library.uid,
      library,
      catalog: whole,
      saved: collection,
      settings: shared,
    };
  }, [library, whole, collection, shared]);
}

/** The first update is for the person to ask for, who then sees what it does. */
export const mayUpdateAlone = (
  { automatic, updatedAt, triedAt }: LocalSettings["dvdProfiler"],
  now: number,
): boolean =>
  // In either direction, because the clock may have been wrong.
  automatic && updatedAt !== null && (triedAt === null || Math.abs(now - triedAt) >= DAY);

let lookedAt = -Infinity;
let lastNotice: number | null = null;

/** Starts an update when all is right for it. Otherwise it returns null, and the next minute asks again. */
export async function updateWhenDue(
  latest: () => UpdateParts | null,
  now = Date.now(),
): Promise<OwnUpdate | null> {
  const { dvdProfiler } = getLocalSettings();
  if (!mayUpdateAlone(dvdProfiler, now) || Math.abs(now - lookedAt) < LOOK_EVERY) return null;
  if (!latest() || isUpdating() || isPlaying()) return null;
  if (usageMeter.backgroundRoom().writes < DISC_SHARDS) return null;
  if (!(await native.isUnused(UNUSED_SECONDS))) return null;
  const { isInstalled, isOpen, collections } = await native.findDvdProfiler();
  const source = chosenCollection(collections, dvdProfiler.folder);
  if (!isInstalled || !source || source.changedAt === dvdProfiler.collectionChangedAt) {
    lookedAt = now;
    return null;
  }
  // The person may still be adding discs.
  if (isOpen) return null;
  updateLocalSettings((settings) => ({ dvdProfiler: { ...settings.dvdProfiler, triedAt: now } }));
  return updateAlone(source, latest);
}

function tell(update: OwnUpdate): void {
  if (update.result === "same" || update.result === "later") return;
  // It stays, because nobody was there. Only the last one matters.
  if (lastNotice !== null) closeNotice(lastNotice);
  const open = (label: string, page: "discs" | "dvd-profiler") => ({
    stays: true,
    actions: [{ label, run: () => go(href(page)) }],
  });
  if (update.result === "failed") {
    const text = `The discs were not updated. ${update.message}`;
    lastNotice = notify({ text, isProblem: true, ...open("Show", "dvd-profiler") });
    return;
  }
  const { added, changed, removed } = update.preview.changes;
  if (update.result === "ask") {
    const text = `${plural(removed, "disc")} would be removed, because DVD Profiler no longer has them. Nothing is saved yet.`;
    lastNotice = notify({ text, ...open("Check", "dvd-profiler") });
    return;
  }
  const counts = [
    added > 0 && `${plural(added, "disc")} added`,
    changed > 0 && `${changed} changed`,
    removed > 0 && `${removed} removed`,
  ].filter((count) => count !== false);
  lastNotice = notify({
    text: `Updated from DVD Profiler: ${counts.join(", ")}.`,
    ...open("Show the discs", "discs"),
  });
}

/** Works while the app is open. Used once, by App. */
export function AutomaticDiscs(): null {
  const parts = useUpdateParts();
  const latest = useRef(parts);
  useEffect(() => {
    latest.current = parts;
  }, [parts]);
  useEffect(() => {
    let isRunning = false;
    const timer = setInterval(() => {
      if (isRunning) return;
      isRunning = true;
      updateWhenDue(() => latest.current)
        .then((update) => update && tell(update))
        .catch((error: unknown) => console.warn("The discs were not updated", error))
        .finally(() => (isRunning = false));
    }, MINUTE);
    return () => clearInterval(timer);
  }, []);
  return null;
}
