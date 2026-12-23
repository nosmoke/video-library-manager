/** Which videos are ignored: those marked themselves, and those in an ignored folder. */
import type { FileEntry } from "./compact-index.ts";
import type { IgnoredFolder, IgnoredMarks } from "./format.ts";
import { isInFolder, pathKey } from "./paths.ts";

type Place = Pick<FileEntry, "rootId" | "path">;

const folderKey = ({ rootId, path }: Place): string => `${rootId}/${pathKey(path)}`;

export const isSameFolder = (a: Place, b: Place): boolean => folderKey(a) === folderKey(b);

/** Whether a file is somewhere in a folder. The path "" is the whole library folder. */
export const isFileIn = (file: Place, folder: Place): boolean =>
  file.rootId === folder.rootId && isInFolder(file.path, folder.path);

/** Quick for many files, because it looks up each file's own folders. */
export function folderTest(folders: readonly IgnoredFolder[]): (file: Place) => boolean {
  const keys = new Set(folders.map(folderKey));
  return ({ rootId, path }) => {
    if (keys.size === 0) return false;
    let folder = pathKey(path);
    while (folder !== "") {
      folder = folder.slice(0, Math.max(0, folder.lastIndexOf("/")));
      if (keys.has(`${rootId}/${folder}`)) return true;
    }
    return false;
  };
}

/** A file's own mark wins over its folder, so one video of an ignored folder can be shown. */
export function ignoredFiles(
  files: ReadonlyMap<string, Place>,
  marks: IgnoredMarks,
): ReadonlySet<string> {
  const isInIgnored = folderTest(marks.folders);
  const ignored = new Set<string>();
  for (const [id, file] of files) if (marks.files[id] ?? isInIgnored(file)) ignored.add(id);
  return ignored;
}

/**
 * The files that only their folder hides. They get a mark of their own, because
 * a folder that is renamed would otherwise bring them back.
 */
export function unmarkedFiles(files: ReadonlyMap<string, Place>, marks: IgnoredMarks): string[] {
  const isInIgnored = folderTest(marks.folders);
  return [...files]
    .filter(([id, file]) => marks.files[id] === undefined && isInIgnored(file))
    .map(([id]) => id);
}
