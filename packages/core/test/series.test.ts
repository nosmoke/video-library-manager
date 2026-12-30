import { expect, test } from "vitest";
import { seriesView, unpackFile, type CatalogFile, type EpisodeInfo } from "../src/index.ts";

const file = (id: string, change: Partial<CatalogFile>): CatalogFile => ({
  ...unpackFile(JSON.stringify(["root", `${id}.mkv`, 1, "show"])),
  id,
  ...change,
});
const info = (season: number, episode: number): EpisodeInfo => ({
  season,
  episode,
  name: `Episode ${season}x${episode}`,
  airDate: null,
  overview: null,
  runtimeMinutes: null,
});

const view = seriesView(
  [
    file("special", { season: 0, episode: 1 }),
    file("double", { season: 1, episode: 1, episodeEnd: 2 }),
    file("copy", { season: 1, episode: 1, height: 2160 }),
    file("later", { season: 2, episode: 3 }),
    file("lost", { season: 2 }),
    file("teaser", { role: "trailer" }),
    file("season-extra", { role: "featurette", season: 1 }),
    file("episode-extra", { role: "deleted-scene", season: 1, episode: 2 }),
  ],
  [info(1, 1), info(1, 2), info(1, 3)],
);
const ids = (files: CatalogFile[]) => files.map(({ id }) => id);

test("seasons are in order, with specials last", () => {
  expect(view.seasons.map(({ season }) => season)).toEqual([1, 2, 0]);
});

test("a file with two episodes counts for both, and copies share one", () => {
  const episodes = view.seasons[0]!.episodes;
  expect(episodes.map(({ files }) => ids(files))).toEqual([["double", "copy"], ["double"], []]);
  expect(episodes[2]!.info?.name).toBe("Episode 1x3");
});

test("each extra is shown with what it belongs to", () => {
  expect(ids(view.extras)).toEqual(["teaser"]);
  expect(ids(view.seasons[0]!.extras)).toEqual(["season-extra"]);
  expect(ids(view.seasons[0]!.episodes[1]!.extras)).toEqual(["episode-extra"]);
  expect(ids(view.unplaced)).toEqual(["lost"]);
});

test("a wrong episode range cannot fill the page", () => {
  const { seasons } = seriesView([file("odd", { season: 1, episode: 1, episodeEnd: 99_999 })]);
  expect(seasons[0]!.episodes).toHaveLength(100);
});

test("sets with a name of their own are in viewing order, and other specials are last", () => {
  const seasons = (...paths: [string, number][]) =>
    seriesView(paths.map(([path, season]) => file(path, { path, season, episode: 1 }))).seasons.map(
      ({ season, label }) => [season, label],
    );
  const regular: [string, number][] = [
    ["Harbor/Season 2/Harbor - 2x01.mkv", 2],
    ["Harbor/Season 1.5 - Shorts/Harbor - 1.5x01.mkv", 10015],
    ["Harbor/Season 1/Harbor - 1x01.mkv", 1],
  ];
  const middle = [[1, null], [10015, "Shorts"], [2, null]]; // prettier-ignore
  const shorts: [string, number] = ["Harbor/Season 0 - Shorts/Harbor - 0x1.mkv", 0];
  expect(seasons(...regular, shorts)).toEqual([[0, "Shorts"], ...middle]);
  for (const folder of ["Season 0", "Specials", "Season 0 - Specials"])
    expect(seasons(...regular, [`Harbor/${folder}/Harbor - 0x1.mkv`, 0])).toEqual([
      ...middle,
      [0, null],
    ]);
  // Shorts among other specials.
  expect(seasons(shorts, ["Harbor/Specials/Harbor - 0x02.mkv", 0])).toEqual([[0, null]]);
});
