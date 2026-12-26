import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

interface Arguments {
  folder: string;
  place: string;
  paths: string[];
  contents: string;
  wanted: string[][];
}

/** What one simulated PC can reach. */
interface Pc {
  name?: string;
  /** Where the app looks for library folders: in these folders and one level below. */
  drives?: string[];
  readOnly?: boolean;
  /** Network shares such as "\\\\PC\\Videos", and the folders of this computer behind them. */
  shares?: Record<string, string>;
  /** Before 0.7.6, the files of a DVD were listed one by one. */
  listsDiscs?: () => boolean;
}

const TRACKS = {
  audio: [{ language: "eng", codec: "AC-3", channels: 6, title: null }],
  subtitles: [],
};

/** Music is in stereo, unless its name says otherwise. */
const tracksOf = (path: string) =>
  path.endsWith(".m4a") && !path.includes("Atmos")
    ? { ...TRACKS, audio: [{ ...TRACKS.audio[0]!, channels: 2 }] }
    : { ...TRACKS, audio: [{ ...TRACKS.audio[0]!, atmos: path.includes("Atmos.m4a") }] };

/**
 * Answers the interface's native commands from real folders of this computer,
 * so that scanning can be tested against the emulators without Windows. The
 * real native part has its own tests, in apps/windows/src-tauri and windows.spec.ts.
 */
export async function standInForNative(
  page: Page,
  nextFolder: () => string | null,
  more: Record<string, (args: never) => unknown> = {},
  {
    name = "TEST-PC",
    drives = [],
    readOnly = false,
    shares = {},
    listsDiscs = () => true,
  }: Pc = {},
) {
  const marker = (folder: string) => join(folder, ".video-library-manager.json");
  const facts = async (path: string) => {
    const { size, mtimeMs } = await stat(path);
    return { size, modifiedAt: Math.floor(mtimeMs) };
  };
  const content = async (path: string) =>
    (await stat(path)).isDirectory() ? (await readdir(path)).join() : readFile(path);
  /** The folder behind a share, and any other path as it is. */
  const local = (path: string) => {
    const share = Object.keys(shares).find((one) => path.startsWith(one));
    return share ? shares[share] + path.slice(share.length).replaceAll("\\", "/") : path;
  };
  const shared = (path: string) => {
    const share = Object.keys(shares).find((one) => path.startsWith(shares[one]!));
    return share ? share + path.slice(shares[share]!.length).replaceAll("/", "\\") : path;
  };
  const commands: Record<string, (args: Arguments) => unknown> = {
    computer_name: () => name,
    read_frames: () => [],
    pictures_at: () => [],
    has_ffmpeg: () => false,
    web_pictures: () => [],
    pick_folder: nextFolder,
    async list_videos({ folder }) {
      const entries = await readdir(folder, { recursive: true, withFileTypes: true });
      const isVideo = listsDiscs() ? /\.(mkv|mp4|m4a)$/ : /\.(mkv|mp4|VOB)$/;
      const videos = entries.filter((entry) =>
        entry.isFile() ? isVideo.test(entry.name) : listsDiscs() && entry.name === "VIDEO_TS",
      );
      const files = videos.map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path: path.slice(folder.length + 1), ...(await facts(path)) };
      });
      const subtitles = entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".srt"))
        .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1));
      return { files: await Promise.all(files), subtitles, unreadable: [], unusableNames: [] };
    },
    inspect_videos: ({ folder, paths }) =>
      Promise.all(
        paths.map(async (path) => ({
          ...(await facts(join(folder, path))),
          fingerprint: createHash("sha256")
            .update(await content(join(folder, path)))
            .digest("hex"),
          durationSeconds: 3725,
          width: 1920,
          height: 1080,
          tracks: tracksOf(path),
        })),
      ),
    async read_tracks({ folder, paths }) {
      const { files, subtitles } = (await commands.list_videos!({ folder } as Arguments)) as {
        files: { path: string }[];
        subtitles: string[];
      };
      const videos = files.map(({ path }) => path);
      return {
        tracks: paths.map(tracksOf),
        reached: paths.map((path) => videos.includes(path)),
        videos,
        subtitles,
      };
    },
    async read_marker({ folder }) {
      await readdir(folder);
      return existsSync(marker(folder)) ? readFile(marker(folder), "utf8") : null;
    },
    write_marker: ({ folder, contents }) => {
      if (readOnly) throw new Error("Access is denied.");
      return writeFile(marker(folder), contents, { flag: "wx" });
    },
    places_to_search: () => drives,
    async search_place({ place, wanted }) {
      const found = [];
      const below = await readdir(place, { withFileTypes: true });
      const folders = below.filter((entry) => entry.isDirectory());
      for (const inside of ["", ...folders.map((folder) => folder.name)]) {
        const location = join(place, inside);
        const names = new Set(await readdir(location));
        const resembles = wanted.flatMap((want, index) =>
          want.some((one) => names.has(one)) ? [index] : [],
        );
        const text = existsSync(marker(location)) ? await readFile(marker(location), "utf8") : null;
        if (text !== null || resembles.length > 0)
          found.push({ location: shared(location), marker: text, resembles });
      }
      return { found, complete: true };
    },
    async video_sizes({ folder, paths }) {
      await readdir(folder);
      const sizes = paths.map((path) => facts(join(folder, path)).catch(() => null));
      return (await Promise.all(sizes)).map((one) => one?.size ?? null);
    },
    ...(more as Record<string, (args: Arguments) => unknown>),
  };
  await page.exposeFunction("callNative", async (command: string, args: Arguments) => {
    if (!commands[command]) throw new Error(`No stand-in for ${command}`);
    const reached = { ...args };
    if (args?.folder) reached.folder = local(args.folder);
    if (args?.place) reached.place = local(args.place);
    return (await commands[command](reached)) ?? null;
  });
  await page.addInitScript(() => {
    const { callNative } = window as unknown as {
      callNative: (command: string, args: unknown) => Promise<unknown>;
    };
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: callNative,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      },
    });
  });
}

/** Each file's content is its own first path, so that a moved file stays the same. */
export async function putVideos(folder: string, paths: string[]) {
  for (const path of paths) {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), path);
  }
}
