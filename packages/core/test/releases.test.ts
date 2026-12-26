import { expect, test } from "vitest";
import {
  buildCatalog,
  describeEpisodes,
  describeRuns,
  episodeOutline,
  heldEpisodes,
  limitLibrary,
  packFilms,
  packTitle,
  profileLimitsSchema,
  readOutline,
  seriesReleases,
  titleSchema,
  unpackFile,
  unpackFilms,
  unpackTitle,
  type FileEntry,
} from "../src/index.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const TODAY = "2026-12-23";
const season = (number: number, count: number, airDate: string | null) =>
  Array.from({ length: count }, (_, i) => ({ season: number, episode: i + 1, airDate }));
const file = (titleId: string, change: Partial<FileEntry> = {}): FileEntry => ({
  ...unpackFile(JSON.stringify(["root", `${titleId}.mkv`, 1, titleId])),
  ...change,
});

const outline = episodeOutline(
  [
    ...season(0, 2, "2020-01-01"),
    ...season(1, 10, "2020-01-01"),
    ...season(2, 3, null), // an old date that nobody knows
    ...season(3, 2, "2026-12-20"),
    { season: 3, episode: 3, airDate: "2026-12-27" },
    { season: 3, episode: 5, airDate: null },
    { season: 3, episode: 4, airDate: null },
  ],
  false,
  NOW,
);

test("the outline is short, and keeps only the dates that matter", () => {
  expect(outline).toEqual(["1x1-10", "2x1-3", "3x1-2 2026-12-20", "3x3 2026-12-27", "3x4-5 ?"]);
  expect(readOutline(outline)).toHaveLength(18);
  expect(episodeOutline(season(1, 3, null), false, NOW)).toEqual(["1x1-3 ?"]);
  expect(episodeOutline(season(1, 3, null), true, NOW)).toEqual(["1x1-3"]);
  expect(readOutline(["1x1-999999999", "nonsense", "2x5-3"])).toHaveLength(10_000);
});

test("in a season that is long over, episodes without a date are out", () => {
  const web = (newest: string) => [
    { season: 1, episode: 1, airDate: newest },
    { season: 1, episode: 2, airDate: null },
    { season: 2, episode: 1, airDate: null },
  ];
  // A new season can be announced without a date after many years.
  expect(episodeOutline(web("2004-07-26"), false, NOW)).toEqual(["1x1-2", "2x1 ?"]);
  expect(episodeOutline(web("2026-06-01"), false, NOW)).toEqual(["1x1", "1x2 ?", "2x1 ?"]);
});

const files = (...all: FileEntry[]) => new Map(all.map((each, i) => [`f${i}`, each]));
const releases = (held: FileEntry[], today = TODAY) =>
  seriesReleases(outline, heldEpisodes(files(...held)).get("s"), today);

test("what is out and not on disk is missing, and the rest is still to come", () => {
  const found = releases([
    file("s", { season: 1, episode: 1, episodeEnd: 4 }),
    file("s", { season: 1, episode: 6 }),
    file("s", { season: 1, episode: 7, missing: true }), // was deleted
    file("s", { season: 1, episode: 8, role: "deleted-scene" }),
    file("s", { season: 3, episode: 1 }),
  ])!;
  expect(describeEpisodes(found)).toEqual(["S1 E5", "S1 E7 to E10", "season 2", "S3 E2"]);
  expect(describeRuns(found.upcoming)).toEqual(["S3 E3 to E5"]);
  expect(found.upcoming.map(({ date }) => date)).toEqual(["2026-12-27", null, null]);
});

test("an episode becomes missing on its day, without being looked up again", () => {
  const held = [file("s", { season: 1, episode: 1, episodeEnd: 10 })];
  expect(describeEpisodes(releases(held)!)).toEqual(["seasons 2 and 3"]);
  expect(releases(held, "2026-12-27")!.missing.at(-1)).toMatchObject({ season: 3, episode: 3 });
});

test("a series that is not in the library is not tracked", () => {
  expect(releases([])).toBeNull();
  expect(releases([file("s", { role: "trailer" })])).toBeNull();
});

const movie = (id: number, name: string, year: number, change: object = {}) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({
        kind: "movie",
        name,
        year,
        tmdb: { type: "movie", id, fetchedAt: 1 },
        filmSeries: { name: "Lantern", tmdbId: 7 },
        source: "tmdb",
        createdAt: 1,
        updatedAt: 1,
        ...change,
      }),
    ),
  );
const films = new Map([
  [
    7,
    unpackFilms(
      packFilms({
        fetchedAt: 5000,
        parts: [
          { id: 4, name: "Lantern IV", date: null, posterPath: null },
          { id: 1, name: "Lantern", date: "1976-05-01", posterPath: "/1.jpg" },
          { id: 2, name: "Lantern II", date: "1979-05-01", posterPath: null },
          { id: 3, name: "Lantern III", date: "2027-05-01", posterPath: null },
        ],
      }),
    ),
  ],
]);

test("a film series knows its other movies, also for a single one", () => {
  const titles = new Map([
    ["one", movie(1, "Lantern", 1976)],
    ["two", movie(2, "Lantern II", 1979)],
  ]);
  const only = buildCatalog(titles, new Map([["f", file("one")]]), new Set(), films);
  const series = only.filmSeries.get("lantern")!;
  expect(series.movies.map(({ name }) => name)).toEqual(["Lantern"]);
  expect(series.others.map(({ name, item }) => [name, item?.key])).toEqual([
    ["Lantern II", "title_two"], // known from a wishlist
    ["Lantern III", undefined],
    ["Lantern IV", undefined],
  ]);
  expect(buildCatalog(titles, new Map([["f", file("one")]])).filmSeries.size).toBe(0);

  const all = new Map([
    ["f", file("one")],
    ["g", file("two")],
  ]);
  const others = (ignored: string[]) =>
    buildCatalog(titles, all, new Set(ignored), films)
      .filmSeries.get("lantern")!
      .others.map(({ id }) => id);
  expect(others([])).toEqual([3, 4]);
  expect(others(["g"])).toEqual([3, 4]); // ignored, so not missing
});

test("a movie that was named by hand is not missing", () => {
  const titles = new Map([
    ["one", movie(1, "Lantern", 1976)],
    ["two", movie(0, "The Lantern II", 1979, { tmdb: null })],
    ["mine", movie(0, "Lantern II", 1979, { tmdb: null, filmSeries: { name: "Lantern" } })],
  ]);
  const all = new Map([
    ["f", file("one")],
    ["g", file("mine")],
  ]);
  const { others } = buildCatalog(titles, all, new Set(), films).filmSeries.get("lantern")!;
  expect(others.map(({ id }) => id)).toEqual([3, 4]);
});

test("a limited profile does not see movies whose rating nobody knows", () => {
  const library = {
    titles: new Map([["one", movie(1, "Lantern", 1976, { minimumAge: 0 })]]),
    files: new Map([["f", file("one")]]),
    films,
  };
  expect(limitLibrary(library, null).films.size).toBe(1);
  const limited = limitLibrary(library, profileLimitsSchema.parse({ kidFriendly: true }));
  expect(limited.titles.size).toBe(1);
  expect(limited.films.size).toBe(0);
});

test("a season on disc is not missing", () => {
  const known = ["1x1-2", "2x1-2", "3x1"];
  const { missing } = seriesReleases(known, new Set(["1/1"]), "2026-12-25", [2])!;
  expect(missing.map((one) => [one.season, one.episode])).toEqual([
    [1, 2],
    [3, 1],
  ]);
});
