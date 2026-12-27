/**
 * Scans the library folders of this PC: lists them, opens new and changed
 * files, and saves the differences in batches. It stops before the daily limit
 * and goes on after the reset. packages/core/src/scan.ts decides what changed.
 */
import {
  MARKER_FILE_NAME,
  describeTracks,
  findGone,
  filesByPlace,
  isAudioFile,
  isDisc,
  isInFolder,
  isUnchanged,
  isWanted,
  markerFileSchema,
  matchSubtitles,
  missingListed,
  needsAtmos,
  needsHdr,
  quality,
  needsTracks,
  newFileId,
  partsOfDiscs,
  placeKey,
  planScan,
  shardOf,
  shortSubtitles,
  shortTracks,
  type Change,
  type FileEntry,
  type LibraryRoot,
  type Listed,
  type ListedRoot,
  type SubtitleTrack,
} from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import { fileWriter, type FileWriter } from "./library-files.ts";
import { catchUp, type LibraryIndex } from "./library-index.ts";
import { forgetLocation, getLocalSettings } from "./local-settings.ts";
import type { Firestore } from "./metered.ts";
import { can, native, type FolderAccess } from "./platform.ts";
import { scanStore, type ScanMemory, type ScanStore } from "./scan-store.ts";
import { readTracks } from "./tracks.ts";
import { usageMeter } from "./usage-meter.ts";

const FILES_PER_READ = 40;
const FILES_PER_BATCH = 400;
/** Each of these files is opened first. */
const TRACKS_PER_BATCH = 100;
/** Names that often go with Dolby Atmos or HDR. */
const PROMISING = /\b(atmos|hdr\w*|hlg|dv|dovi|dolby.?vision)\b/i;
/** Not worth a batch; also leaves room for the index records and the usage counts. */
const SMALLEST_ROOM = 50;
const REMEMBER_EVERY = 15_000;
const STALLED_AFTER = 30_000;
const TRY_AGAIN_AFTER = 20_000;
/** Google resets "around" midnight. */
const AFTER_RESET = 10 * 60_000;
/** When to go on with a scan that did not reach its end. Also kept while one runs, in case the app is closed. */
const CONTINUE_KEY = "vlm.scanContinuesAt";
/** Without any progress for this long, such as on a drive that hangs, nothing else waits for a scan. */
const STUCK_AFTER = 15 * 60_000;

export type Roots = ReadonlyMap<string, LibraryRoot>;
/** Stands for the library folders until the server has sent them. */
export const NO_ROOTS: Roots = new Map();

export interface ScanProblem {
  rootId: string;
  /** Null when it concerns the whole folder. */
  path: string | null;
  reason: string;
}

export interface ScanResult {
  finishedAt: number;
  added: number;
  /** Videos that are now a part of a DVD or Blu-ray disc, and no longer listed by themselves. */
  joined: number;
  moved: number;
  replaced: number;
  returned: number;
  missing: number;
  /** Known videos whose audio tracks or subtitles were read again. */
  tracks: number;
  problems: ScanProblem[];
}

export type ScanStatus =
  | { state: "idle"; result: ScanResult | null }
  | { state: "listing" }
  | { state: "reading"; done: number; total: number }
  /** `stalled`: Firebase has not confirmed a batch for a while. */
  | { state: "saving"; done: number; total: number; stalled: boolean }
  | { state: "tracks"; done: number; total: number; stalled: boolean }
  | { state: "removing"; done: number; total: number; stalled: boolean }
  /** A limit is near. How many videos are left is not known after a restart. */
  | { state: "paused"; until: number; left: number | null; isMonthly?: boolean }
  | { state: "failed"; message: string };

type Room = Pick<
  ReturnType<typeof usageMeter.room>,
  "reads" | "writes" | "deletes" | "resetsAt"
> & { isMonthly?: boolean };

export interface ScannerParts {
  folders: FolderAccess;
  store: ScanStore;
  locations: () => Record<string, string>;
  /** Drops the location of a folder that is no longer in the library. */
  forget: (rootId: string) => void;
  room: () => Room;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

interface Connection {
  uid: string;
  writer: FileWriter;
}

const NOTHING: Omit<ScanResult, "finishedAt" | "problems"> = {
  added: 0,
  joined: 0,
  moved: 0,
  replaced: 0,
  returned: 0,
  missing: 0,
  tracks: 0,
};

class Stopped extends Error {}

/** Firestore gives up after a few attempts, but this may pass: no connection, or the daily limit. */
const mayPass = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  /^(unavailable|resource-exhausted|deadline-exceeded|aborted)$/.test(String(error.code));

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The library folder a marker file names, or null if it is not one of ours. */
export function rootInMarker(text: string | null): string | null {
  if (text === null) return null;
  try {
    return markerFileSchema.parse(JSON.parse(text)).rootId;
  } catch {
    return null;
  }
}

export const markerFor = (rootId: string): string =>
  JSON.stringify({ app: "video-library-manager", rootId }, null, 2);

export class Scanner {
  private readonly parts: ScannerParts;
  private readonly listeners = new Set<() => void>();
  private readonly finished = new Set<(result: ScanResult) => void>();
  private status: ScanStatus = { state: "idle", result: null };
  private connection: Connection | null = null;
  private library: ReadonlyMap<string, FileEntry> | null = null;
  private roots: Roots | null = null;
  /** Folders added here that the list of all folders does not show yet. */
  private readonly expected = new Set<string>();
  private startedAt: number | null = null;
  private busy = false;
  private stopping = false;
  /** Ends a wait for the server. */
  private stopWaiting = () => {};
  private lastRemembered = 0;
  private lastProgress = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(parts: ScannerParts) {
    this.parts = parts;
  }

  connect(connection: Connection | null): void {
    if (connection?.uid !== this.connection?.uid) {
      // A paused scan still continues when the same person is back.
      this.interrupt();
      this.library = null;
      this.show({ state: "idle", result: null });
    }
    this.connection = connection;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // A clock that is checked, because a long timer does not survive a sleeping PC.
    if (connection) this.timer = setInterval(() => this.continueIfDue(), 60_000);
  }

  /** The files as the compact index has them now; null until it is loaded. */
  setLibrary(files: ReadonlyMap<string, FileEntry> | null): void {
    const first = this.library === null && files !== null;
    this.library = files;
    if (first) this.continueIfDue();
  }

  /** The library folders of all PCs; null until the server has sent them. */
  setRoots(roots: Roots | null): void {
    this.roots = roots;
    for (const rootId of roots?.keys() ?? []) this.expected.delete(rootId);
  }

  expectRoot(rootId: string): void {
    this.expected.add(rootId);
  }

  /** When this app last began a scan, whether or not that ran to its end. */
  get lastStartedAt(): number | null {
    return this.startedAt;
  }

  /** Why another PC's work keeps this one from scanning a folder, or null. */
  private blocked(rootId: string): string | null {
    if (!this.roots || this.expected.has(rootId)) return null;
    const root = this.roots.get(rootId);
    if (!root) return "It was taken out of the library, so this PC no longer scans it.";
    return root.removing ? "It is being taken out of the library." : null;
  }

  /** When an unfinished scan goes on; 0 when there is none. */
  private get continuesAt(): number {
    return Number(this.parts.storage.getItem(CONTINUE_KEY)) || 0;
  }

  private continueIfDue(): void {
    const at = this.continuesAt;
    if (at === 0 || this.busy) return;
    if (Date.now() >= at) void this.scan();
    else if (this.status.state === "idle")
      this.show({ state: "paused", until: at, left: null, ...this.whichLimit() });
  }

  /**
   * Whether other work in the background waits, because it needs the same daily limit and works
   * better with a library that is up to date. A scan that failed or was stopped holds up nothing.
   */
  goesFirst(): boolean {
    if (this.busy) return Date.now() - this.lastProgress < STUCK_AFTER;
    return this.continuesAt > 0;
  }

  get = (): ScanStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onFinished(listener: (result: ScanResult) => void): () => void {
    this.finished.add(listener);
    return () => this.finished.delete(listener);
  }

  private show(status: ScanStatus): void {
    this.status = status;
    this.lastProgress = Date.now();
    for (const listener of this.listeners) listener();
  }

  /** Stops after the current step. What is saved stays saved. */
  stop(): void {
    this.parts.storage.removeItem(CONTINUE_KEY);
    if (this.busy) this.interrupt();
    else if (this.status.state === "paused") this.show({ state: "idle", result: null });
  }

  private interrupt(): void {
    if (!this.busy) return;
    this.stopping = true;
    this.stopWaiting();
  }

  private checkStopped(): void {
    if (this.stopping) throw new Stopped();
  }

  /** How many records can still be written today, each of which is read first. */
  private get roomLeft(): number {
    const { writes, reads } = this.parts.room();
    return Math.min(writes, reads);
  }

  private whichLimit(): { isMonthly?: true } {
    return this.parts.room().isMonthly ? { isMonthly: true } : {};
  }

  private pause(left: number | null): void {
    const until = this.parts.room().resetsAt.getTime() + AFTER_RESET;
    this.parts.storage.setItem(CONTINUE_KEY, String(until));
    this.show({ state: "paused", until, left, ...this.whichLimit() });
  }

  /** Runs one job at a time. False when it could not start. */
  private async run(work: (connection: Connection) => Promise<void>): Promise<boolean> {
    if (this.busy || !this.connection || !this.library) return false;
    this.busy = true;
    this.stopping = false;
    try {
      await work(this.connection);
    } catch (error) {
      if (error instanceof Stopped) this.show({ state: "idle", result: null });
      else {
        console.error("The scan stopped", error);
        this.show({ state: "failed", message: messageOf(error) });
      }
    } finally {
      this.busy = false;
    }
    return true;
  }

  scan(): Promise<boolean> {
    return this.run(async (connection) => {
      this.show({ state: "listing" });
      this.startedAt = Date.now();
      this.parts.storage.setItem(CONTINUE_KEY, String(this.startedAt));
      try {
        const memory = await this.parts.store.load(connection.uid);
        try {
          await this.scanWith(connection, memory);
        } finally {
          await this.parts.store.save(connection.uid, memory);
        }
      } catch (error) {
        // Signing out only interrupts it. After a failure, the next scan is a new one.
        if (!(error instanceof Stopped)) this.parts.storage.removeItem(CONTINUE_KEY);
        throw error;
      }
    });
  }

  private async scanWith({ uid, writer }: Connection, memory: ScanMemory): Promise<void> {
    // Changes that other PCs make from here on are found when saving.
    const library = this.library!;
    const problems: ScanProblem[] = [];
    const listed: ListedRoot[] = [];
    const locations = this.parts.locations();
    for (const [rootId, location] of Object.entries(locations)) {
      this.checkStopped();
      try {
        const reason = this.blocked(rootId);
        if (reason) {
          if (!this.roots!.has(rootId)) this.parts.forget(rootId);
          throw new Error(reason);
        }
        listed.push(await this.list(rootId, location, problems));
      } catch (error) {
        problems.push({ rootId, path: null, reason: messageOf(error) });
      }
    }
    await this.inspect(uid, listed, locations, memory, problems);
    // Only opening them tells which music files stay out. The memory keeps that, and nothing else does.
    const roots = listed.map((root) => ({
      ...root,
      files: root.files.filter(({ path }) =>
        isWanted(path, memory.facts.get(placeKey(root.rootId, path))),
      ),
    }));

    const parts = partsOfDiscs(roots, library);
    const known = new Map(library);
    for (const id of parts) known.delete(id);
    if (!(await this.learnContents(writer, roots, known, memory))) {
      this.pause(null);
      return;
    }
    const plan = await planScan({ roots, known, ...memory });
    const beside = subtitleFiles(roots);
    for (const change of plan) {
      if (change.kind === "missing" || (change.kind === "updated" && !change.replaced)) continue;
      const { tracks } = change.facts;
      // Undefined was not read, so identification or a later scan does it.
      if (tracks !== undefined)
        change.tracks = describeTracks(
          tracks,
          beside.get(placeKey(change.rootId, change.path)) ?? [],
        );
    }
    // Files that share an index record are saved together, which saves writes. Discs
    // go first, because the files that they replace leave the library after that.
    const order = (change: Change) =>
      `${change.kind === "added" && isDisc(change.path) ? 0 : 1}${shardOf(change.id)}`;
    const changes = plan
      .map((change) => ({ change, key: order(change) }))
      .toSorted((a, b) => a.key.localeCompare(b.key))
      .map(({ change }) => change);
    const firstOther = changes.findIndex((change) => order(change).startsWith("1"));
    const discs = firstOther < 0 ? changes.length : firstOther;

    const counts = { ...NOTHING };
    const inLibrary = new Set(filesByPlace(known).keys());
    let joined = parts.length === 0;
    for (let done = 0; done < changes.length || !joined;) {
      this.checkStopped();
      if (!joined && done >= discs) {
        joined = true;
        const saved = roots.map(({ rootId, files }) => ({
          rootId,
          files: files.filter(({ path }) => inLibrary.has(placeKey(rootId, path))),
        }));
        const replaced = new Set(partsOfDiscs(saved, library));
        // What finds no room today is done by the next scan.
        counts.joined = await this.remove(
          writer,
          parts.filter((id) => replaced.has(id)),
          library,
        );
        continue;
      }
      const room = this.roomLeft;
      if (room < SMALLEST_ROOM) {
        this.pause(changes.length - done);
        return;
      }
      const next = changes.slice(done, done + Math.min(FILES_PER_BATCH, room - 40));
      const batch = next.filter(
        (change) => change.kind === "missing" || this.blocked(change.rootId) === null,
      );
      // Say so, or the result would look as if nothing had changed there.
      for (const change of next) {
        if (change.kind === "missing") continue;
        const reason = this.blocked(change.rootId);
        const told = problems.some(({ rootId, path }) => rootId === change.rootId && path === null);
        if (reason && !told) problems.push({ rootId: change.rootId, path: null, reason });
      }
      const progress = { state: "saving", done, total: changes.length } as const;
      const outcomes = await this.confirmed(progress, () => writer.save(batch, known));
      for (const change of batch) {
        const outcome = outcomes.get(change.id);
        if (outcome === "saved") count(counts, change);
        if (outcome === "conflict" || change.kind === "missing") continue;
        const { size, fingerprint } = change.facts;
        memory.saved.set(change.id, { size, fingerprint });
        inLibrary.add(placeKey(change.rootId, change.path));
      }
      await this.remember(uid, memory);
      done += next.length;
    }
    const current = new Set([...known.keys(), ...changes.map(({ id }) => id)]);
    for (const id of memory.saved.keys()) if (!current.has(id)) memory.saved.delete(id);

    if (roots.length > 0) {
      const last = { state: "saving", done: changes.length, total: changes.length } as const;
      const ids = roots.map(({ rootId }) => rootId).filter((id) => this.blocked(id) === null);
      await this.confirmed(last, () => writer.markScanned(ids));
    }
    await this.addListed(writer, roots);
    const left = await this.followTracks(writer, roots, beside, memory, counts);
    if (left > 0) {
      this.pause(left);
      return;
    }
    const result = { finishedAt: Date.now(), ...counts, problems };
    this.parts.storage.removeItem(CONTINUE_KEY);
    this.show({ state: "idle", result });
    for (const listener of this.finished) listener(result);
  }

  /** Removes as many as today's limit allows, and returns how many. */
  private async remove(
    writer: FileWriter,
    ids: string[],
    library: ReadonlyMap<string, FileEntry>,
  ): Promise<number> {
    const sorted = ids
      .map((id) => ({ id, shard: shardOf(id) }))
      .toSorted((a, b) => a.shard.localeCompare(b.shard))
      .map(({ id }) => id);
    let done = 0;
    while (done < sorted.length) {
      this.checkStopped();
      const { deletes, writes } = this.parts.room();
      // A file with a still image takes two deletes.
      const size = Math.min(FILES_PER_BATCH, Math.floor(deletes / 2));
      if (size === 0 || writes < SMALLEST_ROOM) break;
      const batch = sorted.slice(done, done + size);
      const progress = { state: "removing", done, total: sorted.length } as const;
      await this.confirmed(progress, () => writer.remove(batch, library));
      done += batch.length;
    }
    return done;
  }

  /** Lists one folder, after making sure that it is the right one. */
  private async list(
    rootId: string,
    location: string,
    problems: ScanProblem[],
  ): Promise<ListedRoot> {
    const { folders } = this.parts;
    const marker = await folders.readMarker(location);
    const found = rootInMarker(marker);
    if (found !== null && found !== rootId)
      throw new Error("This is now a different library folder. Nothing in it was changed.");
    const { files, subtitles, unreadable, unusableNames } = await folders.listVideos(location);

    if (found === null) {
      // Without a marker, another disk may have taken this drive letter.
      const listed = new Set(files.map(({ path }) => placeKey(rootId, path)));
      const expected = [...this.library!.values()].filter(
        (file) => file.rootId === rootId && !file.missing,
      );
      if (
        expected.length > 0 &&
        !expected.some((file) => listed.has(placeKey(rootId, file.path))) &&
        partsOfDiscs([{ rootId, files }], this.library!).length === 0
      )
        throw new Error(
          "None of its known videos are there, so this looks like another disk or an empty " +
            "folder. Nothing was changed.",
        );
      // Only the PC that holds the folder may be allowed to write there.
      if (marker === null)
        await folders
          .writeMarker(location, markerFor(rootId))
          .catch((error: unknown) => console.info(`No ${MARKER_FILE_NAME} was written`, error));
    }
    for (const path of unreadable)
      problems.push({ rootId, path, reason: "This folder could not be opened." });
    for (const path of unusableNames)
      problems.push({ rootId, path, reason: "This name contains characters that are not text." });
    return { rootId, files, subtitles, unreadable };
  }

  /**
   * Adds the dates that versions before 0.9.33 left out of the index, and the sizes that those
   * before 0.9.35 did. That is one write for each index record. What does not work out now is done
   * by the next scan.
   */
  private async addListed(writer: FileWriter, roots: ListedRoot[]): Promise<void> {
    const shards = new Map<string, Map<string, Listed>>();
    for (const [id, listed] of missingListed(roots, this.library!)) {
      const shard = shardOf(id);
      shards.set(shard, (shards.get(shard) ?? new Map<string, Listed>()).set(id, listed));
    }
    let done = 0;
    for (const [shard, files] of shards) {
      this.checkStopped();
      if (this.roomLeft < SMALLEST_ROOM) return;
      const progress = { state: "saving", done, total: shards.size } as const;
      try {
        await this.confirmed(progress, () => writer.saveListed(shard, files));
      } catch (error) {
        if (error instanceof Stopped) throw error;
        console.warn("The dates and sizes of files were not saved", error);
        return;
      }
      done++;
    }
  }

  /**
   * Reads the audio tracks and subtitles of known videos where they are not
   * saved yet, or where a subtitle file came or went. Then looks for Dolby
   * Atmos and HDR in videos that an older version read; only those that have
   * it are written. Returns how many videos have to wait for tomorrow.
   */
  private async followTracks(
    writer: FileWriter,
    roots: ListedRoot[],
    beside: ReadonlyMap<string, SubtitleTrack[]>,
    { facts }: ScanMemory,
    counts: { tracks: number },
  ): Promise<number> {
    const library = this.library!;
    const places = filesByPlace(library);
    const wanted: (readonly [string, FileEntry])[] = [];
    const unsure: (readonly [string, FileEntry])[] = [];
    for (const { rootId, files } of roots)
      for (const { path } of files) {
        const place = placeKey(rootId, path);
        const id = places.get(place);
        if (id === undefined) continue;
        const entry = library.get(id)!;
        if (needsTracks(entry, facts.get(place), shortSubtitles(beside.get(place) ?? [])))
          wanted.push([id, entry]);
        else if (needsAtmos(entry, facts.get(place)) || needsHdr(entry, facts.get(place)))
          unsure.push([id, entry]);
      }
    // Those that promise it go first. A person soon sees it, and what has to be written is together,
    // so each index record changes, and is downloaded by the other devices, as few times as possible.
    const order = ([id, { path, height }]: readonly [string, FileEntry]) =>
      `${PROMISING.test(path) || quality(height) === "4K" ? 0 : 1}${shardOf(id)}`;
    wanted.sort(([a], [b]) => shardOf(a).localeCompare(shardOf(b)));
    wanted.push(...unsure.toSorted((a, b) => order(a).localeCompare(order(b))));

    const { folders, locations } = this.parts;
    for (let done = 0; done < wanted.length; done += TRACKS_PER_BATCH) {
      this.checkStopped();
      if (this.roomLeft < TRACKS_PER_BATCH + SMALLEST_ROOM) return wanted.length - done;
      const batch = wanted.slice(done, done + TRACKS_PER_BATCH);
      const progress = { state: "tracks", done, total: wanted.length } as const;
      this.show({ ...progress, stalled: false });
      const found = await readTracks(batch, folders.readTracks, locations());
      const read: string[] = [];
      for (const [id, { rootId, path, audio, subtitles, hdr }] of batch) {
        const tracks = found.get(id);
        if (!tracks) continue;
        const place = placeKey(rootId, path);
        read.push(place);
        const known = facts.get(place);
        // Remembered, so that a format that cannot be read is not opened in each scan.
        if (known && tracks.audio === null) known.tracks = null;
        const now = shortTracks(tracks);
        if (
          String(now.audio) === String(audio) &&
          String(now.subtitles) === String(subtitles) &&
          now.hdr === hdr
        )
          found.delete(id);
      }
      try {
        if (found.size > 0) await this.confirmed(progress, () => writer.saveTracks(found));
        counts.tracks += found.size;
        for (const place of read) {
          const known = facts.get(place);
          if (known) known.atmosRead = known.hdrRead = true;
        }
      } catch (error) {
        if (error instanceof Stopped) throw error;
        // The rest of the scan is saved. The next one tries this again.
        console.warn("Audio tracks and subtitles were not saved", error);
        return 0;
      }
    }
    return 0;
  }

  /** Opens the files that are new or changed, and forgets those that are gone. */
  private async inspect(
    uid: string,
    roots: ListedRoot[],
    locations: Record<string, string>,
    { facts, saved }: ScanMemory,
    problems: ScanProblem[],
  ): Promise<void> {
    const listed = new Set<string>();
    const unknown = roots.map(({ rootId, files }) => ({
      rootId,
      files: files.filter((file) => {
        const place = placeKey(rootId, file.path);
        listed.add(place);
        return !isUnchanged(file, facts.get(place));
      }),
    }));
    for (const place of facts.keys()) {
      const root = roots.find(({ rootId }) => place.startsWith(`${rootId}/`));
      const path = root && place.slice(root.rootId.length + 1);
      if (
        path !== undefined &&
        !listed.has(place) &&
        !root!.unreadable.some((folder) => isInFolder(path, folder))
      )
        facts.delete(place);
    }

    const total = unknown.reduce((sum, { files }) => sum + files.length, 0);
    let done = 0;
    for (const { rootId, files } of unknown)
      for (let start = 0; start < files.length; start += FILES_PER_READ) {
        this.checkStopped();
        this.show({ state: "reading", done, total });
        const some = files.slice(start, start + FILES_PER_READ).map(({ path }) => path);
        const answers = await this.parts.folders.inspectVideos(locations[rootId]!, some);
        some.forEach((path, index) => {
          const answer = answers[index]!;
          const place = placeKey(rootId, path);
          if ("error" in answer) {
            facts.delete(place);
            problems.push({ rootId, path, reason: answer.error });
          } else facts.set(place, { ...answer, atmosRead: true, hdrRead: true });
        });
        done += some.length;
        await this.remember(uid, { facts, saved });
      }
  }

  /**
   * Fills in what the database holds for files that this PC has not saved
   * itself. Most need no read, because an ID proves the content it was made
   * from. False when there are not enough reads left today; what was read is remembered.
   */
  private async learnContents(
    writer: FileWriter,
    roots: ListedRoot[],
    known: ReadonlyMap<string, FileEntry>,
    { facts, saved }: ScanMemory,
  ): Promise<boolean> {
    const places = filesByPlace(known);
    const unsure: string[] = [];
    let unmatched = false;
    for (const { rootId, files } of roots)
      for (const { path } of files) {
        const now = facts.get(placeKey(rootId, path));
        if (!now) continue;
        const id = places.get(placeKey(rootId, path));
        if (id === undefined) {
          unmatched = true;
          continue;
        }
        const before = saved.get(id);
        if (before) {
          if (before.size !== now.size || before.fingerprint !== now.fingerprint) unmatched = true;
          continue;
        }
        const { rootId: root, path: original } = known.get(id)!;
        if ((await newFileId(root, original, now.size, now.fingerprint)) === id)
          saved.set(id, { size: now.size, fingerprint: now.fingerprint });
        else unsure.push(id);
      }
    // Files that are gone matter only if they may be the ones that turned up elsewhere.
    if (unmatched || unsure.length > 0)
      unsure.push(...findGone(roots, known).filter((id) => !saved.has(id)));
    const ids = [...new Set(unsure)];
    if (ids.length === 0) return true;
    const now = ids.slice(0, this.parts.room().reads);
    if (now.length > 0)
      for (const [id, content] of await writer.loadContents(now)) saved.set(id, content);
    return now.length === ids.length;
  }

  /** Waits for the server, and says so when that takes long. Tries again if it is out of reach. */
  private async confirmed<Result>(
    progress: { state: "saving" | "tracks" | "removing"; done: number; total: number },
    save: () => Promise<Result>,
  ): Promise<Result> {
    this.show({ ...progress, stalled: false });
    const timer = setTimeout(() => this.show({ ...progress, stalled: true }), STALLED_AFTER);
    const stopped = new Promise<never>((_, reject) => {
      this.stopWaiting = () => reject(new Stopped());
    });
    // Only awaited together with something else, so a late rejection must not count as unhandled.
    stopped.catch(() => {});
    let retry: ReturnType<typeof setTimeout> | undefined;
    try {
      for (;;)
        try {
          return await Promise.race([save(), stopped]);
        } catch (error) {
          if (!mayPass(error)) throw error;
          this.show({ ...progress, stalled: true });
          const wait = new Promise((resolve) => {
            retry = setTimeout(resolve, TRY_AGAIN_AFTER);
          });
          await Promise.race([wait, stopped]);
        }
    } finally {
      clearTimeout(retry);
      this.stopWaiting = () => {};
      clearTimeout(timer);
    }
  }

  private async remember(uid: string, memory: ScanMemory): Promise<void> {
    if (Date.now() - this.lastRemembered < REMEMBER_EVERY) return;
    await this.parts.store.save(uid, memory);
    this.lastRemembered = Date.now();
  }

  /**
   * Takes the files of one library folder out of the library; nothing on disk
   * changes. Resolves to true when none are left, so that the folder itself
   * can go, and to false when it was stopped or today's limit came near.
   */
  async removeFiles(rootId: string): Promise<boolean> {
    let complete = false;
    await this.run(async ({ writer }) => {
      const library = this.library!;
      const ids = [...library].filter(([, file]) => file.rootId === rootId).map(([id]) => id);
      const done = await this.remove(writer, ids, library);
      if (done < ids.length)
        throw new Error(
          `${this.parts.room().isMonthly ? "This month’s" : "Today’s"} free limit is nearly used up. ${ids.length - done} videos are left; ` +
            `remove the folder again after ${this.parts.room().resetsAt.toLocaleString()}.`,
        );
      complete = true;
      this.show({ state: "idle", result: null });
    });
    return complete;
  }
}

/** The subtitle files of each video, by placeKey. */
function subtitleFiles(roots: ListedRoot[]): Map<string, SubtitleTrack[]> {
  return new Map(
    roots.flatMap(({ rootId, files, subtitles }) =>
      [
        ...matchSubtitles(
          files.map(({ path }) => path).filter((path) => !isAudioFile(path)),
          subtitles,
        ),
      ].map(([path, tracks]): [string, SubtitleTrack[]] => [placeKey(rootId, path), tracks]),
    ),
  );
}

function count(counts: Omit<ScanResult, "finishedAt" | "problems">, change: Change): void {
  if (change.kind !== "updated") counts[change.kind]++;
  else if (change.returned) counts.returned++;
  else if (change.replaced) counts.replaced++;
  else counts.moved++;
}

export const scanner = new Scanner({
  folders: native,
  store: scanStore,
  locations: () => getLocalSettings().rootLocations,
  forget: forgetLocation,
  room: () => usageMeter.backgroundRoom(),
  storage: localStorage,
});

let wasScanning = false;
scanner.subscribe(() => {
  const isScanning = !/^(idle|paused|failed)$/.test(scanner.get().state);
  // The person looks for the result, and identification needs it.
  if (wasScanning && !isScanning) catchUp();
  wasScanning = isScanning;
});

export const useScanStatus = (): ScanStatus => useSyncExternalStore(scanner.subscribe, scanner.get);

/** Calls the listener after every scan that ran to its end. Returns how to stop that. */
export const onScanFinished = (listener: (result: ScanResult) => void): (() => void) =>
  scanner.onFinished(listener);

/** Lets the scanner work on the open library. Used once, by App. */
export function useScanner(
  db: Firestore | null,
  uid: string | null,
  { ready, files }: LibraryIndex,
  roots: Roots,
): void {
  useEffect(() => {
    if (!can("scan") || !db || !uid) return;
    scanner.connect({ uid, writer: fileWriter(db, uid) });
    return () => scanner.connect(null);
  }, [db, uid]);
  useEffect(() => {
    if (can("scan")) scanner.setLibrary(ready ? files : null);
  }, [ready, files]);
  useEffect(() => {
    if (can("scan")) scanner.setRoots(roots === NO_ROOTS ? null : roots);
  }, [roots]);
}
