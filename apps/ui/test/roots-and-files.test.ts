// @vitest-environment jsdom
import { unpackFile, type LibraryRoot } from "@vlm/core";
import { expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
vi.stubGlobal("__EMULATORS__", false);
const { folderName, identifyFolder } = await import("../src/roots.ts");
const { markerFor } = await import("../src/scanner.ts");
const { filterFiles } = await import("../src/files-page.tsx");
const { formatBytes, formatDuration, formatMoment, formatUntil } = await import("../src/text.ts");

const root = (name: string): LibraryRoot => ({
  name,
  createdAt: 1,
  updatedAt: 1,
  lastScanAt: null,
  removing: false,
});
const roots = new Map([
  ["movies", root("Movies")],
  ["tv", root("TV")],
]);
const here = { movies: "D:\\Media\\Movies" };
const identify = (location: string, marker: string | null = null) =>
  identifyFolder(location, here, roots, {
    readMarker: async (folder) => (folder === here.movies ? markerFor("movies") : marker),
  });

test("a new folder gets an ID, and a marked one is recognised", async () => {
  expect(await identify("E:\\Clips")).toMatchObject({ isNew: true });
  expect(await identify("\\\\PC\\TV", markerFor("tv"))).toEqual({ rootId: "tv", isNew: false });
  // The database was emptied, or it belongs to another account's library.
  expect(await identify("E:\\Old", markerFor("old"))).toEqual({ rootId: "old", isNew: true });
});

test.each([
  ["d:\\media\\movies\\", "already"],
  ["D:\\Media\\Movies\\Kids", "inside “Movies”"],
  ["D:\\", "contains “Movies”"],
])("refuses %s, which overlaps a library folder", async (location, reason) => {
  await expect(identify(location)).rejects.toThrow(reason);
});

test("a similar name is not an overlap, and a copied folder is refused", async () => {
  expect(await identify("D:\\Media\\Movies 2")).toMatchObject({ isNew: true });
  await expect(identify("E:\\Copy", markerFor("movies"))).rejects.toThrow("D:\\Media\\Movies");
});

test("a folder is recognised by its videos, and at a new drive letter", async () => {
  const unmarked = { readMarker: async () => null };
  expect(await identifyFolder("M:\\", here, roots, unmarked, async () => "tv")).toEqual({
    rootId: "tv",
    isNew: false,
  });
  const readMarker = async (folder: string) => {
    if (folder === here.movies) throw new Error("offline");
    return markerFor("movies");
  };
  expect(await identifyFolder("F:\\Movies", here, roots, { readMarker })).toEqual({
    rootId: "movies",
    isNew: false,
  });
});

test("folders are named after their last part", () => {
  expect(["D:\\Media\\סרטים", "\\\\PC\\TV\\", "D:\\"].map(folderName)).toEqual([
    "סרטים",
    "TV",
    "D:",
  ]);
});

test("files are found by words in any order, folder and status", () => {
  const file = (rootId: string, path: string, flags: number | null = null) =>
    unpackFile(JSON.stringify([rootId, path, 1, ...Array<null>(8).fill(null), flags]));
  const files = [
    ["a", file("movies", "Up (2009)/Up.mkv")],
    ["b", file("movies", "סרטים/הסרט שלי.mkv", 1)],
    ["c", file("tv", "Up All Night/S01E01.mkv")],
  ] as const satisfies [string, ReturnType<typeof file>][];
  const find = (filter: Partial<Parameters<typeof filterFiles>[1]>) =>
    filterFiles([...files], { text: "", rootId: "", missing: false, ...filter }).map(([id]) => id);
  expect(find({})).toEqual(["a", "b", "c"]);
  expect(find({ text: " 2009 UP" })).toEqual(["a"]);
  expect(find({ text: "שלי" })).toEqual(["b"]);
  expect(find({ text: "up", rootId: "tv" })).toEqual(["c"]);
  expect(find({ missing: true })).toEqual(["b"]);
});

test("numbers and times are readable", () => {
  expect([0, 900, 10 * 2 ** 30].map((bytes) => formatBytes(bytes))).toEqual([
    "0 B",
    "900 B",
    "10 GB",
  ]);
  expect(formatBytes(10e9, 1000)).toBe("10 GB");
  expect([3725, 61, 5].map(formatDuration)).toEqual(["1:02:05", "1:01", "0:05"]);
  const now = new Date(2026, 11, 23, 12);
  expect(formatMoment(new Date(2026, 11, 23, 9, 5), now)).toBe("today at 09:05");
  expect(formatMoment(new Date(2026, 11, 24, 10), now)).toBe("24 Dec, 10:00");
  expect(formatUntil(new Date(2026, 11, 24, 10), now)).toBe("in 22 hours");
  expect(formatUntil(new Date(2026, 11, 23, 12, 1), now)).toBe("in 1 minute");
});
