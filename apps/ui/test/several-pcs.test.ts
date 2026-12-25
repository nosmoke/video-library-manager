// @vitest-environment jsdom
import { unpackFile, type Content, type FileEntry, type LibraryRoot } from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";
import type { Search } from "../src/folder-finder.ts";
import type { FolderCandidate } from "../src/platform.ts";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
vi.stubGlobal("__EMULATORS__", false);
const { findFolders, missingFolders, recognizeFolder, usableAtOnce } =
  await import("../src/folder-finder.ts");
const { findLink, findSeveral, typedLocation } = await import("../src/folder-link.ts");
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
let markers: Record<string, string>;
let searched: string[];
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
    placesToSearch: async () => ["C:\\", "\\\\OFF"],
    searchPlace: async (place: string, wanted: string[][]) => {
      searched.push(place);
      asked = wanted;
      if (place === "\\\\OFF") throw new Error("no answer");
      return { found: candidates, complete: true };
    },
    videoSizes: async (folder: string, paths: string[]) => {
      if (!disks[folder]) throw new Error("offline");
      return paths.map((path) => disks[folder]![path.toUpperCase()] ?? null);
    },
    readMarker: async (folder: string) => {
      if (!disks[folder] && !markers[folder]) throw new Error("offline");
      return markers[folder] ?? null;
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
  disks = { "M:": same, "N:": otherSizes, "O:": { "SHOW 1/S01E01.MKV": 1 } };
  candidates = [];
  markers = {};
  searched = [];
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
  const steps: string[][] = [];
  const { found, looking, unanswered } = await findFolders(["tv", "movies"], {}, parts, (step) =>
    steps.push(step.looking),
  );
  expect(steps[0]).toEqual(["C:\\", "\\\\OFF"]);
  expect([looking, unanswered]).toEqual([[], ["\\\\OFF"]]);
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

test("a PC that never answers hides nothing, and the search ends without it", async () => {
  vi.useFakeTimers();
  try {
    candidates = [{ location: "E:\\Movies", marker: markerFor("movies"), resembles: [] }];
    const searchPlace = (place: string, wanted: string[][]) =>
      place === "\\\\OFF" ? new Promise<never>(() => {}) : parts.native.searchPlace(place, wanted);
    const silent = { ...parts, native: { ...parts.native, searchPlace } };
    const steps: Search[] = [];
    let result: Search | undefined;
    void findFolders(["movies"], {}, silent, (step) => steps.push(step)).then(
      (search) => (result = search),
    );
    const found = [{ rootId: "movies", location: "E:\\Movies", isMarked: true }];
    await vi.advanceTimersByTimeAsync(1000);
    expect(steps.at(-1)).toEqual({ found, looking: ["\\\\OFF"], unanswered: [] });
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(result).toEqual({ found, looking: [], unanswered: ["\\\\OFF"] });
  } finally {
    vi.useRealTimers();
  }
});

test("a typed place is understood as people write it", () => {
  const places = {
    ' "\\\\PC\\My Movies\\" ': "\\\\PC\\My Movies",
    "//pc/movies": "\\\\pc\\movies",
    "\\\\PC\\": "\\\\PC",
    "m:": "m:\\",
    "M:\\Movies\\": "M:\\Movies",
    "\\\\PC\\סרטים": "\\\\PC\\סרטים",
  };
  for (const [typed, place] of Object.entries(places)) expect(typedLocation(typed)).toBe(place);
  for (const wrong of ["", "Movies", "PC\\Movies", "\\\\?\\D:\\Movies", "\\\\"])
    expect(typedLocation(wrong), wrong).toBeNull();
});

test("a folder is linked where the person says, if its videos are there", async () => {
  const link = (typed: string, here = {}) => findLink("tv", typed, here, parts);
  disks = { ...disks, "\\\\PC\\TV": disks["M:"]!, "\\\\PC\\Few": disks["O:"]!, "D:\\Empty": {} };
  expect(await link("\\\\PC\\TV\\")).toEqual({ state: "found", location: "\\\\PC\\TV" });
  expect(searched).toEqual([]);
  expect(await link("\\\\PC\\Few")).toEqual({
    state: "unsure",
    location: "\\\\PC\\Few",
    here: 1,
    of: 30,
  });
  await expect(link("D:\\Empty")).rejects.toThrow("None of the videos of “Folder”");
  await expect(link("\\\\OFF\\TV")).rejects.toThrow("cannot open \\\\OFF\\TV");
  await expect(link("\\\\OFF")).rejects.toThrow("cannot open \\\\OFF");
  await expect(link("TV")).rejects.toThrow("full path");
  await expect(link("\\\\PC\\TV", { movies: "\\\\PC\\TV\\Movies" })).rejects.toThrow("contains");
  markers["D:\\Empty"] = markerFor("movies");
  await expect(link("D:\\Empty")).rejects.toThrow("and not “Folder”");
});

test("a folder is also found below the place that the person typed", async () => {
  disks["\\\\PC\\Media"] = {};
  candidates = [{ location: "\\\\PC\\Media\\Shows", marker: markerFor("tv"), resembles: [] }];
  const link = (typed: string) => findLink("tv", typed, {}, parts);
  const found = { state: "found", location: "\\\\PC\\Media\\Shows" };
  expect(await link("\\\\PC\\Media")).toEqual(found);
  expect(await link("\\\\PC")).toEqual(found);
  candidates.push({ ...candidates[0]!, location: "\\\\PC\\Media\\Copy" });
  await expect(link("\\\\PC")).rejects.toThrow("more than once");
});

test("several folders are linked from the one that holds them", async () => {
  const several = {
    ...parts,
    roots: new Map([
      ["tv", root({ name: "TV Series" })],
      ["movies", root({ name: "Movies" })],
      ["short", root({ name: "Short Films" })],
      ["old", root({ name: "Old" })],
    ]),
  };
  const ids = [...several.roots.keys()];
  disks["\\\\PC\\Videos\\TV Series"] = disks["M:"]!;
  markers["\\\\PC\\Videos\\Movies"] = markerFor("movies");
  // This one has another name here, and lies deeper.
  candidates = [
    { location: "\\\\PC\\Videos\\Kids\\Shorts", marker: markerFor("short"), resembles: [] },
  ];
  const { found, missing } = await findSeveral(ids, "\\\\PC\\Videos", {}, several);
  expect(Object.fromEntries(found)).toEqual({
    tv: "\\\\PC\\Videos\\TV Series",
    movies: "\\\\PC\\Videos\\Movies",
    short: "\\\\PC\\Videos\\Kids\\Shorts",
  });
  expect(Object.fromEntries(missing)).toEqual({ old: [] });

  // Nothing is searched when each is there under its own name.
  searched = [];
  expect((await findSeveral(["tv", "movies"], "\\\\PC\\Videos", {}, several)).found.size).toBe(2);
  expect(searched).toEqual([]);
  await expect(findSeveral(["old"], "\\\\OFF", {}, several)).rejects.toThrow("cannot open");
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
  [
    "not that long ago, but by an older version",
    true,
    [{ hours: 8, locations: { a: "D:" }, isUpdated: true }, new Map([["a", root()]]), null, NOW],
  ],
  [
    "already started by the new version",
    false,
    [
      { hours: 8, locations: { a: "D:" }, isUpdated: true },
      new Map([["a", root()]]),
      NOW - HOUR,
      NOW,
    ],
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
