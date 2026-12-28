import { expect, test } from "vitest";
import {
  artAddress,
  FACETS,
  SECTIONS,
  buildCatalog,
  describeQuality,
  facetOptions,
  fileTitle,
  filterItems,
  gather,
  packFile,
  packTitle,
  quality,
  searchCatalog,
  searchable,
  sortItems,
  trackNames,
  unpackFile,
  unpackTitle,
  isNamed,
  videosIn,
  type FileEntry,
  type Item,
  type TitleEntry,
} from "../src/index.ts";
import { sampleLibrary } from "../src/sample.ts";

const title = (change: Partial<TitleEntry>): TitleEntry => ({
  kind: "movie",
  name: "Untitled",
  originalName: null,
  englishName: null,
  listedName: null,
  language: null,
  year: null,
  performer: null,
  genres: [],
  minimumAge: null,
  posterPath: null,
  artPath: null,
  tmdb: null,
  tvmaze: null,
  filmSeries: null,
  filmSeriesPoster: null,
  filmSeriesId: null,
  outline: null,
  episodeNames: null,
  people: null,
  album: null,
  albumYear: null,
  isWeb: false,
  isConcert: false,
  isMusical: false,
  youtube: null,
  tvdb: null,
  picture: null,
  addedAt: 1,
  ...change,
});
const file = (titleId: string | null, path: string, change: Partial<FileEntry> = {}) => ({
  ...unpackFile(JSON.stringify(["root", path, 5, titleId])),
  ...change,
});

const catalog = buildCatalog(
  new Map([
    ["harbor", title({ name: "The Harbor", year: 1999, genres: ["Drama"], language: "en" })],
    ["harbor2", title({ name: "Harbor Lights", year: 2015, genres: ["Drama", "Comedy"] })],
    ["he", title({ name: "הנמל", englishName: "Port City", year: 2020, language: "he" })],
    ["web", title({ name: "Web-Master: Amélie’s Return", year: 2020, minimumAge: 13 })],
    ["wanted", title({ name: "Harbor Wanted", year: 2021 })],
    ["show", title({ kind: "series", name: "Night Shift" })],
    ["gig", title({ kind: "stand-up", name: "Live", performer: "Dana Finch" })],
  ]),
  new Map([
    ["f1", file("harbor", "Movies/Harbor.mkv", { height: 800, durationSeconds: 6000 })],
    ["f2", file("harbor", "Movies/Harbor 4K.mkv", { height: 2160, durationSeconds: 6100 })],
    ["f3", file("harbor2", "Movies/HL.mkv", { height: 480, addedAt: 9_000_000 })],
    ["f4", file("he", "Movies/namal.mkv")],
    ["f5", file("web", "Movies/web.mkv")],
    ["f6", file("wanted", "Trailers/w.mkv", { role: "trailer" })],
    ["f7", file("show", "TV/ns.101.mkv", { season: 1, episode: 1, episodeEnd: 2 })],
    ["f8", file("show", "TV/ns.special-cut.mkv", { season: 2, episode: 1 })],
    ["f9", file("gig", "Live.mkv")],
    ["f10", file(null, "Downloads/unknown.thing.avi")],
    ["f11", file("not-here-yet", "Downloads/early.avi")],
    ["f12", file("harbor2", "Movies/gone.mkv", { missing: true, height: 2160 })],
  ]),
);
const names = (items: Item[]) => items.map((item) => item.name);
const find = (query: string) => names(searchCatalog(catalog, query));

test("a title sums up its present files", () => {
  expect(catalog.byKey.get("title_harbor")).toMatchObject({
    owned: true,
    height: 2160,
    durationSeconds: 6100,
  });
  expect(catalog.byKey.get("title_harbor2")).toMatchObject({ height: 480, addedAt: 9_000_000 });
  expect(catalog.byKey.get("title_show")).toMatchObject({ seasons: 2, episodes: 3 });
  expect(catalog.byKey.get("title_wanted")).toMatchObject({ owned: false, trailers: 1, extras: 1 });
});

test("files without a known title stand alone", () => {
  expect(names(catalog.items.filter(SECTIONS.other))).toEqual(["early", "unknown.thing"]);
  expect(fileTitle("a/b.c/.hidden")).toBe(".hidden");
});

test("names are in order without their article", () => {
  expect(names(catalog.items.filter(SECTIONS.movies)).slice(0, 3)).toEqual([
    "The Harbor",
    "Harbor Lights",
    "Harbor Wanted",
  ]);
});

test("search ignores accents, vowel points, case and punctuation", () => {
  expect(searchable("  Amélie’s RETURN!")).toBe("amelies return");
  expect(searchable("שָׁלוֹם")).toBe(searchable("שלום"));
  expect(find("amelies")).toEqual(["Web-Master: Amélie’s Return"]);
  expect(find("webmaster")).toEqual(["Web-Master: Amélie’s Return"]);
});

test("search finds every name, the performer, the year and files", () => {
  expect(find("port city")).toEqual(["הנמל"]);
  expect(find("הנמל")).toEqual(["הנמל"]);
  expect(find("finch")).toEqual(["Live"]);
  expect(find("harbor 2015")).toEqual(["Harbor Lights"]);
  expect(find("special cut")).toEqual(["Night Shift"]);
  expect(searchCatalog(catalog, "special cut", false)).toEqual([]);
  expect(find("unknown")).toEqual(["unknown.thing"]);
  expect(find("nothing like it")).toEqual([]);
  expect(find(" ")).toEqual([]);
});

test("the best match comes first, and owned titles before others", () => {
  expect(find("harbor")).toEqual(["The Harbor", "Harbor Lights", "Harbor Wanted"]);
});

test("people are found by their full or partial name, and by what they did", () => {
  const people = (directors: string[], writers: string[], actors: string[]) => ({
    people: { directors, writers, actors },
  });
  const made = buildCatalog(
    new Map([
      ["a", title({ name: "Kite", ...people(["Dana Finch"], ["Dana Finch"], ["Chris Vale"]) })],
      ["b", title({ name: "Meadow", ...people([], [], ["José Tal", "Dana Finch"]) })],
      ["c", title({ name: "Finch", ...people(["Kim Evans"], [], ["Chris Stone"]) })],
      ["d", title({ name: "Nobody looked" })],
    ]),
    new Map(),
  );
  const search = (query: string) => names(searchCatalog(made, query));
  expect(search("dana finch")).toEqual(["Kite", "Meadow"]);
  expect(search("finch")).toEqual(["Finch", "Kite", "Meadow"]); // the title first
  expect(search("jose")).toEqual(["Meadow"]);
  expect(search("kite vale")).toEqual(["Kite"]); // a title and a person
  expect(search("chris evans")).toEqual([]); // two people
  const pick = (id: string, value: string) =>
    names(filterItems(made.items, FACETS, new Map([[id, new Set([value])]])));
  expect(pick("director", "Dana Finch")).toEqual(["Kite"]);
  expect(pick("writer", "Dana Finch")).toEqual(["Kite"]);
  expect(pick("actor", "Dana Finch")).toEqual(["Meadow"]);
});

test("filters: any value within one, but every genre, and all of them together", () => {
  const movies = catalog.items.filter(SECTIONS.movies);
  const pick = (selection: Record<string, string[]>) =>
    names(
      filterItems(
        movies,
        FACETS,
        new Map(Object.entries(selection).map(([id, values]) => [id, new Set(values)])),
      ),
    );
  expect(pick({ genre: ["Drama"] })).toEqual(["The Harbor", "Harbor Lights"]);
  expect(pick({ genre: ["Comedy", "Drama"] })).toEqual(["Harbor Lights"]);
  expect(pick({ genre: ["Comedy", "Drama"], quality: ["4K"] })).toEqual([]);
  expect(pick({ quality: ["4K", "SD"] })).toEqual(["The Harbor", "Harbor Lights"]);
  expect(pick({ language: ["Hebrew"] })).toEqual(["הנמל"]);
  expect(pick({ library: ["No"] })).toEqual(["Harbor Wanted"]);
  expect(pick({ genre: [] })).toHaveLength(5);
});

test("audio and subtitle filters tell none from not read", () => {
  const movies = buildCatalog(
    new Map(["Both", "Mixed", "None", "Unread"].map((name) => [name, title({ name })])),
    new Map([
      ["a", file("Both", "a.mkv", { audio: ["en 5.1", "en 2.0"], subtitles: ["he+"] })],
      ["b", file("Both", "b.mkv", { audio: ["he"], subtitles: [] })],
      ["c", file("Mixed", "c.mkv", { audio: ["und"], subtitles: [] })],
      ["d", file("Mixed", "d.mkv")],
      ["e", file("None", "e.mkv", { audio: [], subtitles: [] })],
      ["f", file("None", "f.mkv", { role: "trailer", audio: ["fr"], subtitles: ["fr"] })],
      ["g", file("Unread", "g.mkv")],
    ]),
  ).items;
  const pick = (id: string, value: string) =>
    names(filterItems(movies, FACETS, new Map([[id, new Set([value])]])));
  expect(pick("audio", "English")).toEqual(["Both"]);
  expect(pick("audio", "Hebrew")).toEqual(["Both"]);
  expect(pick("audio", "Unknown language")).toEqual(["Mixed"]);
  expect(pick("audio", "No audio")).toEqual(["None"]);
  expect(pick("sound", "5.1")).toEqual(["Both"]);
  expect(pick("sound", "Dolby Atmos")).toEqual([]);
  expect(pick("subtitles", "Hebrew")).toEqual(["Both"]);
  expect(pick("subtitles", "No subtitles")).toEqual(["None"]);
  expect(pick("subtitles", "French")).toEqual([]);
});

test("tracks are described in words", () => {
  expect(
    trackNames({ audio: ["en 5.1", "he 2.0", "und", "en 5.1"], subtitles: ["he", "fr+"] }),
  ).toEqual({
    audio: ["English 5.1", "Hebrew stereo", "Unknown language"],
    subtitles: ["Hebrew", "French (separate file)"],
  });
  expect(trackNames({ audio: null, subtitles: [] })).toEqual({ audio: null, subtitles: [] });
});

test("subtitles in known languages come first", () => {
  const tracks = { audio: ["fr", "en"], subtitles: ["ar", "da", "en", "fr", "he+"] };
  expect(trackNames(tracks, ["en", "he"])).toEqual({
    audio: ["French", "English"],
    subtitles: ["English", "Hebrew (separate file)", "Arabic", "Danish", "French"],
  });
});

test("a filter counts what each value would show", () => {
  const movies = catalog.items.filter(SECTIONS.movies);
  const options = facetOptions(movies, FACETS, new Map([["genre", new Set(["Comedy"])]]));
  const of = (id: string) => options.find(({ facet }) => facet.id === id)?.options;
  expect(of("genre")).toEqual([
    { value: "Comedy", count: 1, chosen: true },
    { value: "Drama", count: 1, chosen: false }, // of the two dramas, the one that is a comedy too
  ]);
  expect(of("decade")?.map(({ value, count }) => [value, count])).toEqual([
    ["2020s", 0],
    ["2010s", 1],
    ["1990s", 0],
  ]);
  expect(of("type")).toBeUndefined(); // all are movies
});

test("sorting keeps what has no value at the end", () => {
  const movies = catalog.items.filter(SECTIONS.movies);
  expect(names(sortItems(movies, "length", true))[0]).toBe("The Harbor");
  expect(names(sortItems(movies, "length", false))[0]).toBe("The Harbor");
  expect(names(sortItems(movies, "added", true))[0]).toBe("Harbor Lights");
  expect(names(sortItems(movies, "year", false))[0]).toBe("The Harbor");
  expect(names(sortItems(catalog.items, "performer", true))[0]).toBe("Live");
});

test("what is new goes by the date of the file, and not by when a scan found it", () => {
  const found = 9_000_000;
  const one = (id: string, modifiedAt: number | null, addedAt = found) =>
    [id, file(id, `${id}.mkv`, { addedAt, modifiedAt })] as const;
  const { items } = buildCatalog(
    new Map(["edited", "late", "old", "unknown", "show"].map((id) => [id, title({ name: id })])),
    new Map([
      one("old", 1_000_000),
      one("late", 8_000_000),
      // Changed after the scan found it, or from a PC with a wrong clock.
      one("edited", 99_000_000, 7_000_000),
      one("unknown", null, 6_000_000),
      one("show", 2_000_000),
      ["show2", file("show", "show2.mkv", { addedAt: found, modifiedAt: 8_500_000 })],
      ["loose", file(null, "loose.mkv", { addedAt: found, modifiedAt: 3_000_000 })],
    ]),
  );
  expect(names(sortItems(items, "added", true))).toEqual([
    "show",
    "late",
    "edited",
    "unknown",
    "loose",
    "old",
  ]);
});

test("quality follows the picture even when a wide movie is cut", () => {
  const expected = {
    2160: "4K",
    1600: "4K",
    1080: "1080p",
    800: "1080p",
    720: "720p",
    534: "720p",
  };
  for (const [height, name] of Object.entries(expected)) expect(quality(+height)).toBe(name);
  expect([576, 480, 0, null].map(quality)).toEqual(["SD", "SD", null, null]);
});

test("a title is as HDR as its best copy, and a filter finds it", () => {
  expect(describeQuality({ height: 2160, hdr: "hdr" })).toBe("4K HDR");
  expect(describeQuality({ height: null, hdr: "dolby-vision" })).toBe("Dolby Vision");
  expect(describeQuality({ height: 1080, hdr: null })).toBe("1080p");
  expect(describeQuality({ height: null, hdr: null })).toBeNull();
  const movies = buildCatalog(
    new Map(["Both", "Bright", "Plain"].map((name) => [name, title({ name })])),
    new Map([
      ["a", file("Both", "a.mkv", { hdr: "dolby-vision" })],
      ["b", file("Both", "b.mkv", { hdr: "hdr" })],
      ["c", file("Bright", "c.mkv", { hdr: "hdr" })],
      ["d", file("Plain", "d.mkv")],
      ["e", file("Plain", "e.mkv", { role: "trailer", hdr: "hdr" })],
    ]),
  ).items;
  const pick = (value: string) =>
    names(filterItems(movies, FACETS, new Map([["hdr", new Set([value])]])));
  expect(pick("HDR")).toEqual(["Both", "Bright"]);
  expect(pick("Dolby Vision")).toEqual(["Both"]);
  expect(pick("No HDR")).toEqual(["Plain"]);
});

test("20,000 videos open, search and filter quickly", () => {
  const sample = sampleLibrary();
  expect(sample.files.size).toBe(20_000);
  const titles = new Map([...sample.titles].map(([id, t]) => [id, unpackTitle(packTitle(t))]));
  const files = new Map([...sample.files].map(([id, f]) => [id, unpackFile(packFile(f))]));
  const time = (work: () => unknown) => {
    const start = performance.now();
    work();
    return performance.now() - start;
  };
  let big = catalog;
  // Generous limits, because test machines are slow. Typical times are a tenth of these.
  expect(time(() => (big = buildCatalog(titles, files)))).toBeLessThan(2000);
  expect(time(() => searchCatalog(big, "harbor"))).toBeLessThan(2000); // prepares the text
  expect(time(() => searchCatalog(big, "S02E05 lantern"))).toBeLessThan(200);
  expect(time(() => facetOptions(big.items, FACETS, new Map()))).toBeLessThan(300);
});

test("movies of one film series share a poster in Movies, in release order inside it", () => {
  const movie = (name: string, year: number, filmSeries: string | null) =>
    title({ name, year, filmSeries, filmSeriesPoster: filmSeries && `/${year}.jpg` });
  const titles = new Map([
    ["l3", movie("Lantern: The End", 1990, "The Lantern")],
    ["l1", movie("Lantern", 1976, "Lantern")],
    ["l2", movie("Return of the Lantern", 1979, "Lantern")],
    ["l4", movie("Lantern 4", 2001, "Lantern")], // only its trailer is here
    ["alone", movie("Meadow", 1980, "Meadow")],
    ["none", movie("Kite", 1981, "")],
    ["zoo", movie("Zoo", 1982, null)],
  ]);
  const files = new Map(
    [...titles.keys()].map((id) => [
      id,
      file(id, `${id}.mkv`, {
        role: id === "l4" ? "trailer" : "main",
        addedAt: id === "l2" ? 9 : 5,
      }),
    ]),
  );
  const built = buildCatalog(titles, files);
  expect([...built.filmSeries.keys()]).toEqual(["lantern"]);
  const series = built.filmSeries.get("lantern")!;
  expect(series.movies.map(({ year }) => year)).toEqual([1976, 1979, 1990]);
  expect(series.posterPath).toBe("/1976.jpg");

  const owned = built.items.filter((item) => item.owned);
  const seriesNames = (items: Item[], sort: "name" | "added", descending = false) =>
    gather(built, items, sort, descending).map((shown) => shown.name);
  expect(seriesNames(owned, "name")).toEqual(["Kite", "Lantern", "Meadow", "Zoo"]);
  expect(seriesNames(owned, "name", true)).toEqual(["Zoo", "Meadow", "Lantern", "Kite"]);
  expect(seriesNames(owned, "added", true)[0]).toBe("Lantern");
  // A filter that leaves one of them shows that movie itself.
  const seventies = owned.filter(({ year }) => year === 1979);
  expect(seriesNames(seventies, "name")).toEqual(["Return of the Lantern"]);
  expect(searchCatalog(built, "return lantern").map(({ name }) => name)).toEqual([
    "Return of the Lantern",
  ]);
  expect(buildCatalog(titles, files, new Set(["l1", "l3"])).filmSeries.size).toBe(0);
});

test("web series are apart from TV series, and videos without numbers are counted", () => {
  const { byKey } = buildCatalog(
    new Map([
      ["tv", title({ kind: "series", name: "Harbor" })],
      ["web", title({ kind: "series", name: "Lantern Reviews", isWeb: true })],
      // Only a series can be one.
      ["odd", title({ kind: "short", isWeb: true })],
    ]),
    new Map([
      ["a", file("web", "a.mp4", { type: "episode" })],
      ["b", file("web", "b.mp4", { type: "episode", season: 1, episode: 1 })],
      ["c", file("web", "c.mp4", { type: "episode" })],
    ]),
  );
  const [tv, web, odd] = ["tv", "web", "odd"].map((id) => byKey.get(`title_${id}`)!);
  expect([tv, web, odd].map((item) => SECTIONS.series(item!))).toEqual([true, false, false]);
  expect([tv, web, odd].map((item) => SECTIONS["web-series"](item!))).toEqual([false, true, false]);
  expect(web).toMatchObject({ seasons: 1, episodes: 1, unnumbered: 2 });
  expect(filterItems([tv!, web!], FACETS, new Map([["type", new Set(["Web series"])]]))).toEqual([
    web,
  ]);
});

test("different videos on one page of Other are counted, and are not one long video", () => {
  const { byKey } = buildCatalog(
    new Map([
      ["sketches", title({ kind: "other", name: "Dana Finch" })],
      ["copies", title({ kind: "other", name: "Lecture" })],
    ]),
    new Map([
      ["a", file("sketches", "a.mp4", { type: "episode", durationSeconds: 90 })],
      ["b", file("sketches", "b.mp4", { type: "episode", durationSeconds: 60 })],
      ["c", file("copies", "c.mp4", { type: "other", durationSeconds: 90 })],
      ["d", file("copies", "d.mp4", { type: "other", durationSeconds: 90 })],
    ]),
  );
  const [sketches, copies] = ["sketches", "copies"].map((id) => byKey.get(`title_${id}`)!);
  expect(sketches).toMatchObject({ unnumbered: 2, durationSeconds: null, episodes: 0 });
  expect(copies).toMatchObject({ unnumbered: 0, durationSeconds: 90 });
  expect([sketches!, copies!].map(videosIn)).toEqual([2, 0]);
  expect(SECTIONS.other(sketches!)).toBe(true);
});

test("posters sort by their color, and those without one come last", () => {
  const { items } = buildCatalog(
    new Map(["Alder", "Birch", "Cedar"].map((name) => [name, title({ name })])),
    new Map(["Alder", "Birch", "Cedar"].map((id) => [id, file(id, `${id}.mkv`)])),
  );
  const colors = new Map([
    ["title_Birch", 250],
    ["title_Cedar", 30],
  ]);
  const sorted = (descending: boolean) =>
    sortItems(items, "color", descending, colors).map(({ name }) => name);
  expect(sorted(false)).toEqual(["Cedar", "Birch", "Alder"]);
  expect(sorted(true)).toEqual(["Birch", "Cedar", "Alder"]);
});

test("a wide picture is fetched in the size of the window, where its source has sizes", () => {
  expect(artAddress("/a.jpg", "large")).toBe("https://image.tmdb.org/t/p/w1280/a.jpg");
  expect(artAddress("1/2.jpg", "small")).toBe(artAddress("1/2.jpg", "original"));
  expect(artAddress(null, "large")).toBeNull();
});

test("the other names of a title are each shown once", () => {
  const otherNames = (fields: Partial<TitleEntry>) =>
    buildCatalog(new Map([["t", title(fields)]]), new Map()).items[0]!.otherNames;
  const listedName = "Sanzoku no Musume Ronja";
  const originalName = "山賊の娘ローニャ";
  expect(otherNames({ name: "Ronja", originalName, listedName })).toEqual([
    originalName,
    listedName,
  ]);
  expect(otherNames({ name: "Elite", originalName: "Élite", listedName: "Élite" })).toEqual([]);
  expect(
    otherNames({ name: "Red Queen", originalName: "Reina Roja", listedName: "Reina Roja" }),
  ).toEqual(["Reina Roja"]);
});

test("a title in a language that the person knows is shown under its original name", () => {
  const shown = (fields: Partial<TitleEntry>, languages?: string[]) => {
    const titles = new Map([["t", title({ tmdb: "t1", ...fields })]]);
    const { name, otherNames } = buildCatalog(
      titles, new Map(), undefined, undefined, undefined, undefined, undefined, undefined, languages,
    ).items[0]!; // prettier-ignore
    return [name, ...otherNames];
  };
  const harbor = { name: "Quiet Harbor", originalName: "הנמל השקט", language: "he" };
  expect(shown(harbor)).toEqual(["הנמל השקט", "Quiet Harbor"]);
  expect(shown({ ...harbor, language: "iw" })[0]).toBe("הנמל השקט");
  expect(shown(harbor, ["en"])).toEqual(["Quiet Harbor", "הנמל השקט"]);
  // The name in Latin letters is not the one in Hebrew.
  const latin = { ...harbor, originalName: "HaNamal", listedName: "HaNamal" };
  expect(shown(latin)).toEqual(["Quiet Harbor", "HaNamal"]);
  // A name that is in Hebrew already stays, such as one that a person typed.
  expect(shown({ ...harbor, name: "הנמל" })[0]).toBe("הנמל");

  const queen = { name: "Red Queen", originalName: "Reina Roja", language: "es" };
  expect(shown(queen)[0]).toBe("Red Queen");
  expect(shown(queen, ["en", "es"])).toEqual(["Reina Roja", "Red Queen"]);
  // In TVmaze alone, the original name can be any other one, and the listed one is the usual one.
  const inTvmaze = { ...queen, tmdb: null, tvmaze: 5, originalName: "La Reina" };
  expect(shown(inTvmaze, ["en", "es"])[0]).toBe("Red Queen");
  expect(shown({ ...inTvmaze, listedName: "Reina Roja" }, ["en", "es"])[0]).toBe("Reina Roja");

  // English titles keep the usual name, and one without a language too.
  const stone = { name: "The Stone", originalName: "The Pebble", language: "en" };
  expect(shown(stone)[0]).toBe("The Stone");
  expect(shown({ ...harbor, language: null })[0]).toBe("Quiet Harbor");
});

test("both names of a title in a known language are found", () => {
  const harbor = { name: "Quiet Harbor", originalName: "הנמל השקט", language: "he" };
  const { items } = buildCatalog(new Map([["t", title(harbor)]]), new Map());
  for (const text of ["quiet harbor", "הנמל השקט"])
    expect(items.filter((item) => isNamed(item, text)).map(({ key }) => key)).toEqual(["title_t"]);
});
