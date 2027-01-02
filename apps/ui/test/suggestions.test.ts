// @vitest-environment jsdom
import {
  buildCatalog,
  fileSchema,
  packFile,
  packTitle,
  profileItemSchema,
  titleSchema,
  unpackFile,
  unpackTitle,
  type ProfileItems,
} from "@vlm/core";
import { expect, test, vi } from "vitest";
import type { LibraryIndex } from "../src/library-index.ts";

vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
const { EMPTY_INDEX } = await import("../src/library-index.ts");
const { recommended, watchAgain } = await import("../src/suggestions.ts");
const { continueWatching } = await import("../src/watching.ts");

const made: [id: string, kind: string, genres: string[]][] = [
  ["Old film", "movie", ["Drama"]],
  ["New film", "movie", ["Comedy"]],
  ["Half seen", "movie", ["Drama"]],
  ["Show", "series", ["Crime"]],
  ["Clips", "series", ["Comedy"]],
  ["Song", "music-video", ["Drama"]],
  ["Drama", "movie", ["Drama"]],
  ["Crime show", "series", ["Crime"]],
  ["On a disc", "movie", ["Drama"]],
];
/** Clips has no episode numbers. */
const library: LibraryIndex = {
  ...EMPTY_INDEX,
  uid: "u",
  ready: true,
  titles: new Map(
    made.map(([id, kind, genres]) => {
      const title = { kind, name: id, genres, source: "user", createdAt: 1, updatedAt: 1 };
      return [id, unpackTitle(packTitle(titleSchema.parse(title)))];
    }),
  ),
  files: new Map(
    made
      .filter(([id]) => id !== "On a disc")
      .flatMap(([id, kind]) =>
        (kind === "series" ? [1, 2, 3] : [0]).map((n) => {
          const fileId = `${id}${n || ""}`;
          const file = fileSchema.parse({
            rootId: "r",
            path: `${fileId}.mkv`,
            titleId: id,
            type: kind === "series" ? "episode" : kind,
            ...(n && id !== "Clips" && { season: 1, episode: n }),
            size: 1,
            modifiedAt: 1,
            fingerprint: fileId,
            addedAt: 1,
            updatedAt: 1,
          });
          return [fileId, unpackFile(packFile(file))] as const;
        }),
      ),
  ),
};
const discs = new Map([["On a disc", { formats: ["DVD"], seasons: [], minutes: null }]]);
const whole = buildCatalog(library.titles, library.files, new Set(), new Map(), discs);
const marks = (all: Record<string, object>): ProfileItems =>
  new Map(
    Object.entries(all).map(([id, mark]) => [
      `title_${id}`,
      profileItemSchema.parse({ updatedAt: 1, ...mark }),
    ]),
  );
const DAY = Date.UTC(2026, 2, 3, 12);
const again = (items: ProfileItems, withDiscs = true) =>
  watchAgain(library, items, whole, whole, withDiscs).map(({ item, note }) => [item.name, note]);
const likely = (items: ProfileItems, withDiscs = true) =>
  recommended(library, items, whole, withDiscs, "2027-01-02").map(({ item, note }) => [item.name, note]); // prettier-ignore

test("Watch again has what was watched to the end, what the person liked first", () => {
  const stop = { fileId: "Half seen", seconds: 600, durationSeconds: 6000, at: DAY + 9 };
  const items = marks({
    "Old film": { watched: { main: DAY }, rating: 10 },
    "New film": { watched: { main: DAY + 5 } },
    "Half seen": { watched: { main: DAY }, stopped: { main: stop } },
    Song: { watched: { main: DAY + 7 } },
    Clips: { watched: { "f:Clips1": DAY, "f:Clips2": DAY, "f:Clips3": DAY + 1 } },
  });
  expect(again(items)).toEqual([
    ["Old film", "Watched on 3 Mar 2026"],
    ["New film", "Watched on 3 Mar 2026"],
    ["Clips", "All watched"],
  ]);
  const disliked = marks({ "New film": { watched: { main: DAY }, rating: 1 } });
  expect(again(disliked)).toEqual([]);
});

test("a series is in Watch again only when nothing is left to continue", () => {
  const show = (...episodes: number[]) =>
    marks({ Show: { watched: Object.fromEntries(episodes.map((n) => [`s1e${n}`, DAY + n])) } });
  for (const [episodes, note] of [
    [[1], null],
    [[1, 2], null],
    [[1, 2, 3], "All watched"],
    [[1, 3], "Watched to the last episode"],
  ] as const) {
    const items = show(...episodes);
    const going = continueWatching(library, items, whole).map(({ target }) => target.id);
    expect(going).toEqual(note === null ? ["Show"] : []);
    expect(again(items)).toEqual(note === null ? [] : [["Show", note]]);
  }
});

test("an episode that came late takes a series out of Watch again, until it is passed on", () => {
  const files = new Map(library.files);
  files.set("Show2", { ...files.get("Show2")!, addedAt: DAY + 10 });
  const later = { ...library, files };
  const watched = { s1e1: DAY, s1e3: DAY + 3 };
  for (const [more, isOffered] of [
    [{}, true],
    [{ passedEpisodes: { s1e2: DAY + 11 } }, false],
    [{ notFollowingAt: DAY + 11 }, false],
  ] as const) {
    const items = marks({ Show: { watched, ...more } });
    const names = watchAgain(later, items, whole, whole).map(({ item }) => item.name);
    expect(continueWatching(later, items, whole)).toHaveLength(isOffered ? 1 : 0);
    expect(names).toEqual(isOffered ? [] : ["Show"]);
  }
});

test("recommendations are like what was liked or watched, and never what the person knows", () => {
  const items = marks({
    "Old film": { watched: { main: DAY }, rating: 10 },
    "Half seen": { watched: { main: DAY } },
    Show: { watched: { s1e1: DAY } },
  });
  expect(likely(items).toSorted()).toEqual([
    ["Crime show", "Because you watched Show"],
    ["Drama", "Because you like Old film"],
    ["On a disc", "Because you like Old film"],
  ]);
  expect(
    likely(items, false)
      .map(([name]) => name)
      .toSorted(),
  ).toEqual(["Crime show", "Drama"]);
  // Nothing is known about this person yet.
  expect(likely(new Map())).toEqual([]);
  // A song says nothing about movies.
  expect(likely(marks({ Song: { watched: { main: DAY } } }))).toEqual([]);
});

test("a thumb takes a title out of the recommendations", () => {
  const seen = { "Old film": { watched: { main: DAY } } };
  expect(likely(marks(seen)).map(([name]) => name)).toContain("Drama");
  for (const rating of [1, 10])
    expect(likely(marks({ ...seen, Drama: { rating } })).map(([name]) => name)).not.toContain("Drama"); // prettier-ignore
});
