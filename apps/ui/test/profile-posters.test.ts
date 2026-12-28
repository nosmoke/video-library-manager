// @vitest-environment jsdom
import {
  buildCatalog,
  fileSchema,
  packFile,
  packTitle,
  profileItemSchema,
  profileSchema,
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
const { profilePosters } = await import("../src/profile-posters.ts");

type Made = [id: string, kind: string, genres: string[], more?: object];
const made: Made[] = [
  ["Stopped", "movie", ["Drama"]],
  ["Going on", "series", ["Crime", "Drama"]],
  ["Seen", "movie", ["Comedy"], { people: { directors: [], writers: [], actors: ["Kim Vale"] } }],
  ["Seen before", "movie", ["Comedy", "Family"]],
  ["On a disc", "movie", ["Western"]],
  ["Like crime", "series", ["Crime", "Drama"]],
  ["Like comedy", "movie", ["Comedy"]],
  ["Unlike", "movie", ["Horror"], { people: { directors: [], writers: [], actors: ["Kim Vale"] } }],
  ["No poster", "movie", ["Comedy"], { tmdb: null }],
  ["A song", "music-video", ["Comedy"]],
  ["For adults", "movie", ["Comedy"], { minimumAge: 17 }],
];
const library: LibraryIndex = {
  ...EMPTY_INDEX,
  uid: "u",
  ready: true,
  titles: new Map(
    made.map(([id, kind, genres, more], i) => [
      id,
      unpackTitle(
        packTitle(
          titleSchema.parse({
            kind,
            name: id,
            genres,
            minimumAge: 0,
            source: "tmdb",
            createdAt: 1,
            updatedAt: 1,
            tmdb: { type: "movie", id: i + 1, fetchedAt: 1, posterPath: `/${i}.jpg` },
            ...more,
          }),
        ),
      ),
    ]),
  ),
  files: new Map(
    made
      .filter(([id]) => id !== "On a disc")
      .flatMap(([id, kind]) =>
        (kind === "series" ? [1, 2] : [null]).map((episode) => {
          const fileId = `${id}${episode ?? ""}`;
          const file = fileSchema.parse({
            rootId: "r",
            path: `${kind}/${fileId}.mkv`,
            titleId: id,
            type: kind === "series" ? "episode" : kind,
            ...(episode && { season: 1, episode }),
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
const whole = buildCatalog(library.titles, library.files);
const item = (more: object) => profileItemSchema.parse({ updatedAt: 1, ...more });
const marks: ProfileItems = new Map([
  [
    "title_Stopped",
    item({ stopped: { main: { fileId: "Stopped", seconds: 600, durationSeconds: 6000, at: 9 } } }),
  ],
  ["title_Going on", item({ watched: { s1e1: 8 } })],
  ["title_Seen", item({ watched: { main: 7 } })],
  ["title_Seen before", item({ watched: { main: 5 } })],
  ["title_On a disc", item({ watched: { main: 6 } })],
  // Only an extra was watched, or nothing at all.
  ["title_Unlike", item({ watched: { "f:abc": 10 } })],
]);
const profile = (more: object = {}) =>
  profileSchema.parse({ name: "Ann", color: "#5b8def", createdAt: 1, updatedAt: 1, ...more });
const names = (who = profile(), items = marks, count = 30, day = "2026-12-28") =>
  profilePosters(library, whole, who, items, count, day).map(({ name }) => name);

test("the wall mixes what is unfinished, what was watched last and what is like it", () => {
  const all = names();
  expect(all.slice(0, 2)).toEqual(["Stopped", "Seen"]);
  expect(all.filter((name) => ["Stopped", "Going on"].includes(name))).toEqual([
    "Stopped",
    "Going on",
  ]);
  expect(all.filter((name) => ["Seen", "On a disc", "Seen before"].includes(name))).toEqual([
    "Seen",
    "On a disc",
    "Seen before",
  ]);
  const others = all.filter((name) => name.startsWith("Like") || name === "For adults");
  expect(others).toHaveLength(3);
  expect(all).toHaveLength(9);
  expect(names(profile(), marks, 4)).toHaveLength(4);
  // The same all day.
  expect(names()).toEqual(all);
});

test("nothing is on the wall that has no poster, or that the profile may not or will not see", () => {
  expect(names()).not.toContain("No poster");
  expect(names()).not.toContain("A song");
  const child = profile({ limits: { maximumAge: 10 } });
  expect(names(child)).toContain("Like comedy");
  expect(names(child)).not.toContain("For adults");
  const hiding = names(profile({ hiddenCategories: ["series"] }));
  expect(hiding).toContain("Stopped");
  expect(hiding).not.toContain("Going on");
  expect(hiding).not.toContain("Like crime");
  const inFolder = profile({ limits: { filter: { folders: [{ rootId: "r", path: "series" }] } } });
  expect(names(inFolder).toSorted()).toEqual(["Going on", "Like crime"]);
});

test("what is left of the wall is filled with others that the profile may see", () => {
  const child = profile({ limits: { maximumAge: 10 } });
  const all = names(child, new Map());
  expect(all.toSorted()).toEqual(
    ["Going on", "Like comedy", "Like crime", "Seen", "Seen before", "Stopped", "Unlike"],
  ); // prettier-ignore
  expect(names(child, new Map(), 3)).toHaveLength(3);
  // All that it watched is outside its limits now.
  const inFolder = profile({ limits: { filter: { folders: [{ rootId: "r", path: "series" }] } } });
  const other: ProfileItems = new Map([["title_Seen", item({ watched: { main: 7 } })]]);
  expect(names(inFolder, other).toSorted()).toEqual(["Going on", "Like crime"]);
  // They come after what belongs to the profile.
  expect(names().at(-1)).toBe("Unlike");
  const nothing = profile({ limits: { filter: { folders: [{ rootId: "r", path: "none" }] } } });
  expect(names(nothing, new Map())).toEqual([]);
});

test("favorites and the wishlist are on the wall, and say what else is like them", () => {
  const listed: ProfileItems = new Map([
    ["title_Unlike", item({ favoriteAt: 5 })],
    ["title_Like crime", item({ wishlistAt: 6 })],
    ["title_Seen", item({ wishlistAt: null })],
  ]);
  const all = names(profile(), listed);
  expect(all.slice(0, 3)).toEqual(["Unlike", "Seen", "Like crime"]);
  expect(all).toHaveLength(8);
  expect(names(profile({ hiddenCategories: ["series"] }), listed)).not.toContain("Like crime");
});

test("one favorite leads to titles of its genres and with its people, before any others", () => {
  const favorite: ProfileItems = new Map([["title_Seen", item({ favoriteAt: 5 })]]);
  const all = names(profile(), favorite);
  expect(all[0]).toBe("Seen");
  // The very same genres, then some of them, then the same actor, and only then the rest.
  expect(all.slice(1, 3).toSorted()).toEqual(["For adults", "Like comedy"]);
  expect(all.slice(3, 5)).toEqual(["Seen before", "Unlike"]);
  expect(all).toHaveLength(8);
});
