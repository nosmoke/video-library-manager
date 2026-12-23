import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

interface Arguments {
  folder: string;
  paths: string[];
  contents: string;
}

const TRACKS = {
  audio: [{ language: "eng", codec: "AC-3", channels: 6, title: null }],
  subtitles: [],
};

/**
 * Answers the interface's native commands from real folders of this computer,
 * so that scanning can be tested against the emulators without Windows. The
 * real native part has its own tests, in apps/windows/src-tauri and windows.spec.ts.
 */
export async function standInForNative(
  page: Page,
  nextFolder: () => string | null,
  more: Record<string, (args: never) => unknown> = {},
) {
  const marker = (folder: string) => join(folder, ".video-library-manager.json");
  const facts = async (path: string) => {
    const { size, mtimeMs } = await stat(path);
    return { size, modifiedAt: Math.floor(mtimeMs) };
  };
  const commands: Record<string, (args: Arguments) => unknown> = {
    computer_name: () => "TEST-PC",
    pick_folder: nextFolder,
    async list_videos({ folder }) {
      const entries = await readdir(folder, { recursive: true, withFileTypes: true });
      const videos = entries.filter((entry) => entry.isFile() && /\.(mkv|mp4)$/.test(entry.name));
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
            .update(await readFile(join(folder, path)))
            .digest("hex"),
          durationSeconds: 3725,
          width: 1920,
          height: 1080,
          tracks: TRACKS,
        })),
      ),
    async read_tracks({ folder, paths }) {
      const { files, subtitles } = (await commands.list_videos!({ folder } as Arguments)) as {
        files: { path: string }[];
        subtitles: string[];
      };
      const videos = files.map(({ path }) => path);
      return {
        tracks: paths.map(() => TRACKS),
        reached: paths.map((path) => videos.includes(path)),
        videos,
        subtitles,
      };
    },
    async read_marker({ folder }) {
      await readdir(folder);
      return existsSync(marker(folder)) ? readFile(marker(folder), "utf8") : null;
    },
    write_marker: ({ folder, contents }) => writeFile(marker(folder), contents, { flag: "wx" }),
    ...(more as Record<string, (args: Arguments) => unknown>),
  };
  await page.exposeFunction("callNative", async (command: string, args: Arguments) => {
    if (!commands[command]) throw new Error(`No stand-in for ${command}`);
    return (await commands[command](args)) ?? null;
  });
  await page.addInitScript(() => {
    const { callNative } = window as unknown as {
      callNative: (command: string, args: unknown) => Promise<unknown>;
    };
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: callNative } });
  });
}

/** Each file's content is its own first path, so that a moved file stays the same. */
export async function putVideos(folder: string, paths: string[]) {
  for (const path of paths) {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), path);
  }
}
