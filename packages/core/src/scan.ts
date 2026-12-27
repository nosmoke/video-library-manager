/**
 * Works out what changed in the library folders since the last scan. Nothing
 * here touches a disk or the database, so every case can be tested.
 */
import type { FileEntry } from "./compact-index.ts";
import { isDisc, isPartOf } from "./discs.ts";
import { newFileId } from "./ids.ts";
import { isAudioFile, isInFolder, pathKey } from "./paths.ts";
import { quality } from "./quality.ts";
import { mayHaveAtmos, type Tracks, type TracksInside } from "./tracks.ts";

/** What listing a folder tells about a video. */
export interface ListedFile {
  /** Stored form: relative to the library folder, with forward slashes. */
  path: string;
  size: number;
  modifiedAt: number;
}

/** Two files with the same content are the same video. */
export interface Content {
  size: number;
  fingerprint: string;
}

/** What opening the file tells. */
export interface FileFacts extends Content {
  modifiedAt: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  /** Null for a format that cannot be read. Missing if an older version opened the file. */
  tracks?: TracksInside | null;
  /** Whether the version that opened the file can tell Dolby Atmos. */
  atmosRead?: boolean;
  /** Whether it can tell HDR. */
  hdrRead?: boolean;
}

export interface ListedRoot {
  rootId: string;
  files: ListedFile[];
  /** Stored paths of the subtitle files. */
  subtitles: string[];
  /** Folders inside it that could not be opened. Nothing in them counts as gone. */
  unreadable: string[];
}

/** Identifies a place on any disk. */
export const placeKey = (rootId: string, path: string): string => `${rootId}/${pathKey(path)}`;

/** True when a file is as it was when `facts` were read, so it need not be opened again. */
export const isUnchanged = (file: ListedFile, facts: FileFacts | undefined): boolean =>
  facts !== undefined && facts.size === file.size && facts.modifiedAt === file.modifiedAt;

export type Change =
  | {
      kind: "added";
      id: string;
      rootId: string;
      path: string;
      facts: FileFacts;
      /** Filled in by the scanner, for new content. */
      tracks?: Tracks;
    }
  | {
      kind: "updated";
      id: string;
      rootId: string;
      path: string;
      facts: FileFacts;
      tracks?: Tracks;
      /** What to tell the person; a file can be found again and moved at once. */
      moved: boolean;
      replaced: boolean;
      returned: boolean;
    }
  | { kind: "missing"; id: string };

export interface ScanState {
  /** Only the folders that could be read. */
  roots: ListedRoot[];
  /** All files of the library, from the compact index. */
  known: ReadonlyMap<string, FileEntry>;
  /** By placeKey. A listed file without facts could not be opened. */
  facts: ReadonlyMap<string, FileFacts>;
  /** What the database holds, by file ID. */
  saved: ReadonlyMap<string, Content>;
}

const sameContent = (a: Content, b: Content) =>
  a.size === b.size && a.fingerprint === b.fingerprint;
const contentKey = (content: Content) => `${content.size}/${content.fingerprint}`;
const fileName = (path: string) => pathKey(path).slice(path.lastIndexOf("/") + 1);

/** Files by place. When two records claim one place, the one that is not missing wins. */
export function filesByPlace(known: ReadonlyMap<string, FileEntry>): Map<string, string> {
  const places = new Map<string, string>();
  for (const [id, entry] of known) {
    const place = placeKey(entry.rootId, entry.path);
    const other = places.get(place);
    if (other === undefined || known.get(other)!.missing) places.set(place, id);
  }
  return places;
}

/**
 * Known files that are not where they were, and so may be the ones that turned
 * up elsewhere. Files in folders that could not be read are left out.
 */
export function findGone(roots: ListedRoot[], known: ReadonlyMap<string, FileEntry>): string[] {
  const read = new Map(roots.map((root) => [root.rootId, root]));
  const listed = new Set(
    roots.flatMap(({ rootId, files }) => files.map(({ path }) => placeKey(rootId, path))),
  );
  const places = filesByPlace(known);
  return [...known].flatMap(([id, entry]) => {
    const place = placeKey(entry.rootId, entry.path);
    if (listed.has(place) && places.get(place) === id) return [];
    if (entry.missing) return [id];
    const root = read.get(entry.rootId);
    if (!root || root.unreadable.some((folder) => isInFolder(entry.path, folder))) return [];
    return [id];
  });
}

/**
 * Known files that turned out to be parts of a listed disc. Older versions
 * listed each video file of a disc by itself.
 */
export function partsOfDiscs(
  roots: Pick<ListedRoot, "rootId" | "files">[],
  known: ReadonlyMap<string, FileEntry>,
): string[] {
  const discs = new Map<string, string[]>();
  const listed = new Set<string>();
  for (const { rootId, files } of roots)
    for (const { path } of files) {
      listed.add(placeKey(rootId, path));
      if (isDisc(path)) discs.set(rootId, [...(discs.get(rootId) ?? []), path]);
    }
  if (discs.size === 0) return [];
  // Few files can be a part of any disc, so not every file is compared with every disc.
  return [...known].flatMap(([id, { rootId, path }]) =>
    /\.(vob|m2ts)$/i.test(path) &&
    !listed.has(placeKey(rootId, path)) &&
    discs.get(rootId)?.some((disc) => isPartOf(path, disc))
      ? [id]
      : [],
  );
}

/** What became of a change: another PC may have been there first. */
export type Outcome =
  | "saved"
  /** The database says the same already. */
  | "already"
  /** The file has changed since the scan began. The next scan sees it as it is then. */
  | "conflict";

/**
 * Compares a planned change with the library as it is at the moment of saving,
 * because another PC may be scanning the same folder.
 */
export function checkChange(
  change: Change,
  planned: FileEntry | undefined,
  current: FileEntry | undefined,
): Outcome {
  if (change.kind === "added") {
    if (!current) return "saved";
    const same = placeKey(current.rootId, current.path) === placeKey(change.rootId, change.path);
    return same && !current.missing ? "already" : "conflict";
  }
  if (change.kind === "missing" && (!current || current.missing)) return "already";
  if (!planned || !current) return "conflict";
  if (
    change.kind === "updated" &&
    !change.replaced &&
    !current.missing &&
    current.rootId === change.rootId &&
    current.path === change.path
  )
    return "already";
  const untouched =
    current.rootId === planned.rootId &&
    current.path === planned.path &&
    current.missing === planned.missing;
  return untouched ? "saved" : "conflict";
}

/**
 * Whether to read the audio tracks and subtitles of a file in the library
 * again. `beside` are the languages of its subtitle files now, in short form.
 */
export function needsTracks(
  { missing, titleId, audio, subtitles }: FileEntry,
  facts: FileFacts | undefined,
  beside: string[],
): boolean {
  if (missing || !facts) return false;
  if (audio === null && subtitles === null) {
    // Identification writes the record anyway, and reads them for that.
    if (titleId === null) return false;
    return facts.tracks !== null || beside.length > 0;
  }
  const inside = new Set(subtitles?.filter((language) => !language.endsWith("+")));
  const expected = beside.filter((language) => !inside.has(language.slice(0, -1)));
  const saved = subtitles?.filter((language) => language.endsWith("+")) ?? [];
  return expected.toSorted().join() !== saved.toSorted().join();
}

/**
 * Whether a file on disk belongs in the library. Music without a picture does only with Dolby Atmos
 * or surround sound, so that an ordinary music collection stays out. One that could not be opened
 * counts, because it may be in the library already.
 */
export function isWanted(path: string, facts: FileFacts | undefined): boolean {
  if (!facts || !isAudioFile(path)) return true;
  return facts.tracks?.audio.some(({ channels, atmos }) => atmos || (channels ?? 0) > 2) ?? false;
}

/** What the index holds since a later version, and the list of files on disk tells. */
export type Listed = Pick<ListedFile, "modifiedAt" | "size">;

/** The dates and sizes of the files in the library whose index entry lacks one, by file ID. */
export function missingListed(
  roots: Pick<ListedRoot, "rootId" | "files">[],
  known: ReadonlyMap<string, FileEntry>,
): Map<string, Listed> {
  const places = filesByPlace(known);
  const found = new Map<string, Listed>();
  for (const { rootId, files } of roots)
    for (const { path, modifiedAt, size } of files) {
      const id = places.get(placeKey(rootId, path));
      if (id === undefined) continue;
      const entry = known.get(id)!;
      if (!entry.missing && (entry.modifiedAt === null || entry.size === null))
        found.set(id, { modifiedAt, size });
    }
  return found;
}

/** Whether an older version saved the audio of a file without looking for Dolby Atmos. */
export const needsAtmos = ({ missing, audio }: FileEntry, facts: FileFacts | undefined): boolean =>
  !missing && facts !== undefined && !facts.atmosRead && mayHaveAtmos(audio);

/**
 * Whether an older version saved the tracks of a video without looking for HDR. Videos in SD never
 * have it. One without tracks is left to identification, or cannot be read.
 */
export const needsHdr = (
  { missing, path, audio, height, hdr }: FileEntry,
  facts: FileFacts | undefined,
): boolean =>
  !missing &&
  facts !== undefined &&
  !facts.hdrRead &&
  hdr === null &&
  audio !== null &&
  !isAudioFile(path) &&
  quality(height) !== "SD";

/**
 * Compares the folders with the library:
 *
 * 1. a file whose content is unchanged in its place is that file;
 * 2. a file elsewhere with the content of one that is gone or replaced was moved;
 * 3. a file in the place of a known one, with other content, replaced it;
 * 4. what is left on disk is new, and what is left in the library is missing.
 */
export async function planScan({ roots, known, facts, saved }: ScanState): Promise<Change[]> {
  const changes: Change[] = [];
  const places = filesByPlace(known);
  const gone = new Set(findGone(roots, known));
  const open: { rootId: string; path: string; facts: FileFacts; here: string | undefined }[] = [];

  const update = (id: string, rootId: string, path: string, now: FileFacts, replaced: boolean) => {
    const before = known.get(id)!;
    const moved = before.path !== path || before.rootId !== rootId;
    if (moved || replaced || before.missing)
      changes.push({
        kind: "updated",
        id,
        rootId,
        path,
        facts: now,
        moved,
        replaced,
        returned: before.missing,
      });
  };

  for (const { rootId, files } of roots)
    for (const { path } of files) {
      const here = places.get(placeKey(rootId, path));
      const now = facts.get(placeKey(rootId, path));
      if (!now) continue;
      const before = here === undefined ? undefined : saved.get(here);
      if (here !== undefined && before && sameContent(before, now))
        update(here, rootId, path, now, false);
      else open.push({ rootId, path, facts: now, here });
    }

  const candidates = new Map<string, string[]>();
  for (const id of new Set([...gone, ...open.flatMap(({ here }) => here ?? [])])) {
    const content = saved.get(id);
    if (!content) continue;
    const key = contentKey(content);
    candidates.set(key, [...(candidates.get(key) ?? []), id]);
  }
  const taken = new Set<string>();
  /** Files whose place now holds another known file. */
  const displaced = new Set<string>();
  const match = (accept: (file: (typeof open)[number], candidate: FileEntry) => boolean) => {
    for (let index = open.length - 1; index >= 0; index--) {
      const file = open[index]!;
      const id = candidates
        .get(contentKey(file.facts))
        ?.find((other) => !taken.has(other) && accept(file, known.get(other)!));
      if (id === undefined) continue;
      taken.add(id);
      open.splice(index, 1);
      if (file.here !== undefined) displaced.add(file.here);
      update(id, file.rootId, file.path, file.facts, false);
    }
  };
  // With several identical copies, one that kept its name is the best guess.
  match((file, candidate) => fileName(file.path) === fileName(candidate.path));
  match(() => true);

  const ids = new Set(known.keys());
  for (const { rootId, path, facts: now, here } of open) {
    if (here !== undefined && !taken.has(here)) {
      taken.add(here);
      update(here, rootId, path, now, true);
      continue;
    }
    // A copy put back where a moved file once was would get that file's ID.
    let id = await newFileId(rootId, path, now.size, now.fingerprint);
    for (let copy = 1; ids.has(id); copy++)
      id = await newFileId(rootId, `${path}\0${copy}`, now.size, now.fingerprint);
    ids.add(id);
    changes.push({ kind: "added", id, rootId, path, facts: now });
  }

  for (const id of [...gone, ...displaced])
    if (!taken.has(id) && !known.get(id)!.missing) changes.push({ kind: "missing", id });
  return changes;
}
