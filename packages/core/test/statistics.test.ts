import { expect, test } from "vitest";
import {
  packFile,
  packTitle,
  statisticsOf,
  unpackFile,
  unpackTitle,
  type FileEntry,
  type HistoryEntry,
  type TitleEntry,
} from "../src/index.ts";

const title = (kind: string, name: string, more: Partial<TitleEntry> = {}): TitleEntry => ({
  ...unpackTitle(packTitle({ kind, name, genres: [], userFields: [], createdAt: 0 } as never)),
  ...more,
});
const file = (titleId: string, more: Partial<FileEntry> = {}): FileEntry => ({
  ...unpackFile(packFile({ path: "x.mkv", rootId: "r", addedAt: 0, role: "main" } as never)),
  titleId,
  durationSeconds: 6000,
  ...more,
});
const cast = (...actors: string[]) => ({ directors: [], writers: [], actors });
const episode = (number: number, more: Partial<FileEntry> = {}) =>
  file("show", { type: "episode", season: 1, episode: number, durationSeconds: 1800, ...more });

const library = {
  titles: new Map([
    ["film", title("movie", "Film", { genres: ["Drama", "Crime"], people: cast("Ann", "Ben") })],
    ["other", title("movie", "Other", { genres: ["Drama"], people: cast("Ann") })],
    ["show", title("series", "Show", { genres: ["Comedy"], people: cast("Cleo") })],
    ["concert", title("movie", "Concert", { isConcert: true })],
  ]),
  files: new Map([
    ["film", file("film")],
    ["film2", file("film")],
    ["other", file("other")],
    ["trailer", file("film", { role: "trailer", durationSeconds: 120 })],
    ["e1", episode(1)],
    ["e23", episode(2, { episodeEnd: 3 })],
    ["concert", file("concert")],
  ]),
};
const at = (month: number, day: number, year = 2026) =>
  new Date(year, month - 1, day, 20).getTime();
const viewing = (
  fileId: string,
  startedAt: number,
  watchedSeconds: number | null,
  completed = true,
  watchKey = "main",
): HistoryEntry => ({
  fileId,
  titleId: library.files.get(fileId)?.titleId ?? null,
  watchKey,
  startedAt,
  watchedSeconds,
  completed,
  deviceId: null,
});
const of = (viewings: HistoryEntry[], year: number | null = 2026, threshold = 0.85) =>
  statisticsOf(viewings, library, year, threshold);

test("jumping to the end adds only what was played, and finishes nothing", () => {
  const found = of([viewing("film", at(3, 1), 90)]);
  expect(found).toMatchObject({ seconds: 90, movies: 0, titles: [], actors: [] });
  // Two evenings count together, and so does a lower threshold.
  const evenings = [viewing("film", at(3, 1), 2500, false), viewing("film", at(3, 2), 3000)];
  expect(of(evenings)).toMatchObject({ seconds: 5500, movies: 1, days: 2 });
  expect(of([viewing("film", at(3, 1), 1800)], 2026, 0.25).movies).toBe(1);
});

test("what is marked by hand adds no time", () => {
  const byHand = viewing("other", at(1, 5), null);
  expect(of([byHand])).toMatchObject({ seconds: 0, movies: 0, byHand: 1, days: 0 });
  // It says nothing new about what was also played.
  expect(of([byHand, viewing("other", at(1, 4), 6000)])).toMatchObject({ movies: 1, byHand: 0 });
});

test("a player left open counts for no more than the video", () => {
  expect(of([viewing("film", at(3, 1), 40_000)]).seconds).toBe(6000);
});

test("each video is finished once, in whichever copy", () => {
  const found = of([
    viewing("film", at(2, 1), 6000),
    viewing("film2", at(5, 1), 6000),
    viewing("e1", at(5, 2), 1800, true, "s1e1"),
    viewing("e1", at(5, 3), 1800, true, "s1e1"),
    viewing("e23", at(5, 3), 1800, true, "s1e2"),
    viewing("trailer", at(5, 3), 120, true, "f:trailer"),
    viewing("concert", at(5, 4), 6000),
  ]);
  expect(found).toMatchObject({ movies: 1, episodes: 3, others: 1 });
  expect(found.titles.map(({ id, episodes }) => [id, episodes])).toEqual([
    ["film", 0],
    ["concert", 0],
    ["show", 3],
  ]);
});

test("a year has its months, and a video begun just before it", () => {
  const viewings = [
    viewing("film", at(12, 31, 2025), 4000, false),
    viewing("film", at(1, 1), 2000),
    viewing("other", at(3, 9), 6000),
    viewing("other", at(1, 1, 2027), 6000),
  ];
  const found = of(viewings);
  expect(found.movies).toBe(2);
  expect(found.seconds).toBe(8000);
  expect(found.periods.map(({ seconds }) => seconds).slice(0, 4)).toEqual([2000, 0, 6000, 0]);
  expect(found.periods).toHaveLength(12);
  expect(found.busiest).toEqual({ at: new Date(2026, 2, 9).getTime(), seconds: 6000 });

  const all = of([...viewings, viewing("film", at(1, 1, 2023), 60, false)], null);
  expect(all.periods.map(({ seconds }) => seconds)).toEqual([60, 0, 4000, 8000, 6000]);
});

test("genres go by time, and people by the number of titles", () => {
  const found = of([
    viewing("film", at(2, 1), 6000),
    viewing("other", at(2, 2), 3000, false),
    viewing("e1", at(2, 3), 1800, true, "s1e1"),
    viewing("e23", at(2, 4), 1800, true, "s1e2"),
  ]);
  expect(found.genres.map(({ name, seconds }) => [name, seconds])).toEqual([
    ["Drama", 9000],
    ["Crime", 6000],
    ["Comedy", 3600],
  ]);
  expect(found.actors.map(({ name, titles }) => [name, titles])).toEqual([
    ["Ann", 2],
    ["Ben", 1],
    ["Cleo", 1],
  ]);
});

test("what is no longer in the library still counts", () => {
  const gone = { ...viewing("gone", at(2, 1), 600, false), titleId: "gone" };
  const found = of([gone, viewing("film", at(2, 1), 6000)]);
  expect(found.seconds).toBe(6600);
  expect(found.kinds.map(({ name, seconds }) => [name, seconds])).toEqual([
    ["Movie", 6000],
    ["Not identified", 600],
  ]);
});
