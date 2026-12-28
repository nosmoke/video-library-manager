/**
 * Ignoring videos: the marks in the database, and every way to change them.
 * packages/core/src/ignored.ts decides what they mean.
 */
import {
  folderTest,
  ignoredFiles,
  ignoredMarksSchema,
  isFileIn,
  isSameFolder,
  libraryPath,
  unmarkedFiles,
  type IgnoredFolder,
  type IgnoredMarks,
  type ItemTarget,
} from "@vlm/core";
import { useEffect, useMemo, useState } from "react";
import { focus } from "./arrows.ts";
import { services } from "./firebase.ts";
import { EMPTY_INDEX, type LibraryIndex } from "./library-index.ts";
import {
  arrayRemove,
  arrayUnion,
  deleteField,
  doc,
  onRecord,
  runTransaction,
  setDoc,
  type Firestore,
} from "./metered.ts";
import { notify, reportFailure } from "./notices.tsx";
import { can } from "./platform.ts";
import { plural } from "./text.ts";
import { usageMeter } from "./usage-meter.ts";
import { itemName } from "./watching.ts";

const recordOf = (db: Firestore, uid: string) => doc(db, libraryPath(uid, "settings", "ignored"));

function parse(data: unknown): IgnoredMarks {
  const parsed = ignoredMarksSchema.safeParse(data ?? {});
  if (parsed.success) return parsed.data;
  console.warn("The list of ignored videos is damaged", parsed.error);
  return EMPTY_INDEX.ignoredMarks;
}

/**
 * Adds what is ignored to the library. Until that is known, the library is not
 * ready, so that nothing ignored is shown or identified by mistake.
 */
export function useIgnored(
  db: Firestore | null,
  uid: string | null,
  index: LibraryIndex,
): LibraryIndex {
  const [marks, setMarks] = useState<IgnoredMarks | null>(null);
  const [problem, setProblem] = useState<LibraryIndex["problem"]>(null);
  useEffect(() => {
    if (!db || !uid) return;
    const stop = onRecord(
      recordOf(db, uid),
      (record) => setMarks(parse(record.data())),
      (error) => {
        console.warn("The list of ignored videos is no longer updated", error);
        setProblem(error.code === "resource-exhausted" ? "limit" : "failed");
      },
    );
    return () => {
      stop();
      setMarks(null);
      setProblem(null);
    };
  }, [db, uid]);

  const library = useMemo((): LibraryIndex => {
    const both = { ...index, problem: index.problem ?? problem };
    if (!marks)
      return { ...both, ready: false, titles: EMPTY_INDEX.titles, files: EMPTY_INDEX.files };
    return { ...both, ignoredMarks: marks, ignored: ignoredFiles(index.files, marks) };
  }, [index, marks, problem]);
  useFolderMarks(db, uid, library);
  return library;
}

/** A scan saves in many steps, so wait until it has moved on. */
const MARK_AFTER = 5_000;

/** Marks the new videos of ignored folders themselves, on a PC that scans. */
function useFolderMarks(db: Firestore | null, uid: string | null, library: LibraryIndex): void {
  const { ready, files, ignoredMarks } = library;
  useEffect(() => {
    if (!can("scan") || !db || !uid || !ready) return;
    if (unmarkedFiles(files, ignoredMarks).length === 0) return;
    const timer = setTimeout(() => {
      if (usageMeter.backgroundRoom().writes === 0) return;
      // Reads the marks again, because another device may just have changed them.
      runTransaction(db, async (transaction) => {
        const record = recordOf(db, uid);
        const ids = unmarkedFiles(files, parse((await transaction.get(record)).data()));
        if (ids.length > 0) transaction.set(record, { files: marked(ids, true) }, { merge: true });
      }).catch((error: unknown) => console.warn("New ignored videos were not marked", error));
    }, MARK_AFTER);
    return () => clearTimeout(timer);
  }, [db, uid, ready, files, ignoredMarks]);
}

/** Null takes a file's own mark away. */
type FileMarks = Record<string, boolean | null>;
const marked = (ids: string[], mark: boolean | null): FileMarks =>
  Object.fromEntries(ids.map((id) => [id, mark]));

interface Change {
  files: FileMarks;
  add?: IgnoredFolder | undefined;
  remove?: IgnoredFolder | undefined;
  /** Copies to keep, with the ID of their title. Null takes the mark away. */
  kept?: Record<string, string | null>;
  /** The title whose page stops mentioning its ignored videos, or mentions them again. */
  dismissed?: FileMarks;
}

function save(uid: string | null, { files, add, remove, kept = {}, dismissed = {} }: Change): void {
  if (!services || !uid) return;
  const fieldsOf = (marks: Record<string, unknown>) =>
    Object.entries(marks).map(([id, mark]) => [id, mark ?? deleteField()]);
  const [fields, keptFields] = [fieldsOf(files), fieldsOf(kept)];
  const dismissedFields = fieldsOf(dismissed);
  setDoc(
    recordOf(services.db, uid),
    {
      // An empty map would replace all marks.
      ...(fields.length > 0 && { files: Object.fromEntries(fields) }),
      ...(keptFields.length > 0 && { kept: Object.fromEntries(keptFields) }),
      ...(dismissedFields.length > 0 && { dismissed: Object.fromEntries(dismissedFields) }),
      ...(add && { folders: arrayUnion(add) }),
      ...(remove && { folders: arrayRemove(remove) }),
    },
    { merge: true },
  ).catch(reportFailure("This change could not be saved. Try again in a moment."));
}

/** Makes a change, and says so with a way to undo it. */
function apply(library: LibraryIndex, change: Change, text: string): void {
  const { uid, ignoredMarks } = library;
  const before = Object.fromEntries(
    Object.keys(change.files).map((id) => [id, ignoredMarks.files[id] ?? null]),
  );
  const kept = Object.fromEntries(
    Object.keys(change.kept ?? {}).map((id) => [id, ignoredMarks.kept[id] ?? null]),
  );
  const dismissed = Object.fromEntries(
    Object.keys(change.dismissed ?? {}).map((id) => [id, ignoredMarks.dismissed[id] ?? null]),
  );
  const undo = { files: before, add: change.remove, remove: change.add, kept, dismissed };
  keepPlace();
  save(uid, change);
  notify({ text, actions: [{ label: "Undo", run: () => save(uid, undo) }] });
}

/** Ignores videos, or stops ignoring them. Without a name, the message only counts them. */
export function setIgnored(
  library: LibraryIndex,
  fileIds: Iterable<string>,
  ignore: boolean,
  name?: string,
): void {
  const ids = [...fileIds].filter((id) => library.ignored.has(id) !== ignore);
  if (ids.length === 0) return;
  const isInIgnored = folderTest(library.ignoredMarks.folders);
  const files = Object.fromEntries(
    ids.map((id) => {
      const file = library.files.get(id);
      return [id, ignore ? true : file && isInIgnored(file) ? false : null];
    }),
  );
  const count = plural(ids.length, "video");
  const what = !name ? count : ids.length === 1 ? name : `${name} (${count})`;
  const are = !name && ids.length > 1 ? "are" : "is";
  apply(library, { files }, ignore ? `Ignored ${what}` : `${what} ${are} no longer ignored`);
}

/** Takes copies of a title off the list of duplicates. They stay in the library as they are. */
export function keepCopies(
  library: LibraryIndex,
  titleId: string,
  fileIds: string[],
  name: string,
): void {
  const kept = Object.fromEntries(fileIds.map((id) => [id, titleId]));
  apply(library, { files: {}, kept }, `All copies of ${name} stay`);
}

/**
 * The page of a title no longer says that some of its videos are ignored. This needs no editing,
 * because it changes nothing in the library.
 */
export function dismissIgnored(library: LibraryIndex, titleId: string, name: string): void {
  const text = `The page of ${name} no longer mentions its ignored videos`;
  apply(library, { files: {}, dismissed: { [titleId]: true } }, text);
}

export const filesInFolder = ({ files }: LibraryIndex, folder: IgnoredFolder): string[] =>
  [...files].filter(([, file]) => isFileIn(file, folder)).map(([id]) => id);

export function ignoreFolder(library: LibraryIndex, folder: IgnoredFolder, name: string): void {
  const files = marked(filesInFolder(library, folder), true);
  apply(library, { files, add: folder }, `Ignored the folder ${name}`);
}

/** All its videos come back, except those in another folder that is still ignored. */
export function stopIgnoringFolder(
  library: LibraryIndex,
  folder: IgnoredFolder,
  name: string,
): void {
  const others = library.ignoredMarks.folders.filter((other) => !isSameFolder(other, folder));
  const isInOther = folderTest(others);
  const ids = filesInFolder(library, folder).filter((id) => !isInOther(library.files.get(id)!));
  const files = marked(ids, null);
  apply(library, { files, remove: folder }, `The folder ${name} is no longer ignored`);
}

/** All videos of a title, or the one file. Missing ones too, or they would come back later. */
export const videosOf = ({ type, id }: ItemTarget, { files }: LibraryIndex): string[] =>
  type === "file"
    ? files.has(id)
      ? [id]
      : []
    : [...files].filter(([, file]) => file.titleId === id).map(([fileId]) => fileId);

/**
 * What a person can choose from on the page of an item: its videos without the ignored ones, which
 * the page does not show. When all are ignored, there is nothing else to mean.
 */
export function shownVideosOf(target: ItemTarget, library: LibraryIndex): string[] {
  const all = videosOf(target, library);
  const shown = all.filter((id) => !library.ignored.has(id));
  return shown.length > 0 ? shown : all;
}

let choice: (() => void) | null = null;

/** While videos are being chosen on a page, the shortcut acts on those. */
export function useIgnoreChoice(run: (() => void) | null): void {
  useEffect(() => {
    choice = run;
    return () => {
      choice = null;
    };
  });
}

/** What the shortcut does: ignores all of an item, or brings it back when all of it is ignored. */
export function toggleIgnored(library: LibraryIndex, target: ItemTarget): void {
  if (choice) {
    choice();
    return;
  }
  const ids = videosOf(target, library);
  const name = itemName(library, target);
  if (ids.length === 0) notify({ text: `${name} has no videos in your library` });
  else setIgnored(library, ids, !ids.every((id) => library.ignored.has(id)), name);
}

/** When the poster or row in focus disappears, the one after it gets the focus. */
function keepPlace(): void {
  const active = document.activeElement;
  const all = [...document.querySelectorAll<HTMLElement>("main [data-target]")];
  const at = all.findIndex((element) => element.contains(active));
  if (at === -1) return;
  const near = [...all.slice(at + 1), ...all.slice(0, at).toReversed()];
  const until = Date.now() + 1000;
  const look = () => {
    if (all[at]!.isConnected) {
      if (Date.now() < until) requestAnimationFrame(look);
      return;
    }
    if (document.activeElement !== document.body) return;
    const next = near.find((element) => element.isConnected);
    const control = next?.matches("a, button")
      ? next
      : next?.querySelector<HTMLElement>("input, a");
    if (control) focus(control);
  };
  requestAnimationFrame(look);
}
