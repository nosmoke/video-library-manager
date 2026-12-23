// @vitest-environment jsdom
import { unpackFile, type Content, type FileEntry, type LibraryRoot } from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";
import type { FolderCandidate } from "../src/platform.ts";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
vi.stubGlobal("__EMULATORS__", false);
const { findFolders, missingFolders, recognizeFolder, usableAtOnce } =
  await import("../src/folder-finder.ts");
const { isScanDue } = await import("../src/automatic-scans.ts");
const { markerFor } = await import("../src/scanner.ts");

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 23);
const root = (more: Partial<LibraryRoot> = {}): LibraryRoot => ({
  name: "Folder",
  createdAt: 1,
  updatedAt: 1,
  lastScanAt: NOW - 7 * HOUR,
  removing: false,
  ...more,
});

let disks: Record<string, Record<string, number>>;
let candidates: FolderCandidate[];
let asked: string[][];
let reads: number;
const names = Array.from({ length: 30 }, (_, n) => `Show ${n}/S01E01.mkv`);
const files = new Map<string, FileEntry>(
  names.map((path, n) => [`${n}`, unpackFile(JSON.stringify(["tv", path, 1]))]),
);
const parts = {
  roots: new Map([
    ["tv", root()],
    ["movies", root()],
  ]),
  files,
  native: {
    findFolders: async (wanted: string[][]) => {
      asked = wanted;
      return candidates;
    },
    listVideos: async (folder: string) => {
      if (!disks[folder]) throw new Error("offline");
      return {
        files: Object.entries(disks[folder]).map(([path, size]) => ({ path, size, modifiedAt: 1 })),
        subtitles: [],
        unreadable: [],
        unusableNames: [],
      };
    },
    readMarker: async (folder: string) => {
      if (!disks[folder]) throw new Error("offline");
      return null;
    },
  },
  loadContents: async (ids: string[]) => {
    reads += ids.length;
    return new Map<string, Content>(ids.map((id) => [id, { size: Number(id), fingerprint: "x" }]));
  },
};

beforeEach(() => {
  const same = Object.fromEntries(names.map((path, n) => [path.toUpperCase(), n]));
  const otherSizes = Object.fromEntries(names.map((path) => [path, 999]));
  disks = { "M:": same, "N:": otherSizes, "O:": { "Show 1/S01E01.mkv": 1 } };
  candidates = [];
  reads = 0;
});

test("a folder without a marker is recognised by names and sizes", async () => {
  const which = (location: string) => recognizeFolder(location, ["movies", "tv"], parts);
  expect(await which("M:")).toBe("tv");
  expect(reads).toBe(10);
  expect(await which("N:")).toBeNull();
  expect(await which("O:")).toBeNull();
});

test("folders are looked for if they are not here, or no longer where they were", async () => {
  expect(await missingFolders(parts, { tv: "M:" })).toEqual(["movies"]);
  expect(await missingFolders(parts, { tv: "X:", movies: "M:" })).toEqual(["tv"]);
  const removing = { ...parts, roots: new Map([["tv", root({ removing: true })]]) };
  expect(await missingFolders(removing, {})).toEqual([]);
});

test("a marked folder is certain, and a similar one is offered", async () => {
  candidates = [
    { location: "Z:", marker: null, resembles: [0] }, // offline by now
    { location: "M:", marker: null, resembles: [0] },
    { location: "E:\\Movies", marker: markerFor("movies"), resembles: [] },
    { location: "F:\\Other", marker: markerFor("another library"), resembles: [0] },
  ];
  const found = await findFolders(["tv", "movies"], {}, parts);
  expect(asked[0]).toHaveLength(30);
  expect(found).toEqual([
    { rootId: "tv", location: "M:", isMarked: false },
    { rootId: "movies", location: "E:\\Movies", isMarked: true },
  ]);
  expect(usableAtOnce(found, {}).map(({ rootId }) => rootId)).toEqual(["movies"]);
  // It may be a backup of a drive that is switched off.
  expect(usableAtOnce(found, { movies: "D:\\Movies" })).toEqual([]);
  const twice = [...found, { rootId: "movies", location: "G:\\Copy", isMarked: true }];
  expect(usableAtOnce(twice, {})).toEqual([]);
});

test.each<[string, boolean, Parameters<typeof isScanDue>]>([
  [
    "scanned long ago",
    true,
    [{ hours: 6, locations: { a: "D:" } }, new Map([["a", root()]]), null, NOW],
  ],
  [
    "not that long ago",
    false,
    [{ hours: 8, locations: { a: "D:" } }, new Map([["a", root()]]), null, NOW],
  ],
  [
    "switched off",
    false,
    [{ hours: 0, locations: { a: "D:" } }, new Map([["a", root()]]), null, NOW],
  ],
  [
    "tried an hour ago",
    false,
    [{ hours: 6, locations: { a: "D:" } }, new Map([["a", root()]]), NOW - HOUR, NOW],
  ],
  ["only on another PC", false, [{ hours: 6, locations: {} }, new Map([["a", root()]]), null, NOW]],
  [
    "never scanned",
    false,
    [{ hours: 6, locations: { a: "D:" } }, new Map([["a", root({ lastScanAt: null })]]), null, NOW],
  ],
  [
    "being removed",
    false,
    [{ hours: 6, locations: { a: "D:" } }, new Map([["a", root({ removing: true })]]), null, NOW],
  ],
  [
    "a wrong clock",
    true,
    [
      { hours: 6, locations: { a: "D:" } },
      new Map([["a", root({ lastScanAt: NOW + 99 * HOUR })]]),
      null,
      NOW,
    ],
  ],
])("an automatic scan, %s: %s", (_, due, [settings, roots, startedAt, now]) => {
  expect(isScanDue(settings, roots, startedAt, now)).toBe(due);
});
