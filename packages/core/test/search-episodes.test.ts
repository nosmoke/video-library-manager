import { expect, test } from "vitest";
import {
  buildCatalog,
  episodeName,
  packEpisodeNames,
  packFile,
  packTitle,
  fileSchema,
  readEpisodeNames,
  searchCatalog,
  searchEpisodes,
  titleSchema,
  unpackFile,
  unpackTitle,
  type Physical,
} from "../src/index.ts";

const named = (season: number, episode: number, name: string | null) => ({ season, episode, name });

test("the names of episodes survive packing, and those that say nothing are left out", () => {
  const packed = packEpisodeNames([
    named(1, 2, "The  Mill"),
    named(1, 1, "Pilot"),
    named(1, 2, "The Mill"),
    named(1, 3, "Episode 3"),
    named(1, 4, "Ferry\nBoat"),
    named(2, 1, null),
    named(0, 1, "Behind the Mill"),
  ]);
  expect(packed).toEqual(["0x1 Behind the Mill", "1x1 Pilot\nThe Mill", "1x4 Ferry Boat"]);
  expect([...readEpisodeNames(packed).values()]).toEqual([
    named(0, 1, "Behind the Mill"),
    named(1, 1, "Pilot"),
    named(1, 2, "The Mill"),
    named(1, 4, "Ferry Boat"),
  ]);
  expect(readEpisodeNames(["damaged"]).size).toBe(0);
});

test("a series with thousands of episodes stays small", () => {
  const many = Array.from({ length: 9000 }, (_, i) => named(1, i + 1, `The Long Story ${i}`));
  expect(JSON.stringify(packEpisodeNames(many)).length).toBeLessThan(50_000);
});

test("an episode without a name in its list gets the one in its file", () => {
  const path = "Harbor/Season 10/Harbor - 10x01 - My Return (1080p).mkv";
  const name = (listed: string | null, file: string | undefined = path) =>
    episodeName(listed, 1, file, ["Harbor"]);
  expect(name(null)).toBe("My Return");
  expect(name("Episode 1")).toBe("My Return");
  expect(name("The Mill")).toBe("The Mill");
  expect(name(null, "Harbor/Harbor.S10E01.1080p.WEB-DL.mkv")).toBe("Episode 1");
  expect(name(null, "Harbor/e1.avi")).toBe("Episode 1");
  expect(name(null, "Harbor/Harbor - Ep. 01.avi")).toBe("Episode 1");
  expect(name(null, "Harbor/Harbor - The Mill.avi")).toBe("The Mill");
  expect(episodeName(null, 1, undefined, ["Harbor"])).toBe("Episode 1");
  // The number of the season in front is that of the folder.
  const dotted = (folder: string) =>
    episodeName(null, 13, `Harbor/${folder}/Harbor - 8.13 - The Mill (1080p).mp4`, ["Harbor"]);
  expect(dotted("Season 8")).toBe("The Mill");
  expect(dotted("Season 9")).toBe("8.13 - The Mill");
  const short = (folder: string, number: string, episode = 1) =>
    episodeName(null, episode, `Harbor/${folder}/Harbor Days - ${number} - The Kite.mp4`, [
      "The Harbor",
    ]);
  expect(short("Season 0 - Shorts", "0x1")).toBe("The Kite");
  expect(short("Season 1.5 - Shorts", "1.5x01")).toBe("The Kite");
  // Only the number that the video has.
  expect(short("Season 0 - Shorts", "0x1", 2)).toContain("0x1");
  expect(name(null, "Harbor/Harbor - 1x01 - The Mill - 1x02 - The Barn.avi")).toBe(
    "The Mill - The Barn",
  );
});

const series = (name: string, episodes: ReturnType<typeof named>[] | null, more = {}) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({
        kind: "series", name, source: "tmdb", createdAt: 1, updatedAt: 1,
        episodeNames: episodes && packEpisodeNames(episodes), ...more,
      }),
    ),
  ); // prettier-ignore
const file = (titleId: string, path: string, more = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r", path, titleId, type: "episode", size: 1, modifiedAt: 1, fingerprint: path,
        addedAt: 1, updatedAt: 1, ...more,
      }),
    ),
  ); // prettier-ignore

const disc: Physical = { formats: ["DVD"], seasons: [2], minutes: null };
const catalog = buildCatalog(
  new Map([
    [
      "harbor",
      series("Harbor", [
        named(1, 1, "The Mill"),
        named(1, 2, "Return to the Mill"),
        named(1, 3, "Not Here Mill"),
        named(2, 1, "Mill on a Disc"),
        named(0, 1, "Mill Special"),
      ]),
    ],
    ["lantern", series("Lantern", [named(1, 1, "Sun Flower"), named(1, 2, "The Mill")])],
    ["old", series("Old Show", null)],
    ["web", series("Reviews", null, { isWeb: true })],
  ]),
  new Map([
    ["h1", file("harbor", "Harbor/S01E01.mkv", { season: 1, episode: 1 })],
    ["h1b", file("harbor", "Harbor/S01E01.2160p.mkv", { season: 1, episode: 1 })],
    ["h2", file("harbor", "Harbor/S01E02.mkv", { season: 1, episode: 2 })],
    ["h0", file("harbor", "Harbor/S00E01.mkv", { season: 0, episode: 1 })],
    ["l", file("lantern", "Lantern/S01E01-E02.mkv", { season: 1, episode: 1, episodeEnd: 2 })],
    ["o1", file("old", "Old/Old.Show.S01E01.1080p.WEB-DL.mkv", { season: 1, episode: 1 })],
    ["o4", file("old", "Old/Old.Show.S01E04.Snow.Day.1080p.WEB-DL.mkv", { season: 1, episode: 4 })],
    ["w", file("web", "Web/Reviews - The Kite.mp4")],
    ["x", file("harbor", "Harbor/Mill trailer.mkv", { role: "trailer" })],
  ]),
  new Set(),
  new Map(),
  new Map([["harbor", disc]]),
);
const find = (query: string) =>
  searchEpisodes(catalog, query).map(
    ({ item, season, episode, name }) => `${item.name} ${season}x${episode} ${name}`,
  );

test("episodes are found by their name or a part of it, the best match first", () => {
  expect(find("the mill")).toEqual([
    "Harbor 1x1 The Mill",
    "Lantern 1x2 The Mill",
    "Harbor 1x2 Return to the Mill",
  ]);
  expect(find("retu")).toEqual(["Harbor 1x2 Return to the Mill"]);
  expect(find("sunflower")).toEqual(["Lantern 1x1 Sun Flower"]);
  expect(find("nothing like it")).toEqual([]);
  expect(find("m")).toEqual([]);
});

test("only episodes that are here are found, as a file or on a disc, and specials come last", () => {
  expect(find("harbor mill").toSorted()).toEqual([
    "Harbor 0x1 Mill Special",
    "Harbor 1x1 The Mill",
    "Harbor 1x2 Return to the Mill",
    "Harbor 2x1 Mill on a Disc",
  ]);
  expect(find("harbor mill").at(-1)).toBe("Harbor 0x1 Mill Special");
});

test("the name of a series alone does not find its episodes", () => {
  expect(find("harbor")).toEqual([]);
  expect(find("old show")).toEqual([]);
});

test("without a list, the file name tells the name of an episode", () => {
  expect(find("snow")).toEqual(["Old Show 1x4 Snow Day"]);
  expect(find("old show s01e01")).toEqual(["Old Show 1x1 Episode 1"]);
  expect(find("kite")).toEqual(["Reviews nullxnull The Kite"]);
  expect(searchEpisodes(catalog, "kite")[0]!.fileId).toBe("w");
});

test("a series is found by its episodes, also when its files do not name them", () => {
  const names = (query: string) => searchCatalog(catalog, query).map(({ name }) => name);
  expect(names("return to the mill")).toEqual(["Harbor"]);
  expect(names("sunflower")).toEqual(["Lantern"]);
  expect(names("not here")).toEqual([]);
});
