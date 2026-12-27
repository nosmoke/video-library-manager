import { expect, test } from "vitest";
import {
  CATEGORIES,
  buildCatalog,
  isDiscOnly,
  packFile,
  packTitle,
  readCategories,
  sectionOf,
  unpackFile,
  unpackTitle,
  withoutCategories,
  type Item,
} from "../src/index.ts";
import { sampleLibrary } from "../src/sample.ts";

const sample = sampleLibrary(3000);
const catalog = buildCatalog(
  new Map([...sample.titles].map(([id, one]) => [id, unpackTitle(packTitle(one))])),
  new Map([...sample.files].map(([id, one]) => [id, unpackFile(packFile(one))])),
);
const without = (...ids: string[]) => withoutCategories(catalog, readCategories(ids));

test("the titles of a hidden category are left out, and only those", () => {
  expect(without()).toBe(catalog);
  const { items, byKey, filmSeries } = without("movies");
  expect(items).toEqual(catalog.items.filter((item) => sectionOf(item) !== "movies"));
  expect(items.length).toBeGreaterThan(0);
  expect(items.length).toBeLessThan(catalog.items.length);
  expect([...byKey.values()]).toEqual(items);
  expect(filmSeries.size).toBe(0);
  expect(without("series").filmSeries).toBe(catalog.filmSeries);
});

test("a movie with a trailer stays when Trailers is hidden, and Missing has no titles", () => {
  expect(catalog.items.some(({ trailers }) => trailers > 0)).toBe(true);
  expect(without("trailers", "missing").items).toEqual(catalog.items);
});

test("what is only on disc needs both its section and Discs", () => {
  const [movie] = catalog.items.filter((item) => sectionOf(item) === "movies");
  const physical = {} as NonNullable<Item["physical"]>;
  const onDisc = { ...movie!, key: "a", hasVideo: false, physical };
  const both = { ...movie!, key: "b", hasVideo: true, physical };
  expect([onDisc, both].map(isDiscOnly)).toEqual([true, false]);
  const names = (...ids: string[]) =>
    withoutCategories({ ...catalog, items: [onDisc, both] }, readCategories(ids)).items.map(
      ({ key }) => key,
    );
  expect(names("discs")).toEqual(["b"]);
  expect(names("movies")).toEqual([]);
  expect(names("series")).toEqual(["a", "b"]);
});

test("a category from a newer version is ignored", () => {
  expect([...readCategories(["movies", "podcasts", ""])]).toEqual(["movies"]);
  expect(CATEGORIES).toHaveLength(12);
});
