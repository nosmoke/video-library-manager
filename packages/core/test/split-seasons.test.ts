import { expect, test } from "vitest";
import {
  afterLast,
  episodesFit,
  isSplitSeason,
  notInList,
  savedSeason,
  seasonNumber,
  seasonOfFolder,
} from "../src/index.ts";

test("season 1.5 is saved as a whole number, and shown as 1.5", () => {
  expect(savedSeason("1.5")).toBe(10015);
  expect(seasonNumber(10015)).toBe(1.5);
  expect(savedSeason(" 2 ")).toBe(2);
  expect(savedSeason("2.0")).toBe(2);
  expect([2, 2013, 0].map(seasonNumber)).toEqual([2, 2013, 0]);
  expect(["", "x", "1.55", "2013.5"].map(savedSeason)).toEqual([null, null, null, null]);
  expect([0, 1, 2013, 10015].map(isSplitSeason)).toEqual([false, false, false, true]);
});

test("the name of a folder gives the season, and what is in it", () => {
  expect(seasonOfFolder("Season 1.5 - Shorts")).toEqual({ season: 10015, label: "Shorts" });
  expect(seasonOfFolder("Season 0 - Shorts")).toEqual({ season: 0, label: "Shorts" });
  expect(seasonOfFolder("Season 02")).toEqual({ season: 2, label: null });
  expect(seasonOfFolder("Shorts")).toBeNull();
});

test("no list is expected to have season 1.5", () => {
  const short = { role: "main" as const, season: 10015, episode: 1, episodeEnd: null };
  expect(notInList([short], [{ season: 1, episode: 1 }])).toEqual([]);
  expect(afterLast([short], [{ season: 3 }])).toEqual([]);
  expect(episodesFit([short], { episodeCounts: new Map([[1, 10]]) })).toBe("unknown");
});
