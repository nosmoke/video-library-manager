import { expect, test } from "vitest";
import {
  buildCatalog,
  discography,
  gatherMusic,
  musicOf,
  packTitle,
  titleSchema,
  unpackFile,
  unpackTitle,
  type SortId,
} from "../src/index.ts";

const NUMBERS = { harbor: "1", film: "2" };
const numberOf = (n: string) => `${n.repeat(8)}-1111-4111-8111-111111111111`;

/** Made-up music videos: the name, performer, album, year, year of the album, and whose cover it has. */
const VIDEOS: [string, string | null, string | null, number, number | null, string | null][] = [
  ["Paper Boats", "The Lanterns", "Harbor", 1985, 1985, "album:harbor"],
  ["Glass Rain", "The Lanterns feat. Ada Reed", "Harbor", 1986, 1985, null],
  ["Slow Tide", "The Lanterns", "Anchor", 1981, 1980, null],
  ["On Stage", "the lanterns", null, 1990, null, null],
  ["Snow", "Ada Reed", "Harbor", 1999, 1999, null],
  ["Theme", "Ada Reed", "A Film", 2001, 2000, "album:film"],
  ["End Title", "Tom Vale", "A Film", 2000, 2000, "album:film"],
  ["Nobody", null, null, 1970, null, null],
];
const catalog = buildCatalog(
  new Map(
    VIDEOS.map(([name, performer, album, year, released, cover], i) => {
      const [of, key] = cover?.split(":") ?? [];
      const title = titleSchema.parse({
        kind: "music-video", name, performer, year, source: "claude", createdAt: 1, updatedAt: 1,
        song: {
          lookedAt: 1,
          album: album && { name: album, released: String(released) },
          cover: key ? { of, releaseGroup: numberOf(NUMBERS[key as keyof typeof NUMBERS]) } : null,
        },
      }); // prettier-ignore
      return [`t${i}`, unpackTitle(packTitle(title))];
    }),
  ),
  new Map(
    VIDEOS.map(([name], i) => [
      `f${i}`,
      unpackFile(JSON.stringify(["r", `${name}.mp4`, i, `t${i}`])),
    ]),
  ),
);
const music = musicOf(catalog);
const names = (all: Iterable<{ name: string }>) => [...all].map(({ name }) => name);

test("videos of one album are together, and albums of the same name are not mixed up", () => {
  const albums = [...music.albums.values()].map(({ name, year, performer, videos }) => [
    name,
    year,
    performer,
    names(videos),
  ]);
  expect(albums).toEqual(
    expect.arrayContaining([
      // The second has no cover, and belongs there by its name.
      ["Harbor", 1985, "The Lanterns", ["Paper Boats", "Glass Rain"]],
      ["Harbor", 1999, "Ada Reed", ["Snow"]],
      ["Anchor", 1980, "The Lanterns", ["Slow Tide"]],
      ["A Film", 2000, null, ["End Title", "Theme"]],
    ]),
  );
  expect(albums).toHaveLength(4);
  expect(musicOf(catalog)).toBe(music);
});

test("a performer has all their videos, by album and year, guests or not", () => {
  expect(names(music.performers.values())).toEqual(["Ada Reed", "The Lanterns", "Tom Vale"]);
  const { albums, others } = discography(music, music.performerOf.get("title_t0")!);
  expect(albums.map(({ album, videos }) => [album.name, names(videos)])).toEqual([
    ["Anchor", ["Slow Tide"]],
    ["Harbor", ["Paper Boats", "Glass Rain"]],
  ]);
  expect(names(others)).toEqual(["On Stage"]);
  // A cover comes before an older video without one.
  expect(music.performerOf.get("title_t5")!.pictured.name).toBe("Theme");
  expect(music.performerOf.get("title_t2")!.pictured.name).toBe("Paper Boats");
  // An album that several performers share shows only their own videos here.
  const film = discography(music, music.performerOf.get("title_t6")!).albums[0]!;
  expect(names(film.videos)).toEqual(["End Title"]);
});

test("each view is sorted, and shows the videos that have no album or performer after the rest", () => {
  const gather = (view: "albums" | "performers", sort: SortId, descending = false) => {
    const { groups, others } = gatherMusic(music, catalog.items, view, sort, descending);
    return [names(groups), names(others)];
  };
  expect(gather("performers", "name")).toEqual([["Ada Reed", "The Lanterns", "Tom Vale"], ["Nobody"]]); // prettier-ignore
  expect(gather("performers", "performer", true)[0]).toEqual(["Tom Vale", "The Lanterns", "Ada Reed"]); // prettier-ignore
  expect(gather("performers", "added", true)[0]).toEqual(["Tom Vale", "Ada Reed", "The Lanterns"]);
  expect(gather("albums", "year")).toEqual([["Anchor", "Harbor", "Harbor", "A Film"], ["Nobody", "On Stage"]]); // prettier-ignore
  // Several performers count as none, and come last.
  expect(gather("albums", "performer")[0]).toEqual(["Harbor", "Anchor", "Harbor", "A Film"]);

  const some = catalog.items.filter(({ name }) => name === "Glass Rain");
  const [harbor] = gatherMusic(music, some, "albums", "name", false).groups;
  expect(names(harbor!.videos)).toEqual(["Glass Rain"]);
  expect(music.albums.has(harbor!.id)).toBe(true);
});
