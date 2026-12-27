import { expect, test } from "vitest";
import {
  buildCatalog,
  fileSchema,
  packFile,
  packTitle,
  sectionOf,
  titleSchema,
  unpackFile,
  unpackTitle,
} from "@vlm/core";
import { bestPart, interest } from "../src/focus.ts";
import { homeRows, sectionRows } from "../src/front-rows.ts";
import { jumpsFor } from "../src/jumps.ts";

const made: [name: string, kind: string, year: number, genres: string[]][] = [
  ["The Alder", "movie", 1994, ["Drama"]],
  ["Birch", "movie", 2001, ["Drama", "Comedy"]],
  ["7 Cedars", "movie", 2004, ["Drama"]],
  ["Harbor", "series", 2010, ["Drama"]],
];
const { items } = buildCatalog(
  new Map(
    made.map(([name, kind, year, genres]) => {
      const title = { kind, name, year, genres, source: "user", createdAt: 1, updatedAt: 1 };
      return [name, unpackTitle(packTitle(titleSchema.parse(title)))];
    }),
  ),
  new Map(
    made.map(([name, kind], i) => {
      const file = {
        rootId: "root",
        path: `${name}.mkv`,
        titleId: name,
        type: kind === "series" ? "episode" : "movie",
        size: 1,
        modifiedAt: 1000 + i * 1000,
        fingerprint: name,
        addedAt: 1000 + i * 1000,
        updatedAt: 1,
      };
      return [name, unpackFile(packFile(fileSchema.parse(file)))];
    }),
  ),
);
const movies = items.filter(({ kind }) => kind === "movie");
const outline = (rows: ReturnType<typeof homeRows>) =>
  rows.map(({ name, items: those }) => [name, those.map((item) => item.name)]);

test("Home has a row for each section that has something, the newest first", () => {
  expect(outline(homeRows({ items }, []))).toEqual([
    ["New", ["Harbor", "7 Cedars", "Birch", "The Alder"]],
    ["Movies", ["7 Cedars", "Birch", "The Alder"]],
    ["TV series", ["Harbor"]],
  ]);
  // One section needs no row that repeats it.
  expect(outline(homeRows({ items: movies }, [])).map(([name]) => name)).toEqual(["Movies"]);
  expect(homeRows({ items: [] }, [])).toEqual([]);
  expect(items.map(sectionOf)).toContain("series");
});

test("a section has rows by genre, and only its own titles in the rows of the profile", () => {
  const favorites = { id: "favorites", name: "Favorites", items: [items.at(-1)!, ...items] };
  const rows = sectionRows("movies", movies, [favorites, { id: "x", name: "X", items: [] }]);
  expect(rows.map(({ name }) => name)).toEqual(["Favorites", "New", "Drama", "A to Z"]);
  expect(rows[0]!.items.every(({ kind }) => kind === "movie")).toBe(true);
  expect(rows[2]!.items.map(({ year }) => year)).toEqual([2004, 2001, 1994]);
  expect(rows[3]!.items).toEqual(movies);
});

test("the wall jumps by letter without articles, by decade and by color", () => {
  expect(movies.map(({ name }) => name)).toEqual(["7 Cedars", "The Alder", "Birch"]);
  const labels = (...rest: [Parameters<typeof jumpsFor>[1], ReadonlyMap<string, number>?]) =>
    jumpsFor(movies, rest[0], false, rest[1]).map(({ label, index }) => [label, index]);
  expect(labels("name")).toEqual([
    ["#", 0],
    ["A", 1],
    ["B", 2],
  ]);
  expect(labels("year")).toEqual([
    ["2000s", 0],
    ["1990s", 1],
  ]);
  const colors = new Map([
    [movies[0]!.key, 30],
    [movies[1]!.key, 250],
  ]);
  expect(labels("color", colors)).toEqual([
    ["Red", 0],
    ["Blue", 1],
    ["?", 2],
  ]);
  expect(jumpsFor(movies.slice(0, 1), "name", false)).toEqual([]);
  expect(jumpsFor(movies, null, false)).toEqual([]);
});

test("a tall window shows the part of the artwork with the most in it", () => {
  const [columns, lines] = [8, 4];
  const pixels = new Uint8ClampedArray(columns * lines * 4).fill(20);
  // A face in the last two columns.
  for (let y = 0; y < lines; y++)
    for (const x of [6, 7]) pixels.set([200, 150, 120, 255], (y * columns + x) * 4);
  const found = interest(pixels, columns, lines);
  expect(found[7]).toBeGreaterThan(found[2]!);
  expect(bestPart(found, 0.25)).toBe(1);
  // Nothing stands out, or all of it is shown.
  expect(bestPart([1, 1, 1, 1, 1, 1], 1 / 3)).toBe(0.5);
  expect(bestPart(found, 1)).toBe(0.5);
});
