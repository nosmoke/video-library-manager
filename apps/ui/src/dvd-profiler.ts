/**
 * Updates the discs from DVD Profiler: exports, matches, and waits until the person has seen the
 * result before anything is saved. It goes on while other pages are open.
 */
import {
  DAILY_LIMITS,
  DISC_SHARDS,
  createTmdb,
  createTvmaze,
  decodeExport,
  discChanges,
  groupDiscs,
  isShown,
  matchDiscs,
  readExport,
  type Catalog,
  type Disc,
  type DiscCollection,
  type SharedSettings,
} from "@vlm/core";
import { useSyncExternalStore } from "react";
import { removeUnusedTitles, saveDiscs } from "./discs.ts";
import type { LibraryIndex } from "./library-index.ts";
import { updateLocalSettings } from "./local-settings.ts";
import type { Firestore } from "./metered.ts";
import { native, type DvdProfilerCollection } from "./platform.ts";
import { usageMeter } from "./usage-meter.ts";

export interface UpdateParts {
  db: Firestore;
  uid: string;
  library: LibraryIndex;
  /** Of the whole library, whatever the profile. */
  catalog: Catalog;
  saved: DiscCollection;
  settings: SharedSettings;
}

export interface Preview {
  discs: Map<string, Disc>;
  /** Movies and series, each counted once. */
  titles: { video: number; discOnly: number; check: number };
  /** Discs that were added, changed or removed since the last update. */
  changes: { added: number; changed: number; removed: number };
  leftOut: { boxSets: number; withoutProfile: number; notOwned: number };
  /** Discs that TMDB was not asked about, and why. */
  notLookedUp: { count: number; reason: string } | null;
  /** Null for a file that the person chose. */
  source: DvdProfilerCollection | null;
}

export type UpdateState =
  | { step: "idle" }
  | { step: "exporting" }
  | { step: "matching"; done: number; total: number }
  /** `problem` says why saving failed. The result stays, so that saving can be tried again. */
  | { step: "ready"; preview: Preview; problem: string | null }
  | { step: "saving"; preview: Preview }
  | { step: "saved"; discs: number }
  | { step: "failed"; message: string };

const PROBLEMS: Record<string, string> = {
  "dvd-profiler-not-installed": "DVD Profiler was not found on this PC.",
  "dvd-profiler-open": "DVD Profiler is open. Close it, and try again.",
  "dvd-profiler-not-finished":
    "DVD Profiler has not finished after 15 minutes. If it shows a question, answer it or close it, and try again.",
  "dvd-profiler-no-export":
    "DVD Profiler closed without exporting. Export the collection yourself in DVD Profiler, and choose the file here.",
};

let state: UpdateState = { step: "idle" };
const listeners = new Set<() => void>();
function show(next: UpdateState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const useUpdateState = (): UpdateState =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );

/** What the last try found, saved or not, so that the next one need not ask TMDB again. */
let lastFound: { uid: string; discs: ReadonlyMap<string, Disc> } | null = null;

const isBusy = () => ["exporting", "matching", "saving"].includes(state.step);
/** Whether something runs, or a result waits for the person. */
export const isUpdating = (): boolean => isBusy() || state.step === "ready";

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  show({ step: "failed", message: PROBLEMS[message] ?? message });
}

export async function updateFrom(
  source: DvdProfilerCollection | "file",
  parts: UpdateParts,
): Promise<void> {
  if (isBusy()) return;
  try {
    let bytes: ArrayBuffer;
    if (source === "file") bytes = await native.pickDvdExport();
    else {
      show({ step: "exporting" });
      bytes = await native.exportDvdProfiler(source.folder);
    }
    if (source === "file" && new Uint8Array(bytes).length === 0) return;
    // Exporting should not write to the discs, but if it ever does, that is not a new change.
    const read = source === "file" ? null : await asItIsNow(source);
    show({ step: "matching", done: 0, total: 0 });
    const preview = await match(new Uint8Array(bytes), parts);
    lastFound = { uid: parts.uid, discs: preview.discs };
    show({
      step: "ready",
      preview: { ...preview, source: read },
      problem: null,
    });
  } catch (error) {
    fail(error);
  }
}

async function asItIsNow(source: DvdProfilerCollection): Promise<DvdProfilerCollection> {
  const found = await native.findDvdProfiler().catch(() => null);
  return found?.collections.find(({ folder }) => folder === source.folder) ?? source;
}

async function match(
  bytes: Uint8Array,
  { uid, library, catalog, saved, settings }: UpdateParts,
): Promise<Omit<Preview, "source">> {
  const { discs: facts, ...leftOut } = readExport(decodeExport(bytes));
  const { discs, problem, notLookedUp } = await matchDiscs({
    discs: facts,
    known: lastFound?.uid === uid ? new Map([...saved.discs, ...lastFound.discs]) : saved.discs,
    titles: library.titles,
    sources: settings.tmdbKey
      ? { tmdb: createTmdb(settings.tmdbKey), tvmaze: createTvmaze(), tmdbForClaude: false }
      : null,
    country: settings.ratingCountry,
    now: Date.now(),
    progress: (done, total) => show({ step: "matching", done, total }),
  });
  const groups = groupDiscs({ discs, answers: saved.answers }, library.titles, catalog, false);
  const changes = [...discChanges(saved.discs, discs)];
  const removed = changes.filter(([, packed]) => packed === null).length;
  const added = changes.filter(([id]) => !saved.discs.has(id)).length;
  return {
    discs,
    titles: {
      video: groups.filter(isShown.video).length,
      discOnly: groups.filter(isShown["disc-only"]).length,
      check: groups.filter(isShown.check).length,
    },
    changes: { added, removed, changed: changes.length - added - removed },
    leftOut,
    notLookedUp:
      notLookedUp > 0
        ? { count: notLookedUp, reason: problem?.message ?? "There is no TMDB key." }
        : null,
  };
}

/** `saved` is what is there now, because another device may have changed it meanwhile. */
export async function saveUpdate(
  { db, uid, library, saved }: Pick<UpdateParts, "db" | "uid" | "library" | "saved">,
  preview: Preview,
): Promise<void> {
  if (isBusy()) return;
  const changes = discChanges(saved.discs, preview.discs);
  const stay = (problem: string) => show({ step: "ready", preview, problem });
  // A person asks for this and it takes few writes, so it may use what background work leaves free.
  if (changes.size > 0 && usageMeter.get().today.writes + DISC_SHARDS > DAILY_LIMITS.writes) {
    stay(
      "Today’s free Firebase limit is used up. Leave the app open, and save after " +
        `${usageMeter.room().resetsAt.toLocaleString()}.`,
    );
    return;
  }
  show({ step: "saving", preview });
  try {
    await saveDiscs({ db, uid }, changes);
    removeUnusedTitles({ db, uid }, library, saved, {
      discs: preview.discs,
      answers: saved.answers,
    }).catch((error: unknown) => console.warn("Unused titles were not removed", error));
    remember(preview);
    show({ step: "saved", discs: preview.discs.size });
  } catch (error) {
    console.error("The discs could not be saved", error);
    stay("The discs could not be saved. Try again in a moment.");
  }
}

function remember({ source }: Preview): void {
  updateLocalSettings(({ dvdProfiler }) => ({
    dvdProfiler: {
      ...dvdProfiler,
      updatedAt: Date.now(),
      collectionChangedAt: source?.changedAt ?? null,
      ...(source && { folder: source.folder }),
    },
  }));
}

/** More than this is rarely meant, so a person has to look at it first. */
const MOST_REMOVED_ALONE = 20;

export type OwnUpdate =
  | { result: "saved"; preview: Preview }
  | { result: "same" }
  /** The result waits on the page of DVD Profiler. */
  | { result: "ask"; preview: Preview }
  /** The next day tries again. */
  | { result: "later" }
  | { result: "failed"; message: string };

/** An update that nobody asked for. It saves only when a disc really changed. */
export async function updateAlone(
  source: DvdProfilerCollection,
  latest: () => UpdateParts | null,
): Promise<OwnUpdate> {
  const before = latest();
  if (!before || isUpdating()) return { result: "later" };
  await updateFrom(source, before);
  const now = state as UpdateState;
  if (now.step === "failed") return { result: "failed", message: now.message };
  const parts = latest();
  if (now.step !== "ready" || !parts) return { result: "later" };
  const { preview } = now;
  const { added, changed, removed } = preview.changes;
  // What TMDB could not be asked about would be shown without its movie or series.
  if (preview.notLookedUp && parts.settings.tmdbKey) {
    cancelUpdate();
    return { result: "later" };
  }
  if (added + changed + removed === 0) {
    remember(preview);
    cancelUpdate();
    return { result: "same" };
  }
  if (removed > MOST_REMOVED_ALONE) return { result: "ask", preview };
  await saveUpdate(parts, preview);
  if ((state as UpdateState).step === "saved") return { result: "saved", preview };
  cancelUpdate();
  return { result: "later" };
}

export function cancelUpdate(): void {
  if (!isBusy()) show({ step: "idle" });
}
