import { describe, expect, test, vi } from "vitest";
import {
  FACETS,
  OmdbLimit,
  awardsIn,
  buildCatalog,
  createOmdb,
  createTmdb,
  facetOptions,
  filterItems,
  limitLibrary,
  omdbDue,
  omdbFacts,
  packOmdb,
  packTitle,
  posterAddress,
  profileLimitsSchema,
  ratedByHand,
  sortItems,
  sortsFor,
  titleSchema,
  unpackOmdb,
  unpackTitle,
  withOmdb,
  type OmdbAnswer,
  type OmdbFacts,
} from "../src/index.ts";

const answering = (body: unknown, status = 200) => {
  const fetch = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
    ),
  );
  return { fetch, omdb: createOmdb("k&y", { fetch }) };
};
const refusal = (Error: string) => ({ Response: "False", Error });
const POSTER = "https://m.media-amazon.com/images/M/MV5Bxy_z-1@._V1_QL75_UX380_CR0,4,380,562_.jpg";

const nothing: OmdbAnswer = {
  imdb: null, votes: null, rottenTomatoes: null, metacritic: null, awards: null, boxOffice: null, rated: null,
  genres: [], plot: null, directors: [], actors: [], posterPath: null,
}; // prettier-ignore

test("everything about a movie is read, and what a series lacks is empty", async () => {
  const { omdb, fetch } = answering({
    Title: "The Harbor", Rated: "R", Genre: "Drama, Sci-Fi, Short", Director: "Dana Finch", Actors: "Ann Lee, Bo Ray",
    Plot: "A boat is late.", Awards: "Nominated for 7 Oscars. 21 wins & 43 nominations total", Poster: POSTER,
    imdbRating: "9.3", imdbVotes: "3,273,486", Metascore: "82", BoxOffice: "$28,767,189", Response: "True",
    Ratings: [
      { Source: "Internet Movie Database", Value: "9.3/10" },
      { Source: "Rotten Tomatoes", Value: "89%" },
      { Source: "Metacritic", Value: "82/100" },
    ],
  }); // prettier-ignore
  const answer = await omdb.title("tt0000001");
  expect(answer).toEqual({
    imdb: 9.3, votes: 3_273_486, rottenTomatoes: 89, metacritic: 82, boxOffice: 28_767_189, rated: "R",
    awards: "Nominated for 7 Oscars. 21 wins & 43 nominations total", genres: ["Drama", "Science Fiction"],
    plot: "A boat is late.", directors: ["Dana Finch"], actors: ["Ann Lee", "Bo Ray"],
    posterPath: "imdb:MV5Bxy_z-1@._V1_QL75_UX380_CR0,4,380,562_.jpg",
  }); // prettier-ignore
  expect(posterAddress(answer!.posterPath, "medium")).toBe(POSTER);
  expect(fetch.mock.calls[0]![0]).toBe("https://www.omdbapi.com/?i=tt0000001&apikey=k%26y");

  const series = answering({
    Rated: "N/A", Genre: "N/A", Director: "N/A", Actors: "N/A", Plot: "N/A", Awards: "N/A", BoxOffice: "N/A",
    Poster: "https://elsewhere.example.com/x.jpg", imdbRating: "9.5", imdbVotes: "N/A", Metascore: "N/A", Response: "True",
    Ratings: [{ Source: "Internet Movie Database", Value: "9.5/10" }, { Source: "Rotten Tomatoes", Value: "0%" }],
  }); // prettier-ignore
  expect(await series.omdb.title("tt2")).toEqual({ ...nothing, imdb: 9.5, rottenTomatoes: 0 });
});

test("a refused key, the limit of the day, an unknown title and a fault are told apart", async () => {
  const limit = answering(refusal("Request limit reached!"), 401).omdb;
  await expect(limit.title("tt1")).rejects.toBeInstanceOf(OmdbLimit);
  await expect(limit.check()).resolves.toBeUndefined();
  const key = answering(refusal("Invalid API key!"), 401).omdb;
  await expect(key.check()).rejects.toMatchObject({ reason: "key" });
  const failed = { reason: "failed" };
  await expect(answering(refusal("Error getting data.")).omdb.title("tt1")).rejects.toMatchObject(failed); // prettier-ignore
  await expect(answering("<html>", 503).omdb.title("tt1")).rejects.toMatchObject(failed);
  expect(await answering(refusal("Movie not found!")).omdb.title("tt1")).toBeNull();
  expect(await answering(refusal("Incorrect IMDb ID.")).omdb.title("tt1")).toBeNull();
  const offline = createOmdb("k", { fetch: () => Promise.reject(new TypeError()) });
  await expect(offline.title("tt1")).rejects.toMatchObject({ reason: "offline" });
});

test("TMDB knows the number in IMDb of movies and series", async () => {
  const fetch = vi.fn((url: string) =>
    Promise.resolve(
      new Response(JSON.stringify({ imdb_id: url.includes("/movie/") ? "tt7" : "" })),
    ),
  );
  const tmdb = createTmdb("0".repeat(32), { fetch });
  expect(await tmdb.imdbId({ type: "movie", id: 7 })).toBe("tt7");
  expect(await tmdb.imdbId({ type: "tv", id: 7 })).toBeNull();
  expect(new URL(fetch.mock.calls[1]![0]).pathname).toBe("/3/tv/7/external_ids");
});

const title = (fields: object = {}) =>
  titleSchema.parse({
    kind: "movie", name: "The Harbor", source: "tmdb", createdAt: 1, updatedAt: 1, people: {},
    tmdb: { type: "movie", id: 1, fetchedAt: 1 }, ...fields,
  }); // prettier-ignore
const entry = (fields: object = {}) => unpackTitle(packTitle(title(fields)));
const full: OmdbAnswer = {
  ...nothing, imdb: 7.3, votes: 12, rottenTomatoes: 0, metacritic: 100, boxOffice: 5, awards: "1 win",
  rated: "PG", genres: ["Drama"], plot: "A boat is late.", directors: ["Dana Finch"], actors: ["Ann Lee"],
  posterPath: "imdb:a.jpg",
}; // prettier-ignore
const checkedAt = 1_700_000_000_000;
const factsOf = (fields: object = {}, answer: OmdbAnswer | null = full): OmdbFacts =>
  omdbFacts({ of: "m1", checkedAt, imdbId: "tt1", answer }, title(fields));

test("the index holds all of it exactly", () => {
  for (const facts of [
    factsOf(),
    factsOf({}, null),
    factsOf({}, { ...full, imdb: 10, votes: null }),
  ])
    expect(unpackOmdb(packOmdb(facts))).toEqual(facts);
});

describe("what a title lacks", () => {
  test("is filled in, and what the other sources say stays", () => {
    const filled = { minimumAge: 8, genres: ["Drama"], posterPath: "imdb:a.jpg", people: { directors: ["Dana Finch"], writers: [], actors: ["Ann Lee"] } }; // prettier-ignore
    expect(withOmdb(entry(), factsOf())).toMatchObject(filled);

    const known = {
      minimumAge: 13, ratingLabel: "12", genres: ["Comedy"], overview: "Own.", people: { directors: ["Bo"], actors: ["Al"] },
      tmdb: { type: "movie", id: 1, fetchedAt: 1, posterPath: "/own.jpg" },
    }; // prettier-ignore
    const kept = factsOf(known);
    expect(kept).toMatchObject({ imdb: 7.3, ratingLabel: null, genres: [], plot: null, directors: [], actors: [], posterPath: null }); // prettier-ignore
    expect(withOmdb(entry(known), kept)).toEqual(entry(known));
    // TMDB learned it after OMDb was asked.
    expect(withOmdb(entry(known), factsOf())).toEqual(entry(known));
    // The title was corrected, so this is about another movie.
    expect(withOmdb(entry(), { ...factsOf(), of: "m2" })).toEqual(entry());
    // The directors of a series differ between its episodes.
    expect(factsOf({ kind: "series" }).directors).toEqual([]);
  });

  test("an age rating of a person wins, also when it is that there is none", () => {
    const unrated = ratedByHand(title(), null);
    expect(factsOf(unrated).ratingLabel).toBeNull();
    // It was given after OMDb was asked.
    expect(withOmdb(entry(unrated), factsOf()).minimumAge).toBeNull();
    expect(factsOf({ userFields: ["picture"] }).posterPath).toBeNull();
  });

  test("a rating that says no age leaves the title unrated, and hidden in kid-friendly mode", () => {
    const shown = (rated: string) => {
      const titles = new Map([["t", withOmdb(entry(), factsOf({}, { ...full, rated }))]]);
      const limits = profileLimitsSchema.parse({ kidFriendly: true });
      return limitLibrary({ titles, files: new Map() }, limits).titles.has("t");
    };
    for (const rated of ["Not Rated", "Approved", "Passed", "16+", "X", "GP", "R", "constructor"])
      expect(shown(rated), rated).toBe(false);
    for (const rated of ["G", "PG", "TV-Y7"]) expect(shown(rated), rated).toBe(true);
  });
});

test("titles that are not known come first, then old ones, and new titles are due sooner", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const ago = (days: number) => now - days * 86_400_000;
  const of = (id: number, year = 1990) => ({ tmdb: `m${id}` as string | null, tvmaze: null as number | null, year }); // prettier-ignore
  const titles = new Map([
    ["old", of(1)],
    ["fine", of(2)],
    ["recent", of(3, 2025)],
    ["wished", of(4)],
    ["mine", of(5)],
    ["song", { ...of(0), tmdb: null }],
    ["vain", { ...of(0), tmdb: null, tvmaze: 0 }],
  ]);
  const facts = (source: string, at: number) => ({ ...factsOf(), of: source, checkedAt: at });
  const known = new Map([
    ["old", facts("m1", ago(181))],
    ["fine", facts("m2", ago(31))],
    ["recent", facts("m3", ago(31))],
    ["song", facts("m9", now)],
    ["gone", facts("m8", now)],
  ]);
  expect(omdbDue(titles, known, new Set(["mine"]), now)).toEqual({
    fetch: ["mine", "wished", "old", "recent"],
    remove: ["song", "gone"],
  });
});

const catalog = buildCatalog(
  new Map(["Anchor", "Bridge", "Cedar", "Dune"].map((name) => [name, entry({ name })])),
  new Map(),
  new Set(),
  new Map(),
  new Map(),
  new Map([
    ["Anchor", factsOf({}, { ...nothing, imdb: 6.9, rottenTomatoes: 95, awards: "Won 2 Oscars. 9 wins total" })],
    ["Bridge", factsOf({}, { ...nothing, imdb: 8.1 })],
    ["Cedar", factsOf({}, { ...nothing, imdb: 7.5, rottenTomatoes: 41 })],
    // Of what it was before it was corrected.
    ["Dune", { ...factsOf({}, { ...nothing, metacritic: 99 }), of: "m2" }],
  ]),
); // prettier-ignore
const names = (items: { name: string }[]) => items.map(({ name }) => name);

test("titles are sorted by score, with those without one last", () => {
  expect(names(sortItems(catalog.items, "imdb", true))).toEqual(["Bridge", "Cedar", "Anchor", "Dune"]); // prettier-ignore
  expect(names(sortItems(catalog.items, "rotten-tomatoes", false))).toEqual(["Cedar", "Anchor", "Bridge", "Dune"]); // prettier-ignore
  // Without any, there is nothing to sort by.
  expect(sortsFor(catalog.items)).toContain("rotten-tomatoes");
  expect(sortsFor(catalog.items)).not.toContain("metacritic");
  expect(sortsFor([])).toContain("name");
});

test("a filter shows this score and everything above it", () => {
  const chosen = new Map([["imdb", new Set(["IMDb 7.5+"])]]);
  expect(names(filterItems(catalog.items, FACETS, chosen))).toEqual(["Bridge", "Cedar"]);
  const { options } = facetOptions(catalog.items, FACETS, new Map()).find(({ facet }) => facet.id === "imdb")!; // prettier-ignore
  expect(options.map(({ value, count }) => [value, count])).toEqual([
    ["IMDb 8+", 1], ["IMDb 7.5+", 2], ["IMDb 7+", 2], ["IMDb 6+", 3], ["IMDb 5+", 3],
  ]); // prettier-ignore
  const winners = new Map([["awards", new Set(["Won an Oscar"])]]);
  expect(names(filterItems(catalog.items, FACETS, winners))).toEqual(["Anchor"]);
});

test("awards are told apart by the text", () => {
  expect(awardsIn("Won 16 Primetime Emmys. 172 wins & 269 nominations total")).toEqual([
    "Won an Emmy",
    "Won any award",
  ]);
  expect(awardsIn("Won 1 Oscar. 3 wins total")).toEqual(["Won an Oscar", "Won any award"]);
  expect(awardsIn("Nominated for 1 Oscar. 5 nominations total")).toEqual([
    "Nominated for an Oscar",
  ]);
  expect(awardsIn("1 win & 2 nominations")).toEqual(["Won any award"]);
  expect(awardsIn("Won 1 BAFTA Award")).toEqual(["Won any award"]);
  expect(awardsIn("2 nominations")).toEqual([]);
  expect(awardsIn(null)).toEqual([]);
});
