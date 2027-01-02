import {
  can as platformCan,
  type Capability,
  type FileFacts,
  type ListedFile,
  type LocalSettings,
  type PlaybackReport,
  type TextLine,
  type VideoMoment,
} from "@vlm/core";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { TrackReport } from "./tracks.ts";

export const platform = __PLATFORM__;
export const appVersion = __APP_VERSION__;

/** Whether the running app has an ability. Ask this, never for the platform. */
export const can = (capability: Capability): boolean => platformCan(platform, capability);

/** The `code` of a refused playVideo or showInFolder; see apps/windows/src-tauri/src/player.rs. */
export type PlayErrorCode =
  "folder-unreachable" | "file-missing" | "player-missing" | "image-failed" | "start-failed";

/** Commands of the native Windows part; see apps/windows/src-tauri/src/lib.rs. */
export const native = {
  /** Signs in through the normal browser and returns a Google ID token. */
  googleSignIn: () => invoke<string>("google_sign_in"),
  computerName: () => invoke<string>("computer_name"),
  /** The version of a newer release, or null if this is the newest. */
  checkForUpdate: () => invoke<string | null>("check_for_update"),
  /** Installs the newest release, which closes the app and opens it again. */
  installUpdate: () => invoke<void>("install_update"),
  /** Lets the person choose a folder. Null when they cancel. */
  pickFolder: () => invoke<string | null>("pick_folder"),
  /** Lets the person choose a program, such as a media player. Null when they cancel. */
  pickProgram: () => invoke<string | null>("pick_program"),
  /**
   * Asks the Claude Code on this PC and returns what it prints. Fails with
   * "claude-not-installed" where there is none.
   */
  askClaude: (question: {
    model: string;
    instructions: string;
    schema: string;
    question: string;
    /** Whether Claude may search the web for the answer. */
    search: boolean;
  }) => invoke<string>("ask_claude", question),
  hasClaudeApiKey: () => invoke<boolean>("has_claude_api_key"),
  /** Kept in Windows Credential Manager. Null removes it. */
  setClaudeApiKey: (key: string | null) => invoke<void>("set_claude_api_key", { key }),
  /** A JPEG as base64. Null when Windows cannot show this video; fails when it is out of reach. */
  stillImage: (path: string) =>
    invoke<{ width: number; height: number; image: string } | null>("still_image", { path }),
  /**
   * What can be read in a video at several moments: at these parts of it, from 0 to 1, or else where a
   * title is likely. Empty when Windows cannot decode it; fails when it is out of reach.
   */
  readFrames: (path: string, parts?: number[]) =>
    invoke<VideoMoment[]>("read_frames", { path, parts }),
  /** Whether this PC has ffmpeg, which reads videos that Windows cannot decode. */
  hasFfmpeg: () => invoke<boolean>("has_ffmpeg"),
  /** Pictures at those moments, in the same order, or none at all. */
  picturesAt: (path: string, seconds: number[]) =>
    invoke<{ width: number; height: number; image: string }[]>("pictures_at", { path, seconds }),
  /** The main picture of each web page that has one, or of an address that is a picture itself. */
  webPictures: (pages: string[]) =>
    invoke<{ page: string; width: number; height: number; image: string; lines: TextLine[] }[]>(
      "web_pictures",
      { pages },
    ),
  /** Opens a web page in the person's own browser. */
  openLink: (url: string) => invoke<void>("open_link", { url }),
  /** Opens a video on YouTube in that browser, and presses F there. The name is that on YouTube. */
  openFullScreen: (url: string, name: string) => invoke<void>("open_full_screen", { url, name }),
  /** Colors the title bar. */
  setTheme: async (theme: "system" | "light" | "dark") =>
    getCurrentWindow().setTheme(theme === "system" ? null : theme),
  /** Covers the screen that the window is on, or goes back to the window; use full-screen.ts. */
  setFullScreen: async (isOn: boolean) => getCurrentWindow().setFullscreen(isOn),
  /** Whether Windows starts the app when the person signs in. */
  startsWithWindows: () => invoke<boolean>("starts_with_windows"),
  setStartsWithWindows: (on: boolean) => invoke<void>("set_starts_with_windows", { on }),
  /** Whether this PC shows the time as 21:05, and not as 9:05 PM. */
  has24HourClock: () => invoke<boolean>("has_24_hour_clock"),
  /** Fails when the folder itself cannot be read, such as when its drive is offline. */
  listVideos: (folder: string) =>
    invoke<{
      files: ListedFile[];
      subtitles: string[];
      unreadable: string[];
      unusableNames: string[];
    }>("list_videos", { folder }),
  /** Opens files; the answers are in the order of `paths`. */
  inspectVideos: (folder: string, paths: string[]) =>
    invoke<(FileFacts | { error: string })[]>("inspect_videos", { folder, paths }),
  /** The drives of this PC, and the servers it uses, such as "\\\\PC". */
  placesToSearch: (near: string[]) => invoke<string[]>("places_to_search", { near }),
  /** Looks for library folders in one of those places, or in a folder; use folder-finder.ts. */
  searchPlace: (place: string, wanted: string[][]) =>
    invoke<{ found: FolderCandidate[]; complete: boolean }>("search_place", { place, wanted }),
  /** Sizes in the order of `paths`, and null for a video that is not there. */
  videoSizes: (folder: string, paths: string[]) =>
    invoke<(number | null)[]>("video_sizes", { folder, paths }),
  /** Audio tracks and subtitles; use readTracks in tracks.ts. */
  readTracks: (folder: string, paths: string[]) =>
    invoke<TrackReport>("read_tracks", { folder, paths }),
  /** The text of the marker file, or null when there is none. Fails like listVideos. */
  readMarker: (folder: string) => invoke<string | null>("read_marker", { folder }),
  /** Fails when there is a marker already, or when this PC may not write there. */
  writeMarker: (folder: string, contents: string) =>
    invoke<void>("write_marker", { folder, contents }),
  /**
   * Starts the player, at `start` in seconds or where it wants to when that is null. Returns a number
   * for the two calls below.
   */
  playVideo: (
    folder: string,
    file: string,
    player: LocalSettings["player"],
    start: number | null,
  ) => invoke<number>("play_video", { folder, file, player, start }),
  /** Answers when the player has closed. */
  playbackReport: (id: number) => invoke<PlaybackReport>("playback_report", { id }),
  /** The app may close from now on; until then, closing it only hides its window. */
  playbackSaved: (id: number) => invoke<void>("playback_saved", { id }),
  /** Opens the folder of a file or folder in Windows, with it selected. Fails like playVideo. */
  showInFolder: (folder: string, file: string) => invoke<void>("show_in_folder", { folder, file }),
  /** Whether DVD Profiler is installed, and its collections. Starts nothing. */
  findDvdProfiler: () => invoke<FoundDvdProfiler>("find_dvd_profiler"),
  /** Starts DVD Profiler, which exports the collection in this folder as XML and closes. */
  exportDvdProfiler: (folder: string) => invoke<ArrayBuffer>("export_dvd_profiler", { folder }),
  /** An XML file that the person chooses. Empty when they cancel. */
  pickDvdExport: () => invoke<ArrayBuffer>("pick_dvd_export"),
  /** True when nobody touched this PC for so many seconds, and no program plays a video. */
  isUnused: (seconds: number) => invoke<boolean>("is_unused", { seconds }),
  /** Lets the person choose where to save a file. False when they cancel. */
  saveFile: (name: string, contents: Uint8Array) =>
    invoke<boolean>("save_file", contents, { headers: { name } }),
  /** Where a player is installed on this PC, or null. */
  findPlayer: (preset: LocalSettings["player"]["preset"]) =>
    invoke<string | null>("find_player", { preset }),
};

export interface FoundDvdProfiler {
  isInstalled: boolean;
  isOpen: boolean;
  collections: DvdProfilerCollection[];
}

export interface DvdProfilerCollection {
  name: string;
  folder: string;
  /** When its discs were last changed. Opening DVD Profiler does not count. */
  changedAt: number;
}

/** A folder with a marker file, or with most of the names in some of the `wanted` lists. */
export interface FolderCandidate {
  location: string;
  /** The text of the marker file. */
  marker: string | null;
  /** Positions in `wanted`. */
  resembles: number[];
}

/** The commands that library folders need, so that tests can replace them. */
export type FolderAccess = Pick<
  typeof native,
  "listVideos" | "inspectVideos" | "readTracks" | "readMarker" | "writeMarker"
>;

/** Opens a web page outside the app. */
export const openLink = (url: string): Promise<unknown> =>
  platform === "windows"
    ? native.openLink(url)
    : Promise.resolve(window.open(url, "_blank", "noopener"));

/** Saves a file where the person wants it, or in the browser's folder for downloads. False when they cancel. */
export async function saveFile(name: string, contents: Blob): Promise<boolean> {
  if (platform === "windows")
    return native.saveFile(name, new Uint8Array(await contents.arrayBuffer()));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(contents);
  link.download = name;
  link.click();
  // The browser reads it after this returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return true;
}
