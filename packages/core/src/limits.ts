/** What a profile may see. The rules are explained at limitLibrary. */
import type { FileEntry, TitleEntry } from "./compact-index.ts";
import {
  isExtra,
  type ProfileLimits,
  type Target,
  type TitleKind,
  type VideoType,
} from "./format.ts";
import { isInFolder, pathKey } from "./paths.ts";
import type { FilmList } from "./releases.ts";
import { searchable } from "./search.ts";

export interface LibraryEntries {
  titles: ReadonlyMap<string, TitleEntry>;
  files: ReadonlyMap<string, FileEntry>;
  films?: ReadonlyMap<number, FilmList>;
}

/** The highest age of kid-friendly mode when no age was chosen. */
export const KID_FRIENDLY_AGE = 10;

const TYPE_OF_KIND: Record<TitleKind, VideoType> = {
  movie: "movie",
  series: "episode",
  short: "short",
  "music-video": "music-video",
  "stand-up": "stand-up",
  "home-video": "home-video",
  other: "other",
};
/**
 * Concerts are music videos here too, because that is where they are shown. Staged musicals count as
 * movies, because older apps could not read a type of their own.
 */
export const typeOfTitle = ({
  kind,
  isConcert,
}: Pick<TitleEntry, "kind" | "isConcert">): VideoType =>
  kind === "movie" && isConcert ? "music-video" : TYPE_OF_KIND[kind];

/** The highest age that may be shown, or null for no age limit. */
export const maximumAgeOf = ({ maximumAge, kidFriendly }: ProfileLimits): number | null =>
  maximumAge ?? (kidFriendly ? KID_FRIENDLY_AGE : null);

/** Whether the limits leave anything out at all. */
export function isLimited(limits: ProfileLimits | null): limits is ProfileLimits {
  if (!limits) return false;
  const { filter, kidFriendly, maximumAge, alwaysHide } = limits;
  const parts = filter ? [filter.types, filter.genres, filter.languages, filter.folders] : [];
  return (
    kidFriendly ||
    maximumAge !== null ||
    alwaysHide.length > 0 ||
    parts.some((values) => values.length > 0)
  );
}

type Verdict = "show" | "hide" | null;

/** One of the two lists, ready for looking things up. */
function lookUp(list: readonly Target[]) {
  const titles = new Set<string>();
  const files = new Set<string>();
  const folders: { rootId: string; path: string }[] = [];
  for (const target of list) {
    if (target.type === "title") titles.add(target.id);
    else if (target.type === "file") files.add(target.id);
    else folders.push(target);
  }
  return {
    hasTitle: (id: string) => titles.has(id),
    hasFile: (id: string, file: FileEntry) => files.has(id) || isInOneOf(file, folders),
  };
}

const isInOneOf = (file: FileEntry, folders: readonly { rootId: string; path: string }[]) =>
  folders.some(({ rootId, path }) => rootId === file.rootId && isInFolder(file.path, path));

/** Nothing chosen allows everything. */
const allows = <T>(chosen: readonly T[], value: T | null) =>
  chosen.length === 0 || (value !== null && chosen.includes(value));

/**
 * Leaves out everything that a profile may not see:
 *
 * 1. What is on the "always hide" list, or in a folder on it, is hidden.
 * 2. Of the rest, what is on the "always show" list is shown.
 * 3. Of the rest, only what passes the filter and the age limit is shown.
 *
 * A title on a list covers all its files, but a file or folder that is hidden
 * stays hidden inside a title that is shown. A title of which every full video
 * is hidden disappears with its trailers and other extras. A file that has not
 * been identified has no type, genre, language or rating. Movies that only a film
 * series lists are left out, because nobody knows their rating.
 */
export function limitLibrary<T extends LibraryEntries>(
  library: T,
  limits: ProfileLimits | null,
): T {
  if (!isLimited(limits)) return library;
  const hide = lookUp(limits.alwaysHide);
  const show = lookUp(limits.alwaysShow);
  const maximumAge = maximumAgeOf(limits);
  const { types = [], genres = [], languages = [], folders = [] } = limits.filter ?? {};

  /** The filter and the age limit, apart from the folders. */
  const passes = (title: TitleEntry | null): boolean => {
    if (!allows(types, title && typeOfTitle(title))) return false;
    if (genres.length > 0 && !title?.genres.some((genre) => genres.includes(genre))) return false;
    if (!allows(languages, title?.language ?? null)) return false;
    const age = title?.minimumAge ?? null;
    if (age === null) return !limits.kidFriendly;
    return maximumAge === null || age <= maximumAge;
  };
  const verdicts = new Map<string, { list: Verdict; passes: boolean }>();
  for (const [id, title] of library.titles)
    verdicts.set(id, {
      list: hide.hasTitle(id) ? "hide" : show.hasTitle(id) ? "show" : null,
      passes: passes(title),
    });
  const unidentified = { list: null, passes: passes(null) };

  const files = new Map<string, FileEntry>();
  /** The titles with a full video, and those of them that keep one. */
  const [withVideo, keepingVideo, keepingExtra] = [new Set(), new Set(), new Set()];
  for (const [id, file] of library.files) {
    const { titleId } = file;
    const title = (titleId !== null && verdicts.get(titleId)) || unidentified;
    const isShown =
      title.list !== "hide" &&
      !hide.hasFile(id, file) &&
      (title.list === "show" ||
        show.hasFile(id, file) ||
        (title.passes && (folders.length === 0 || isInOneOf(file, folders))));
    if (isShown) files.set(id, file);
    if (titleId === null || file.missing) continue;
    if (!isExtra(file.role)) {
      withVideo.add(titleId);
      if (isShown) keepingVideo.add(titleId);
    } else if (isShown) keepingExtra.add(titleId);
  }

  const titles = new Map<string, TitleEntry>();
  for (const [id, title] of library.titles) {
    const verdict = verdicts.get(id)!;
    const isShown = withVideo.has(id)
      ? keepingVideo.has(id)
      : keepingExtra.has(id) ||
        verdict.list === "show" ||
        // Such as a title on a wishlist, which is in no folder.
        (verdict.list === null && verdict.passes && folders.length === 0);
    if (isShown) titles.set(id, title);
  }
  // Without its title, a file would appear on its own.
  for (const [id, { titleId }] of files)
    if (titleId !== null && library.titles.has(titleId) && !titles.has(titleId)) files.delete(id);
  return { ...library, titles, files, films: new Map() };
}

/** Every folder that holds videos, with those above it, for choosing from. */
export function foldersOf(files: Iterable<FileEntry>): { rootId: string; path: string }[] {
  const found = new Map<string, { rootId: string; path: string }>();
  for (const { rootId, path, missing } of files) {
    if (missing) continue;
    for (let end = path.lastIndexOf("/"); ; end = path.lastIndexOf("/", end - 1)) {
      const folder = path.slice(0, Math.max(0, end));
      const key = `${rootId}/${pathKey(folder)}`;
      if (found.has(key)) break; // and so are those above it
      found.set(key, { rootId, path: folder });
      if (end <= 0) break;
    }
  }
  return [...found.values()].toSorted(
    (a, b) =>
      a.rootId.localeCompare(b.rootId) || a.path.localeCompare(b.path, "en", { numeric: true }),
  );
}

/**
 * The folders that can still be added to a list. Those in it are left out with all that is inside
 * them, because the list covers that already. Of the other lists, only the folders themselves are
 * left out: hiding one folder inside a folder that is shown makes sense.
 */
export function foldersToAdd<T extends { rootId: string; path: string }>(
  folders: readonly T[],
  list: readonly Target[],
  otherLists: readonly Target[],
): T[] {
  const others = new Set(
    otherLists.flatMap((target) =>
      target.type === "folder" ? [`${target.rootId}/${pathKey(target.path)}`] : [],
    ),
  );
  const chosen = list.filter((target) => target.type === "folder");
  return folders.filter(
    ({ rootId, path }) =>
      !others.has(`${rootId}/${pathKey(path)}`) &&
      !chosen.some((folder) => folder.rootId === rootId && isInFolder(path, folder.path)),
  );
}

/**
 * The folders with all these words in their names or in those of the folders above them. Those that
 * have the words in their own name come first, before everything inside them.
 */
export function searchFolders<T extends { name: string; path: string }>(
  folders: readonly T[],
  query: string,
): T[] {
  const words = searchable(query).split(" ").filter(Boolean);
  if (words.length === 0) return [...folders];
  const hasAll = (text: string) => {
    const name = searchable(text);
    return words.every((word) => name.includes(word));
  };
  const found = folders.filter(({ name }) => hasAll(name));
  const isItself = ({ name, path }: T) => hasAll(path === "" ? name : path.split("/").at(-1)!);
  return [...found.filter(isItself), ...found.filter((folder) => !isItself(folder))];
}

export function sameTarget(a: Target, b: Target): boolean {
  if (a.type === "folder" || b.type === "folder")
    return (
      a.type === "folder" &&
      b.type === "folder" &&
      a.rootId === b.rootId &&
      pathKey(a.path) === pathKey(b.path)
    );
  return a.type === b.type && a.id === b.id;
}
