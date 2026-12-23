/** Reads the audio tracks and subtitles of videos that are in the library already. */
import {
  describeTracks,
  matchSubtitles,
  pathKey,
  type FileEntry,
  type Tracks,
  type TracksInside,
} from "@vlm/core";
import { getLocalSettings } from "./local-settings.ts";
import { native } from "./platform.ts";

const FILES_PER_READ = 40;

/** What the native part tells about some files of one library folder. */
export interface TrackReport {
  /** In the order asked. Null for a file that cannot be read. */
  tracks: (TracksInside | null)[];
  /** Which of the files are there, in the same order. */
  reached: boolean[];
  /** All videos and subtitle files near them. */
  videos: string[];
  subtitles: string[];
}

/**
 * Leaves out files that this PC cannot reach now, and never fails because of
 * them. A format that cannot be read gives null, not an empty list.
 */
export async function readTracks(
  files: Iterable<readonly [string, FileEntry]>,
  read: (folder: string, paths: string[]) => Promise<TrackReport> = native.readTracks,
  locations: Record<string, string> = getLocalSettings().rootLocations,
): Promise<Map<string, Tracks>> {
  const byRoot = new Map<string, { id: string; path: string }[]>();
  for (const [id, { rootId, path }] of files)
    byRoot.set(rootId, [...(byRoot.get(rootId) ?? []), { id, path }]);

  const found = new Map<string, Tracks>();
  for (const [rootId, wanted] of byRoot) {
    const location = locations[rootId];
    if (location === undefined) continue;
    for (let start = 0; start < wanted.length; start += FILES_PER_READ) {
      const some = wanted.slice(start, start + FILES_PER_READ);
      try {
        const report = await read(
          location,
          some.map(({ path }) => path),
        );
        const matched = new Map(
          [...matchSubtitles(report.videos, report.subtitles)].map(([path, tracks]) => [
            pathKey(path),
            tracks,
          ]),
        );
        some.forEach(({ id, path }, index) => {
          if (report.reached[index])
            found.set(id, describeTracks(report.tracks[index]!, matched.get(pathKey(path))));
        });
      } catch (error) {
        console.warn("Audio tracks and subtitles were not read", error);
      }
    }
  }
  return found;
}
