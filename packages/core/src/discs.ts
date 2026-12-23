/**
 * Films that are a folder of files. The path of such a video is that of the
 * folder VIDEO_TS or BDMV, or that of VIDEO_TS.IFO when the files of a DVD lie
 * directly in the folder of the film. disc.rs in apps/windows finds them.
 */
import { pathKey } from "./paths.ts";

export type DiscKind = "DVD" | "Blu-ray";

const lastName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

const KINDS = new Map<string, DiscKind>([
  ["video_ts", "DVD"],
  ["video_ts.ifo", "DVD"],
  ["bdmv", "Blu-ray"],
]);

/** Null for a video that is an ordinary file. */
export const discKind = (path: string): DiscKind | null =>
  KINDS.get(pathKey(lastName(path))) ?? null;

export const isDisc = (path: string): boolean => discKind(path) !== null;

/**
 * The path that carries the name of a video: the file itself, or the folder
 * that a disc is in. Empty for a disc directly in the library folder.
 */
export const namedPath = (path: string): string => (isDisc(path) ? folderOf(path) : path);

/** True for one of the video files that make up a DVD. A scan lists only the DVD. */
export const isInsideDvd = (path: string): boolean =>
  /(^|\/)video_ts\/[^/]+\.vob$/.test(pathKey(path));

/** Whether a video that was listed by itself before is a part of this disc. */
export function isPartOf(path: string, disc: string): boolean {
  const [part, whole] = [pathKey(path), pathKey(disc)];
  switch (lastName(whole)) {
    case "video_ts":
      return folderOf(part) === whole && part.endsWith(".vob");
    case "video_ts.ifo":
      return (
        folderOf(part) === folderOf(whole) && /^(video_ts|vts_\d\d_\d)\.vob$/.test(lastName(part))
      );
    case "bdmv":
      return part.startsWith(`${whole}/`);
    default:
      return false;
  }
}
