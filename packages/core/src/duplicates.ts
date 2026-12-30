/**
 * Videos that are in the library more than once. Cuts with different names under "edition" are
 * different videos, and so are the parts of one that was split.
 */
import { alphabetical } from "./catalog.ts";
import type { FileEntry, TitleEntry } from "./compact-index.ts";
import { namedPath } from "./discs.ts";
import { normalizeName, withoutEpisodeNumbers } from "./identify/names.ts";
import { isAudioFile } from "./paths.ts";
import { seasonNumber } from "./split-seasons.ts";
import { hasOwnVideo, marksOf } from "./viewing.ts";

export interface DuplicateFile extends FileEntry {
  id: string;
}

/** One copy of a video: a file, or all parts of a video that was split. */
export interface VideoCopy {
  files: DuplicateFile[];
  /** In bytes. Null while the size of a part is not known. */
  size: number | null;
  height: number | null;
  durationSeconds: number | null;
  /** Those that are not spare hold all that is in it. The worst are spare first. */
  isSpare: boolean;
}

export interface DuplicateVideo {
  /** The best first, by resolution and then by size. */
  copies: VideoCopy[];
  edition: string | null;
  /** The lengths differ so much that these may be different cuts. */
  mayDiffer: boolean;
}

export interface DuplicateTitle {
  titleId: string;
  /** One for a movie, unless several editions have copies. Many for a series. */
  videos: DuplicateVideo[];
  spareCopies: number;
  /** What the spare copies take up, as far as their sizes are known. */
  spareBytes: number;
}

/** Wider than for the watched marks: parts can also be in folders of their own. */
const PART =
  /(^|[^a-z])(cd|dis[ck]|dvd|part|pt)[ ._-]?\d(?!\d)|(?<!\d)\d[ ._-]?of[ ._-]?\d(?!\d)/gi;

/** The same for all parts of one copy, going by its name and folder, and different for each other file. */
function copyOf({ id, rootId, path }: DuplicateFile): string {
  const named = namedPath(path);
  const start = named.lastIndexOf("/", named.lastIndexOf("/") - 1) + 1;
  const whole = named.slice(start).replace(PART, (_, before?: string) => `${before ?? ""}#`);
  if (whole === named.slice(start)) return id;
  return `${rootId}/${named.slice(0, start)}${withoutEpisodeNumbers(whole)}`.toLowerCase();
}

const sum = (values: (number | null)[]): number | null =>
  values.reduce((a, b) => (a === null || b === null ? null : a + b), 0);

const byPath = (a: DuplicateFile, b: DuplicateFile) => alphabetical.compare(a.path, b.path);

/** A shorter copy at another speed, or without the credits, can be the same cut. A person decides. */
function lengthsDiffer(copies: VideoCopy[]): boolean {
  const lengths = copies.flatMap(({ durationSeconds }) => durationSeconds ?? []);
  const [least, most] = [Math.min(...lengths), Math.max(...lengths)];
  return lengths.length > 1 && most - least > Math.max(60, most * 0.02);
}

const keysOf = ({ files }: Pick<VideoCopy, "files">) => files.flatMap((file) => marksOf(file).keys);

/** Files with an episode in common, also through others: one with two episodes joins those of each. */
function sharingVideos(files: DuplicateFile[]): DuplicateFile[][] {
  let groups: { keys: Set<string>; files: DuplicateFile[] }[] = [];
  for (const file of files) {
    const one = { keys: new Set(marksOf(file).keys), files: [file] };
    const [joined, others] = [true, false].map((wanted) =>
      groups.filter(({ keys }) => marksOf(file).keys.some((key) => keys.has(key)) === wanted),
    ) as [typeof groups, typeof groups];
    for (const group of joined) {
      for (const key of group.keys) one.keys.add(key);
      one.files.push(...group.files);
    }
    groups = [...others, one];
  }
  return groups.map((group) => group.files);
}

function duplicateOf(files: DuplicateFile[]): DuplicateVideo | null {
  const parts = new Map<string, DuplicateFile[]>();
  for (const file of files.toSorted(byPath)) {
    const key = `${marksOf(file).keys[0]} ${copyOf(file)}`;
    parts.set(key, [...(parts.get(key) ?? []), file]);
  }
  const copies = [...parts.values()]
    .map((all): VideoCopy => ({
      files: all,
      size: sum(all.map(({ size }) => size)),
      height: all.reduce<number | null>(
        (most, { height }) => Math.max(most ?? 0, height ?? 0) || null,
        null,
      ),
      durationSeconds: sum(all.map(({ durationSeconds }) => durationSeconds)),
      isSpare: false,
    }))
    .toSorted((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.size ?? 0) - (a.size ?? 0));
  for (const copy of copies.toReversed()) {
    const others = new Set(
      copies.filter((other) => other !== copy && !other.isSpare).flatMap(keysOf),
    );
    copy.isSpare = keysOf(copy).every((key) => others.has(key));
  }
  // Two files can share one of their episodes, and still both be needed.
  if (!copies.some(({ isSpare }) => isSpare)) return null;
  const isSame = new Set(copies.map((copy) => keysOf(copy).join())).size === 1;
  return { copies, edition: files[0]!.edition, mayDiffer: isSame && lengthsDiffer(copies) };
}

/**
 * Every title with a video that is there more than once, and what could be freed first. `kept` has
 * the title of each file that a person wants to keep beside the others. A new copy brings the
 * video back.
 */
export function findDuplicates(
  titles: ReadonlyMap<string, TitleEntry>,
  files: ReadonlyMap<string, FileEntry>,
  ignored: ReadonlySet<string>,
  kept: Readonly<Record<string, string>>,
): DuplicateTitle[] {
  const groups = new Map<string, DuplicateFile[]>();
  for (const [id, entry] of files) {
    const file = { ...entry, id };
    if (file.titleId === null || !titles.has(file.titleId)) continue;
    if (file.missing || ignored.has(id) || hasOwnVideo(file)) continue;
    const edition = file.edition && (normalizeName(file.edition) || file.edition);
    // The sound of a song beside its video is something else.
    const key = JSON.stringify([file.titleId, edition, isAudioFile(file.path)]);
    const group = groups.get(key);
    if (group) group.push(file);
    else groups.set(key, [file]);
  }
  const found = new Map<string, DuplicateVideo[]>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const titleId = group[0]!.titleId!;
    for (const sharing of sharingVideos(group)) {
      if (sharing.length < 2 || sharing.every(({ id }) => kept[id] === titleId)) continue;
      const video = duplicateOf(sharing);
      if (video) found.set(titleId, [...(found.get(titleId) ?? []), video]);
    }
  }
  const first = ({ copies }: DuplicateVideo) => copies[0]!.files[0]!;
  const nameOf = (id: string) => titles.get(id)!.name;
  return [...found]
    .map(([titleId, videos]): DuplicateTitle => {
      const spare = videos.flatMap(({ copies }) => copies.filter(({ isSpare }) => isSpare));
      return {
        titleId,
        videos: videos.toSorted((a, b) => {
          const [x, y] = [first(a), first(b)];
          return (
            seasonNumber(x.season ?? 0) - seasonNumber(y.season ?? 0) ||
            (x.episode ?? 0) - (y.episode ?? 0) ||
            byPath(x, y)
          );
        }),
        spareCopies: spare.length,
        spareBytes: spare.reduce((total, { size }) => total + (size ?? 0), 0),
      };
    })
    .toSorted(
      (a, b) =>
        b.spareBytes - a.spareBytes || alphabetical.compare(nameOf(a.titleId), nameOf(b.titleId)),
    );
}
