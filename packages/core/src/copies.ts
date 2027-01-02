/**
 * Several files can hold the same video, such as the director's cut and the
 * theatrical cut of a movie. Each has a mark of its own, beside the mark of the
 * video itself, which counts while at least one of its files is watched.
 */
import type { FileEntry } from "./compact-index.ts";
import { EPISODE_MARKS, type EpisodeMark, type ProfileItem, type Stop } from "./format.ts";
import { targetKey, watchKey } from "./ids.ts";
import { alphabetical } from "./catalog.ts";
import { withoutEpisodeNumbers } from "./identify/names.ts";
import {
  copyKey,
  hasOwnVideo,
  marksOf,
  watchedAt,
  type ProfileItems,
  type ViewableFile,
} from "./viewing.ts";

export type CopyFile = ViewableFile & Pick<FileEntry, "path" | "addedAt" | "missing">;

/** Files that can share their video with others, in the order of the page. */
const sharing = <T extends CopyFile>(files: readonly T[]): T[] =>
  files
    .filter((file) => file.titleId !== null && !hasOwnVideo(file))
    .toSorted((a, b) => alphabetical.compare(a.path, b.path));

const PART = /(^|[^a-z])(cd|dis[ck]|dvd|part|pt)[ ._-]?\d(?!\d)/gi;

/** The path without the number of a part, or null: "Movie cd1.avi" and "Movie cd2.avi" are one version. */
function versionOf(path: string): string | null {
  const start = path.lastIndexOf("/") + 1;
  const name = path.slice(start);
  const whole = name.replace(PART, "$1$2#");
  return whole === name
    ? null
    : (path.slice(0, start) + withoutEpisodeNumbers(whole)).toLowerCase();
}

/** The file with the other parts of the same version, which are only watched together. */
function partsOf<T extends CopyFile>(files: readonly T[], file: T): T[] {
  const version = versionOf(file.path);
  if (version === null) return [file];
  const [key] = marksOf(file).keys;
  const parts = files.filter(
    (other) => marksOf(other).keys[0] === key && versionOf(other.path) === version,
  );
  return parts.length > 0 ? parts : [file];
}

const firstHere = <T extends CopyFile>(files: readonly T[]): T | undefined =>
  files.find(({ missing }) => !missing) ?? files[0];

/** A video that was marked as a whole, where it is not certain which file was watched. */
export interface UnclearCopy {
  /** The record, and the key of the video in it. */
  target: string;
  key: string;
  at: number;
  /** All files with this video. */
  fileIds: string[];
  /** Those that count as watched until more is known. */
  chosen: string[];
}

/**
 * Adds the marks of single files where only the video is marked, as all were before 0.9.12. The
 * first file counts, but not one that was added after the video was watched. What had to be
 * guessed is in `unclear`.
 */
export function markCopies(
  items: ProfileItems,
  filesOf: (titleId: string) => readonly CopyFile[],
): { items: ProfileItems; unclear: UnclearCopy[] } {
  const all = new Map(items);
  const unclear: UnclearCopy[] = [];
  for (const [target, item] of items) {
    if (!target.startsWith("title_")) continue;
    const keys = Object.keys(item.watched).filter((key) => !key.startsWith("f:"));
    if (keys.length === 0) continue;
    const files = sharing(filesOf(target.slice("title_".length)));
    const byKey = new Map<string, CopyFile[]>();
    for (const file of files)
      for (const key of marksOf(file).keys) byKey.set(key, [...(byKey.get(key) ?? []), file]);
    const watched = { ...item.watched };
    const isMarked = (file: CopyFile) =>
      watched[copyKey(file)] !== undefined || watchedAt(items, file) !== null;
    let isChanged = false;
    const add = (file: CopyFile, at: number) => {
      watched[copyKey(file)] ??= at;
      isChanged = true;
    };
    for (const key of keys) {
      const copies = byKey.get(key) ?? [];
      if (copies.length === 0 || copies.some(isMarked)) continue;
      const at = item.watched[key]!;
      const whole = copies.filter((file) =>
        marksOf(file).keys.every((each) => item.watched[each] !== undefined),
      );
      const first = firstHere(whole.filter(({ addedAt }) => addedAt <= at)) ?? firstHere(whole);
      if (!first) continue;
      const chosen = partsOf(copies, first);
      for (const file of chosen) add(file, at);
      if (copies.length > chosen.length)
        unclear.push({
          target,
          key,
          at,
          fileIds: copies.map(({ id }) => id),
          chosen: chosen.map(({ id }) => id),
        });
    }
    // Playing the last part of a movie finishes all of it.
    for (const file of files) {
      const at = watched[copyKey(file)];
      if (at === undefined) continue;
      for (const part of partsOf(files, file))
        if (watched[copyKey(part)] === undefined) add(part, at);
    }
    if (isChanged) all.set(target, { ...item, watched });
  }
  return { items: all, unclear };
}

/** When the keys of a record were watched, by targetKey. Null removes a mark. */
export type WatchedChange = Map<string, Record<string, number | null>>;

/**
 * What to save so that these files are watched or not, by their IDs. The others of the title keep
 * their marks, and a video stays watched while one of its files is.
 */
export function changeWatched(
  items: ProfileItems,
  files: readonly CopyFile[],
  times: ReadonlyMap<string, number | null>,
): WatchedChange {
  const change: WatchedChange = new Map();
  const set = (target: string, key: string, at: number | null) => {
    const record = change.get(target) ?? {};
    record[key] = at;
    change.set(target, record);
  };
  const shared = sharing(files);
  const after = new Map<string, number | null>();
  for (const file of files) {
    const at = times.get(file.id);
    if (at === undefined) continue;
    for (const part of hasOwnVideo(file) ? [file] : partsOf(shared, file)) after.set(part.id, at);
  }
  const touched = new Set<string>();
  for (const file of files) {
    const at = after.get(file.id);
    if (at === undefined) continue;
    const { target, keys } = marksOf(file);
    if (hasOwnVideo(file)) for (const key of keys) set(target, key, at);
    else {
      set(target, copyKey(file), at);
      for (const key of keys) touched.add(key);
    }
    // A mark from before the file was identified would keep it watched.
    const early = targetKey({ type: "file", id: file.id });
    const main = watchKey({ type: "main" });
    if (at === null && target !== early && items.get(early)?.watched[main] !== undefined)
      set(early, main, null);
  }
  for (const key of touched) {
    let latest: number | null = null;
    for (const file of shared) {
      const { target, keys } = marksOf(file);
      if (!keys.includes(key)) continue;
      const given = after.get(file.id);
      const at = given === undefined ? watchedAt(items, file) : given;
      if (at === null) continue;
      // Its mark may only have followed from the one of the video.
      if (given === undefined) set(target, copyKey(file), at);
      latest = Math.max(latest ?? 0, at);
    }
    set(marksOf(shared[0]!).target, key, latest);
  }
  return change;
}

/** What to change in the marks of one title. Null removes a mark. */
export interface MarksChange {
  watched: Record<string, number | null>;
  stopped: Record<string, Stop | null>;
}

/**
 * Takes the marks of videos along when they become other episodes. A mark of the episode that a
 * video leaves goes away, unless another video there was watched too: two that change places must
 * not mark each other.
 */
export function marksAfterMove(
  item: ProfileItem,
  /** All files of the title, as they were before. */
  files: readonly CopyFile[],
  places: ReadonlyMap<
    string,
    Pick<ViewableFile, "season" | "episode" | "episodeEnd"> &
      Partial<Pick<ViewableFile, "role" | "type">>
  >,
): MarksChange {
  const change: MarksChange = { watched: {}, stopped: {} };
  const [titleId] = files.map((file) => file.titleId).filter((id) => id !== null);
  if (titleId === undefined) return change;
  const target = targetKey({ type: "title", id: titleId });
  const { items } = markCopies(new Map([[target, item]]), () => files);
  const all = files.map((before) => {
    const after = { ...before, ...places.get(before.id) };
    const [from, to] = [before, after].map((file) =>
      hasOwnVideo(file) ? [] : marksOf(file).keys,
    ) as [string[], string[]];
    return { before, from, to, isMoved: from.join() !== to.join(), at: watchedAt(items, before) };
  });
  const touched = new Set(all.flatMap((one) => (one.isMoved ? [...one.from, ...one.to] : [])));
  for (const key of touched) {
    const known = item.watched[key];
    const seen = all.filter(({ at }) => at !== null);
    const isLeft =
      seen.some(({ isMoved, from }) => isMoved && from.includes(key)) &&
      !seen.some(({ isMoved, from }) => !isMoved && from.includes(key));
    const times = seen.flatMap(({ to, at }) => (to.includes(key) ? [at!] : []));
    const next = (isLeft ? undefined : known) ?? (times.length > 0 ? Math.max(...times) : null);
    if (next !== (known ?? null)) change.watched[key] = next;
  }
  for (const { before, from, isMoved, at } of all) {
    if (!isMoved) continue;
    const own = copyKey(before);
    if (at !== null && item.watched[own] === undefined) change.watched[own] = at;
    // Before 0.9.12, the place where somebody stopped was kept with the episode.
    const old = from[0] === undefined ? undefined : item.stopped[from[0]];
    if (old?.fileId !== before.id) continue;
    change.stopped[from[0]!] = null;
    if (item.stopped[own] === undefined) change.stopped[own] = old;
  }
  return change;
}

/** The same for what else an item says about single episodes, such as that one is a favorite. */
export function episodeMarksAfterMove(
  item: ProfileItem,
  files: readonly CopyFile[],
  places: Parameters<typeof marksAfterMove>[2],
): Partial<Record<EpisodeMark, Record<string, number | null>>> {
  const all = files.map((file) => ({
    from: marksOf(file).keys,
    to: marksOf({ ...file, ...places.get(file.id) }).keys,
  }));
  const moved = all.filter(({ from, to }) => from.join() !== to.join());
  const staying = new Set(all.flatMap((one) => (moved.includes(one) ? [] : one.from)));
  const change: ReturnType<typeof episodeMarksAfterMove> = {};
  for (const kind of EPISODE_MARKS) {
    const old = item[kind];
    const next: Record<string, number | null> = {};
    for (const { from } of moved)
      for (const key of from) if (old[key] !== undefined && !staying.has(key)) next[key] = null;
    for (const { from, to } of moved)
      for (const [at, key] of from.entries())
        if (old[key] !== undefined && to[at] !== undefined) next[to[at]] = old[key];
    if (Object.keys(next).length > 0) change[kind] = next;
  }
  return change;
}

/** The files to mark when all of a title is marked: the first of each video that is not watched. */
export function firstCopies<T extends CopyFile>(items: ProfileItems, files: readonly T[]): T[] {
  const shared = sharing(files);
  const own = files.filter((file) => hasOwnVideo(file) && watchedAt(items, file) === null);
  const done = new Set(
    shared.flatMap((file) => {
      const { target, keys } = marksOf(file);
      if (watchedAt(items, file) !== null) return keys;
      return keys.filter((key) => items.get(target)?.watched[key] !== undefined);
    }),
  );
  const chosen: T[] = [];
  for (const file of shared)
    for (const key of marksOf(file).keys) {
      if (done.has(key)) continue;
      const first = firstHere(shared.filter((other) => marksOf(other).keys.includes(key)))!;
      chosen.push(first);
      for (const each of marksOf(first).keys) done.add(each);
    }
  return [...own, ...chosen];
}
