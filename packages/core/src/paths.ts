/**
 * Paths inside a library folder are stored exactly as the disk spells them,
 * but with forward slashes, so that the same file has the same path on every PC.
 */

/** Turns a Windows path relative to a root into its stored form. */
export function toStoredPath(relative: string): string {
  const path = relative.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (path === "" || path.split("/").some((part) => part === "" || part === "." || part === ".."))
    throw new Error(`Not a path inside a library folder: ${relative}`);
  return path;
}

/**
 * Joins a stored path to where the root is on this PC. Checks the path again,
 * because it comes from the database and will be handed to a media player.
 */
export function toLocalPath(rootLocation: string, storedPath: string): string {
  const inside = toStoredPath(storedPath);
  if (inside.includes(":")) throw new Error(`Not a valid Windows path: ${storedPath}`);
  return `${rootLocation.replace(/[\\/]+$/, "")}\\${inside.replaceAll("/", "\\")}`;
}

/** Music without a picture, which is shown as a music video. See isWanted in scan.ts. */
export const isAudioFile = (path: string): boolean => /\.m4a$/i.test(path);

/** Windows ignores case, so compare paths by this and never by the raw text. */
export function pathKey(storedPath: string): string {
  return storedPath.toLowerCase();
}

/** True when `path` is `folder` or anything below it. An empty folder is the root. */
export function isInFolder(path: string, folder: string): boolean {
  if (folder === "") return true;
  const [p, f] = [pathKey(path), pathKey(folder)];
  return p === f || p.startsWith(`${f}/`);
}
