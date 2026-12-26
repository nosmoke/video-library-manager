import { expect, test } from "vitest";
import { LENGTHS, MOODS, draw, fitting, isPickable, type Item } from "../src/index.ts";

const item = (key: string, change: Partial<Item> = {}) =>
  ({
    key,
    kind: "movie",
    owned: true,
    isWeb: false,
    isConcert: false,
    isMusical: false,
    genres: [],
    durationSeconds: 100 * 60,
    ...change,
  }) as Item;
const keys = (items: Item[]) => items.map(({ key }) => key);

test("picks from movies, series, stand-up and staged musicals that are in the library", () => {
  const all = [
    item("movie"),
    item("series", { kind: "series" }),
    item("web", { kind: "series", isWeb: true }),
    item("stand-up", { kind: "stand-up" }),
    item("concert", { isConcert: true }),
    item("musical", { isMusical: true }),
    item("song", { kind: "music-video" }),
    item("home", { kind: "home-video" }),
    item("loose", { kind: null }),
    item("wished", { owned: false }),
  ];
  expect(keys(all.filter(isPickable))).toEqual(["movie", "series", "web", "stand-up", "musical"]);
});

test("a mood knows the genres of both sources", () => {
  const moodsOf = (...genres: string[]) =>
    MOODS.filter(({ has }) => has(item("a", { genres }))).map(({ id }) => id);
  expect(moodsOf("Comedy")).toEqual(["funny"]);
  expect(moodsOf("Action & Adventure")).toEqual(["exciting"]);
  expect(moodsOf("War & Politics")).toEqual(["exciting"]);
  for (const name of ["Science Fiction", "Sci-Fi & Fantasy", "Sci-Fi", "Supernatural"])
    expect(moodsOf(name)).toEqual(["otherworldly"]);
  expect(moodsOf("Anime", "Romance")).toEqual(["romantic", "animated"]);
  expect(moodsOf("Family")).toEqual([]);
});

test("each length is in one group, and an unknown one in none", () => {
  const lengthsOf = (minutes: number | null, change: Partial<Item> = {}) =>
    LENGTHS.filter(({ has }) =>
      has(item("a", { durationSeconds: minutes === null ? null : minutes * 60, ...change })),
    ).map(({ id }) => id);
  expect(lengthsOf(89.9)).toEqual(["short"]);
  expect(lengthsOf(90)).toEqual(["medium"]);
  expect(lengthsOf(120)).toEqual(["long"]);
  expect(lengthsOf(null)).toEqual([]);
  expect(lengthsOf(null, { kind: "series" })).toEqual(["episode"]);
});

test("the mood and the length must both fit, and an unknown choice changes nothing", () => {
  const all = [
    item("a", { genres: ["Comedy"], durationSeconds: 80 * 60 }),
    item("b", { genres: ["Comedy"] }),
    item("c", { durationSeconds: 80 * 60 }),
  ];
  expect(keys(fitting(all, { mood: "funny", length: "short" }))).toEqual(["a"]);
  expect(keys(fitting(all, { mood: "funny", length: null }))).toEqual(["a", "b"]);
  expect(keys(fitting(all, { mood: "other", length: null }))).toEqual(["a", "b", "c"]);
});

test("draws each title once, and those drawn lately only when no others are left", () => {
  const all = ["a", "b", "c", "d", "e"].map((key) => item(key));
  for (let i = 0; i < 50; i++) {
    const drawn = keys(draw(all, 3, ["c", "a", "b"]));
    expect(drawn.slice(0, 2).toSorted()).toEqual(["d", "e"]);
    expect(drawn[2]).toBe("c"); // the longest ago
  }
  expect(draw(all, 9)).toHaveLength(5);
  expect(draw([], 3)).toEqual([]);
  // Every title has a chance.
  expect(new Set(Array.from({ length: 300 }, () => draw(all, 1)[0]!.key)).size).toBe(5);
});
