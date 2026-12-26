/**
 * Making a backup file and restoring one. The work goes on while other pages are open. It keeps to
 * the share of the free limits that background work has, and waits for the next day when that is
 * used up.
 */
import {
  BackupError,
  DAILY_LIMITS,
  BACKGROUND_SHARE,
  planRestore,
  readBackup,
  type Backup,
  type RestorePlan,
} from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import {
  OfflineError,
  readCurrent,
  readLibrary,
  restoreSteps,
  type Gate,
  type Step,
} from "./backup-records.ts";
import { EMPTY_INDEX, catchUp, type LibraryIndex } from "./library-index.ts";
import { notify } from "./notices.tsx";
import { appVersion, saveFile } from "./platform.ts";
import type { Store } from "./shared-settings.ts";
import { usageMeter } from "./usage-meter.ts";

export interface RestorePreview {
  backup: Backup;
  /** With `undo`, also what was identified since the backup goes back. */
  plans: Record<"keep" | "undo", { plan: RestorePlan; writes: number; deletes: number }>;
}

export type BackupState =
  | { step: "idle" }
  | { step: "saving"; done: number; total: number; waitsUntil: number | null }
  | { step: "saved"; file: { name: string; contents: Blob }; videos: number; damaged: number }
  | { step: "reading"; waitsUntil: number | null }
  | { step: "ready"; preview: RestorePreview }
  | { step: "restoring"; done: number; total: number; waitsUntil: number | null }
  | { step: "restored"; damaged: number }
  /** With `goOn`, the rest of a restore can be tried again. */
  | { step: "failed"; message: string; goOn: (() => void) | null };

let state: BackupState = { step: "idle" };
/** Changes with every start and stop, so that older work notices that it is over. */
let round = 0;
let library: LibraryIndex = EMPTY_INDEX;
const listeners = new Set<() => void>();
function show(next: BackupState): void {
  state = next;
  for (const listener of listeners) listener();
}
export const useBackupState = (): BackupState =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );

/** Identification waits meanwhile, so that it does not change what is copied or put back. */
export const isBackupBusy = (): boolean => isBackupStep(state.step);
export const isBackupStep = (step: BackupState["step"]): boolean =>
  step === "saving" || step === "restoring";

/** Gives the work the library of the signed-in account, and ends it with the session. Used by App. */
export function useBackupLibrary(whole: LibraryIndex, uid: string | null): void {
  useEffect(() => {
    library = whole;
  }, [whole]);
  useEffect(() => {
    if (uid) return stopBackup;
  }, [uid]);
}

class Stopped extends Error {}

export function stopBackup(): void {
  round++;
  show({ step: "idle" });
}

const POLL_MS = 20_000;
const codeOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error ? error.code : null;

/** Waits until today's share has room for a step, or fails when the work was stopped. */
function gateFor(own: number, waits: (until: number | null) => void): Gate {
  return async ({ reads = 0, writes = 0, deletes = 0 }) => {
    for (let isWaiting = false; ; isWaiting = true) {
      if (own !== round) throw new Stopped();
      const room = usageMeter.room();
      const hasRoom =
        room.reads >= reads &&
        room.writes >= writes &&
        DAILY_LIMITS.deletes * BACKGROUND_SHARE - usageMeter.get().today.deletes >= deletes;
      if (hasRoom) {
        if (isWaiting) waits(null);
        return;
      }
      waits(room.resetsAt.getTime());
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };
}

const OFFLINE = "There is no connection to the database. Check the internet connection.";
function describe(error: unknown): string {
  if (error instanceof OfflineError || codeOf(error) === "unavailable") return OFFLINE;
  if (codeOf(error) === "resource-exhausted")
    return "Today’s free Firebase limit is used up. Try again after the reset, which the Usage page shows.";
  if (error instanceof BackupError)
    return error.problem === "newer"
      ? "This backup was made by a newer version of the app. Update this one first."
      : "This file is not a backup of this app, or it is damaged.";
  return error instanceof Error ? error.message : String(error);
}

/** Reads the whole library and offers it as a file. */
export async function makeBackup(store: Store): Promise<void> {
  if (isBackupBusy()) return;
  const own = ++round;
  let done = 0;
  // Each series also has a list of episodes. Marks and history come on top, but are few.
  const total = estimateReads(library);
  let waitsUntil: number | null = null;
  const update = () => show({ step: "saving", done, total: Math.max(total, done), waitsUntil });
  update();
  try {
    const gate = gateFor(own, (until) => {
      waitsUntil = until;
      update();
    });
    const videos = library.files.size;
    const builder = await readLibrary(store, gate, (count) => {
      if (own !== round) return;
      done = count;
      update();
    });
    const now = new Date();
    const contents = await packText(builder.finish(appVersion, now.getTime()));
    if (own !== round) return;
    const file = { name: backupName(now), contents };
    show({ step: "saved", file, videos, damaged: builder.damaged });
    await saveBackupFile(store.uid, file);
  } catch (error) {
    fail(own, error, null);
  }
}

export const estimateReads = ({ titles, files }: LibraryIndex): number =>
  titles.size + files.size + [...titles.values()].filter(({ kind }) => kind === "series").length;

export async function saveBackupFile(
  uid: string,
  { name, contents }: { name: string; contents: Blob },
): Promise<void> {
  try {
    if (!(await saveFile(name, contents))) return;
    localStorage.setItem(lastKey(uid), String(Date.now()));
    show({ ...state });
  } catch (error) {
    console.error("The backup file could not be written", error);
    notify({ text: "The file could not be saved there. Choose another folder.", isProblem: true });
  }
}
const lastKey = (uid: string) => `vlm.backup.${uid}`;
/** When a backup was last saved from this device, or null. */
export const lastBackup = (uid: string): number | null =>
  Number(localStorage.getItem(lastKey(uid))) || null;

const two = (value: number) => String(value).padStart(2, "0");
const backupName = (at: Date): string =>
  `video-library-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` +
  `-${two(at.getHours())}${two(at.getMinutes())}.json.gz`;

export function packText(text: string): Promise<Blob> {
  const packed = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(packed).blob();
}

/** Also takes the file after a browser or a person unpacked it. */
export async function unpackText(file: Blob): Promise<string> {
  const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (start[0] !== 0x1f || start[1] !== 0x8b) return file.text();
  try {
    return await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text();
  } catch {
    throw new BackupError("not-a-backup");
  }
}

/** Reads a backup file, and works out what restoring it would change. Changes nothing. */
export async function openBackup(store: Store, file: Blob): Promise<void> {
  if (isBackupBusy()) return;
  const own = ++round;
  show({ step: "reading", waitsUntil: null });
  try {
    const backup = readBackup(await unpackText(file));
    const gate = gateFor(own, (waitsUntil) => show({ step: "reading", waitsUntil }));
    const current = await readCurrent(store, gate, backup);
    if (own !== round) return;
    const planOf = (undo: boolean) => {
      const plan = planRestore(backup, current, { undo });
      return { plan, ...costOf(restoreSteps(store, plan)) };
    };
    show({
      step: "ready",
      preview: { backup, plans: { keep: planOf(false), undo: planOf(true) } },
    });
  } catch (error) {
    fail(own, error, null);
  }
}

const costOf = (steps: Step[]) => ({
  writes: steps.reduce((sum, { writes }) => sum + writes, 0),
  deletes: steps.reduce((sum, { deletes }) => sum + deletes, 0),
});

export async function restore(
  store: Store,
  { backup, plans }: RestorePreview,
  undo: boolean,
): Promise<void> {
  const { plan } = plans[undo ? "undo" : "keep"];
  await runSteps(restoreSteps(store, plan), 0, backup.damaged);
}

async function runSteps(steps: Step[], from: number, damaged: number): Promise<void> {
  if (isBackupBusy()) return;
  const own = ++round;
  const sum = (some: Step[]) =>
    some.reduce((all, { writes, deletes }) => all + writes + deletes, 0);
  const total = sum(steps);
  let at = from;
  let waitsUntil: number | null = null;
  const update = () =>
    show({ step: "restoring", done: sum(steps.slice(0, at)), total, waitsUntil });
  const gate = gateFor(own, (until) => {
    waitsUntil = until;
    update();
  });
  update();
  try {
    for (; at < steps.length; at++) {
      await gate(steps[at]!);
      update();
      await steps[at]!.run();
      if (own !== round) return;
    }
    catchUp();
    show({ step: "restored", damaged });
    notify({ text: "Your library is restored" });
  } catch (error) {
    fail(own, error, () => void runSteps(steps, at, damaged));
  }
}

function fail(own: number, error: unknown, goOn: (() => void) | null): void {
  if (own !== round || error instanceof Stopped) return;
  console.error("The backup or restore stopped", error);
  const message = describe(error);
  show({ step: "failed", message, goOn });
  notify({ text: goOn ? "Restoring stopped before the end" : message, isProblem: true });
}
