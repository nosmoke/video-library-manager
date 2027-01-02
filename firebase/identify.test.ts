import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, type Firestore } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  fileEntry as entryOf,
  fileSchema,
  libraryPath,
  noSong,
  ratedByHand,
  ratedByTmdb,
  shardOf,
  titleSchema,
  unpackFile,
  unpackFilms,
  unpackTitle,
  type Disc,
  type FileEntry,
  type FileLink,
  unpackAlbumCheck,
  unpackOmdb,
  unpackTrailers,
  type OmdbAnswer,
  type TitleDetails,
} from "../packages/core/src/index.ts";
import { renderRules } from "../scripts/render-rules.ts";

// save.ts counts usage in the browser's storage and knows its platform from the build.
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const save = await import("../apps/ui/src/identify/save.ts");

const { fileWriter } = await import("../apps/ui/src/library-files.ts");

const uid = "owner-id";
let env: RulesTestEnvironment;
let store: { db: Firestore; uid: string };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-vlm-identify",
    firestore: {
      rules: renderRules(readFileSync("firebase/firestore.rules", "utf8"), "owner@example.com"),
    },
  });
  const token = {
    email: "owner@example.com",
    email_verified: true,
    firebase: { sign_in_provider: "google.com" as const },
  };
  const db = env.authenticatedContext(uid, token).firestore();
  store = { db: db as unknown as Firestore, uid };
});
beforeEach(() => env.clearFirestore());
afterAll(() => env.cleanup());

const ref = (...path: string[]) => doc(store.db, libraryPath(uid, ...path));
const read = async (...path: string[]) => (await getDoc(ref(...path))).data();
const addFile = (id: string, fields: object = {}) =>
  setDoc(ref("files", id), {
    rootId: "r", path: `${id}.mkv`, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
    fromNewerApp: "kept", ...fields,
  }); // prettier-ignore
const fileEntry = async (id: string) => unpackFile((await read("index", shardOf(id)))!.files[id]);
const titleEntry = async (id: string) => (await read("index", shardOf(id)))?.titles?.[id];

const link: FileLink = {
  titleId: "t", type: "movie", role: "main", edition: null, season: null, episode: null, episodeEnd: null,
  label: null, identifiedBy: "claude", confidence: 0.9, needsReview: true, reviewReason: "unsure",
}; // prettier-ignore
const title = titleSchema.parse({
  kind: "movie",
  name: "The Matrix",
  tmdb: { type: "movie", id: 603, posterPath: "/old.jpg", fetchedAt: 1, refreshAt: 5 },
  source: "tmdb",
  createdAt: 1,
  updatedAt: 1,
});
const found = (...fileIds: string[]) => [
  {
    titleId: "t",
    newTitle: title,
    episodes: null,
    links: fileIds.map((fileId) => ({ fileId, link })),
  },
];

test("a file, its title and both index entries are saved together", async () => {
  await addFile("a");
  const [one] = found("a", "deleted-meanwhile");
  const audio = [{ language: "en", codec: "AC-3", channels: 6, title: null, atmos: true }];
  const links = one!.links.map((item) => ({
    ...item,
    tracks: { audio, subtitles: [], hdr: null },
  }));
  await save.saveIdentified(store, [{ ...one!, links }], 9);
  expect(await read("files", "a")).toMatchObject({
    titleId: "t",
    fromNewerApp: "kept",
    updatedAt: 9,
    audio,
  });
  expect(await read("files", "deleted-meanwhile")).toBeUndefined();
  expect(await fileEntry("a")).toMatchObject({
    titleId: "t",
    needsReview: true,
    path: "a.mkv",
    audio: ["en 5.1 Atmos"],
    subtitles: [],
  });
  expect(unpackTitle(await titleEntry("t"))).toMatchObject({ name: "The Matrix", tmdb: "m603" });
});

test("a correction is never overwritten, by identification or by its title's refresh", async () => {
  await addFile("a");
  await save.saveIdentified(store, found("a"));
  const mine = titleSchema.parse({ ...title, name: "Mine", tmdb: null, source: "user" });
  await save.correctFiles(
    store,
    ["a"],
    { titleId: "mine", newTitle: mine, episodes: null },
    () => ({
      role: "trailer",
    }),
  );
  await save.saveIdentified(store, found("a"));
  expect(await read("files", "a")).toMatchObject({
    titleId: "mine", role: "trailer", identifiedBy: "user", needsReview: false, reviewReason: null,
  }); // prettier-ignore
  expect(await fileEntry("a")).toMatchObject({ titleId: "mine", needsReview: false });
});

test("an index entry that lost its identification gets it back", async () => {
  await addFile("a");
  await save.saveIdentified(store, found("a"));
  await setDoc(ref("index", shardOf("a")), { files: {} });
  await save.saveIdentified(store, found("a"));
  expect(await fileEntry("a")).toMatchObject({ titleId: "t", needsReview: true });
});

test("a title edited on another device is not replaced", async () => {
  await addFile("a");
  await setDoc(ref("titles", "t"), { ...title, name: "Edited" });
  await save.saveIdentified(store, found("a"));
  expect(await read("titles", "t")).toMatchObject({ name: "Edited" });
});

test("more files than fit in one transaction are all saved", async () => {
  const ids = Array.from({ length: 230 }, (_, i) => `f${i}`);
  await Promise.all(ids.map((id) => addFile(id)));
  await save.saveIdentified(store, found(...ids));
  expect(await fileEntry("f229")).toMatchObject({ titleId: "t" });
  expect(await fileEntry("f0")).toMatchObject({ titleId: "t" });
});

test("a title without files goes away, unless a profile has marked it", async () => {
  await addFile("a");
  await save.saveIdentified(store, found("a"));
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  await setDoc(ref("profiles", "p", "items", "title_t"), { wishlistAt: 1, updatedAt: 1 });
  await save.removeIfUnused(store, "t");
  expect(await read("titles", "t")).toBeDefined();
  await setDoc(ref("profiles", "p", "items", "title_other"), { updatedAt: 1 });
  await env.withSecurityRulesDisabled((admin) =>
    admin
      .firestore()
      .doc(libraryPath(uid, "profiles", "p", "items", "title_t"))
      .delete(),
  );
  await save.removeIfUnused(store, "t");
  expect(await read("titles", "t")).toBeUndefined();
  expect(await titleEntry("t")).toBeUndefined();
  expect(await fileEntry("a")).toBeDefined();
});

test("a still image is saved with its flag", async () => {
  await addFile("a");
  const jpegBase64 = Buffer.from("picture").toString("base64");
  await save.saveStills(store, [{ fileId: "a", width: 4, height: 3, jpegBase64 }]);
  const saved = await read("thumbnails", "a");
  expect(saved).toMatchObject({ mime: "image/jpeg", width: 4, height: 3 });
  expect(Buffer.from(saved!.image.toUint8Array()).toString()).toBe("picture");
  expect(await fileEntry("a")).toMatchObject({ hasThumbnail: true });
});

test("only old TMDB content is refreshed, and removed when TMDB no longer has it", async () => {
  await addFile("a");
  await save.saveIdentified(store, found("a"));
  expect(await save.titlesToRefresh(store, 10, 0, 4)).toEqual([]);
  expect(await save.titlesToRefresh(store, 10, 0, 6)).toMatchObject([
    { id: "t", tmdb: { id: 603 } },
  ]);
  const details: TitleDetails = {
    ref: { type: "movie", id: 603 },
    name: "The Matrix", originalName: null, englishName: null, listedName: null, language: "en", year: 1999, genres: ["Action"],
    overview: "New", minimumAge: 17, ratingLabel: "R", posterPath: "/new.jpg", seasons: [], names: [], runtimeMinutes: null, episodeCounts: new Map(),
  }; // prettier-ignore
  await save.saveRefreshed(store, [{ id: "t", tvdb: null, details, episodes: null }], 6);
  expect(await save.titlesToRefresh(store, 10, 0, 7)).toEqual([]);
  expect(unpackTitle(await titleEntry("t"))).toMatchObject({ posterPath: "/new.jpg", year: 1999 });
  await save.saveRefreshed(store, [{ id: "t", tvdb: null, details: null, episodes: null }], 8);
  expect(await read("titles", "t")).toMatchObject({
    name: "The Matrix",
    tmdb: null,
    overview: null,
  });
});

test("a show that only TVmaze has is refreshed too, and keeps its files and corrections", async () => {
  await addFile("a");
  await save.saveIdentified(store, found("a"));
  const show: TitleDetails = {
    ref: null, tvmaze: { id: 526, posterPath: "1/2.jpg" }, name: "Shtisel", originalName: null, englishName: null, listedName: null,
    language: "he", year: 2013, genres: [], overview: null, minimumAge: null, ratingLabel: null, posterPath: null,
    seasons: [1], names: [], runtimeMinutes: null, episodeCounts: new Map(),
  }; // prettier-ignore
  const before = await read("files", "a");
  await save.saveRefreshed(store, [{ id: "t", tvdb: null, details: show, episodes: [] }], 6);
  expect(await read("files", "a")).toEqual(before);
  expect(unpackTitle(await titleEntry("t"))).toMatchObject({ tvmaze: 526, posterPath: "1/2.jpg" });
  expect(await save.titlesToRefresh(store, 10, 0, 7)).toEqual([]);
  const later = 6 + 31 * 24 * 3600 * 1000;
  expect(await save.titlesToRefresh(store, 10, 0, later)).toMatchObject([
    { id: "t", tmdb: null, tvmaze: { id: 526 } },
  ]);
});

test("ratings by hand are saved with the index, survive a refresh and can be undone", async () => {
  const pg = { ...title, minimumAge: 13, ratingLabel: "PG-13", fromNewerApp: "kept" };
  await setDoc(ref("titles", "t"), pg);
  await setDoc(ref("titles", "u"), { ...pg, tmdb: null, minimumAge: null, ratingLabel: null });

  const before = await save.saveRatings(store, ["t", "u", "gone"], (each) => ratedByHand(each, 7));
  expect([...before.keys()]).toEqual(["t", "u"]);
  expect(await read("titles", "t")).toMatchObject({ minimumAge: 7, fromNewerApp: "kept" });
  expect(await read("titles", "gone")).toBeUndefined();
  for (const id of ["t", "u"])
    expect(unpackTitle(await titleEntry(id))).toMatchObject({ minimumAge: 7 });

  // Back to TMDB: the title is fetched again, and nothing else of it is lost.
  await setDoc(ref("titles", "t"), { tmdb: { refreshAt: 5000 } }, { merge: true });
  expect(await save.titlesToRefresh(store, 10, 0, 100)).toEqual([]);
  await save.saveRatings(store, ["t"], ratedByTmdb);
  expect((await read("titles", "t"))!.tmdb).toEqual({ ...title.tmdb, refreshAt: 0 });
  expect(await save.titlesToRefresh(store, 10, 0, 100)).toMatchObject([{ id: "t" }]);

  await save.saveRatings(store, ["t", "u"], (each, id) => before.get(id) ?? each);
  expect(await read("titles", "t")).toMatchObject({ minimumAge: 13, ratingLabel: "PG-13" });
  expect(unpackTitle(await titleEntry("u"))).toMatchObject({ minimumAge: null });
});

test("another country for the ratings makes every older title due once", async () => {
  const tmdb = { ...title.tmdb!, fetchedAt: 50, refreshAt: 5000 };
  await setDoc(ref("titles", "t"), { ...title, tmdb });
  expect(await save.titlesToRefresh(store, 10, 0, 100)).toEqual([]);
  expect(await save.titlesToRefresh(store, 10, 60, 100)).toMatchObject([{ id: "t" }]);
  // Fetched since, or chosen on a device whose clock is ahead.
  await setDoc(ref("titles", "t"), { ...title, tmdb: { ...tmdb, fetchedAt: 100 } });
  expect(await save.titlesToRefresh(store, 10, 60, 100)).toEqual([]);
  expect(await save.titlesToRefresh(store, 10, 200, 100)).toEqual([]);
});

test("the episodes in short and the movies of a film series are saved with a title", async () => {
  await addFile("a");
  const episode = (n: number, airDate: string | null) => ({
    season: 1, episode: n, name: null, airDate, overview: null, runtimeMinutes: null,
  }); // prettier-ignore
  const now = Date.parse("2026-12-23T12:00:00Z");
  const parts = [{ id: 603, name: "The Matrix", date: "1999-03-31", posterPath: null }];
  const [one] = found("a");
  await save.saveIdentified(
    store,
    [
      {
        ...one!,
        newTitle: titleSchema.parse({ ...title, kind: "series" }),
        episodes: [{ ...episode(1, "2020-01-01"), name: "The Mill" }, episode(2, "2027-01-01")],
        films: { id: 2344, list: { fetchedAt: 5000, parts } },
      },
    ],
    now,
  );
  expect((await read("titles", "t"))!.outline).toEqual(["1x1", "1x2 2027-01-01"]);
  expect(unpackTitle(await titleEntry("t")).outline).toEqual(["1x1", "1x2 2027-01-01"]);
  expect(unpackTitle(await titleEntry("t")).episodeNames).toEqual(["1x1 The Mill"]);
  const films = async () => (await read("index", shardOf("2344")))!.films;
  expect(unpackFilms((await films())["2344"])).toEqual({ fetchedAt: 5000, parts });

  const details = { ...title, ref: null, tvmaze: { id: 1, posterPath: null }, isEnded: true };
  await save.saveRefreshed(
    store,
    [
      {
        id: "t",
        tvdb: null,
        details: details as unknown as TitleDetails,
        episodes: [episode(1, null)],
      },
    ],
    now,
  );
  expect(unpackTitle(await titleEntry("t")).outline).toEqual(["1x1"]);
  await save.saveFilms(store, new Map([[2344, null]]));
  expect(await films()).toEqual({});
});

test("what OMDb says is only in the index, with what the title lacks by then", async () => {
  const save603 = (id: string, fields: object) =>
    setDoc(ref("titles", id), titleSchema.parse({ ...title, ...fields }));
  await save603("t", { overview: "Own." });
  await save603("hand", ratedByHand(title, null));
  const answer: OmdbAnswer = {
    imdb: 8.7, votes: 5, rottenTomatoes: 83, metacritic: 73, awards: "1 win", boxOffice: 9, rated: "R", genres: ["Drama"],
    plot: "Other.", directors: [], actors: [], posterPath: "imdb:a.jpg",
  }; // prettier-ignore
  const one = { of: "m603", checkedAt: 5000, imdbId: "tt0133093", answer };
  const before = await read("titles", "t");
  await save.saveOmdb(
    store,
    new Map([
      ["t", one],
      ["hand", one],
      ["removed", one],
    ]),
  );
  const entry = async (id: string) => (await read("index", shardOf(id)))?.omdb?.[id] as string;
  expect(unpackOmdb(await entry("t"))).toMatchObject({
    imdb: 8.7, plot: null, posterPath: null, ratingLabel: "R", genres: ["Drama"], checkedAt: 5000,
  }); // prettier-ignore
  expect(unpackOmdb(await entry("hand"))).toMatchObject({ ratingLabel: null, plot: "Other." });
  expect(await entry("removed")).toBeUndefined();
  expect(await read("titles", "t")).toEqual(before);
  await save.saveOmdb(store, new Map([["t", null]]));
  expect(await entry("t")).toBeUndefined();
});

test("whether songs are on an album is only in the index, by a folder with any name", async () => {
  const key = "r/Ada.Reed/2018 - Winter (100%) `[Live]`".toLowerCase();
  const check = { of: "x", checkedAt: 5000, result: "fits" as const, releaseGroup: null, year: 2018, misfits: ["t"] }; // prettier-ignore
  const albums = async () => (await read("index", shardOf(key)))?.albums as Record<string, string>;
  await save.saveAlbums(store, new Map([[key, check]]));
  expect(unpackAlbumCheck((await albums())[key]!)).toEqual(check);
  await save.saveAlbums(store, new Map([[key, null]]));
  expect(await albums()).toEqual({});
});

test("trailers in YouTube are only in the index, and one that does not play is remembered", async () => {
  const [a, b] = ["a".repeat(11), "b".repeat(11)];
  const facts = { of: "m603", checkedAt: 5000, ids: [a, b], isFromSearch: false, searchedAt: 0, broken: [] }; // prettier-ignore
  const entry = async () => {
    const packed = (await read("index", shardOf("t")))?.trailers?.t as string | undefined;
    return packed && unpackTrailers(packed);
  };
  await save.saveTrailers(store, new Map([["t", facts]]));
  expect(await entry()).toEqual(facts);
  await save.saveBrokenTrailers(store, "t", [a]);
  expect(await entry()).toEqual({ ...facts, ids: [b], broken: [a] });
  await save.saveBrokenTrailers(store, "t", [b]);
  expect(await entry()).toEqual({ ...facts, ids: [], checkedAt: 0, broken: [a, b] });
  await save.saveTrailers(store, new Map([["t", null]]));
  expect(await entry()).toBeUndefined();
  await save.saveBrokenTrailers(store, "t", [a]);
  expect(await entry()).toBeUndefined();
});

test("numbers found by an episode's title are saved, but never over a person's", async () => {
  const episode = { titleId: "t", type: "episode", identifiedBy: "claude", confidence: 0.5 };
  const review = { ...episode, needsReview: true };
  await addFile("a", { ...review, reviewReason: "no-number" });
  await addFile("b", { ...review, reviewReason: "several" });
  await addFile("mine", { ...episode, identifiedBy: "user" });
  await addFile("moved", { ...episode, titleId: "other" });
  const number = { titleId: "t", season: 2, episode: 4 };
  await save.saveNumbers(
    store,
    ["a", "b", "mine", "moved"].map((fileId) => ({ fileId, ...number })),
    new Map(),
    9,
  );
  expect(await read("files", "a")).toMatchObject({
    season: 2, episode: 4, confidence: 0.9, needsReview: false, reviewReason: null, fromNewerApp: "kept",
  }); // prettier-ignore
  expect(await fileEntry("a")).toMatchObject({ season: 2, episode: 4, needsReview: false });
  expect(await fileEntry("b")).toMatchObject({ season: 2, needsReview: true, reviewReason: "several" }); // prettier-ignore
  expect((await read("files", "mine"))!.season).toBeUndefined();
  expect((await read("files", "moved"))!.season).toBeUndefined();
  // The index of an older app does not say that a person decided it.
  expect(await fileEntry("mine")).toMatchObject({ isByHand: true });
  expect(await save.readEpisodes(store, "nothing")).toEqual([]);
});

test("a video that a person confirmed only gets more episodes, and its mark counts for all", async () => {
  const own = { titleId: "t", type: "episode", identifiedBy: "user", confidence: 1, season: 1 };
  await addFile("pair", { ...own, episode: 2 });
  await addFile("decided", { ...own, episode: 5 });
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  await setDoc(ref("profiles", "p", "items", "title_t"), {
    watched: { s1e2: 5, "f:pair": 5 }, updatedAt: 1,
  }); // prettier-ignore
  const files = new Map(
    await Promise.all(
      ["pair", "decided"].map(
        async (id) => [id, entryOf(fileSchema.parse(await read("files", id)))] as const,
      ),
    ),
  );
  const number = { titleId: "t", season: 1, episode: 1, episodeEnd: 2, isAddition: true };
  await save.saveNumbers(
    store,
    ["pair", "decided"].map((fileId) => ({ fileId, ...number })),
    files,
    9,
  );
  expect(await read("files", "pair")).toMatchObject({
    episode: 1, episodeEnd: 2, identifiedBy: "user", confidence: 1,
  }); // prettier-ignore
  expect(await fileEntry("pair")).toMatchObject({ episode: 1, episodeEnd: 2, isByHand: true, needsReview: false }); // prettier-ignore
  expect(await read("files", "decided")).toMatchObject({ episode: 5 });
  const { watched } = (await read("profiles", "p", "items", "title_t"))!;
  expect(watched).toEqual({ s1e1: 5, s1e2: 5, "f:pair": 5 });
});

test("two videos change places by their names, with their marks, and go to the review", async () => {
  const own = { titleId: "t", type: "episode", identifiedBy: "claude", confidence: 0.8, season: 1 };
  await addFile("a", { ...own, episode: 1 });
  await addFile("b", { ...own, episode: 2, needsReview: true, reviewReason: "several" });
  await addFile("c", { ...own, episode: 3 });
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  await setDoc(ref("profiles", "p", "items", "title_t"), {
    watched: { s1e1: 5, "f:a": 5, s1e3: 7, "f:c": 7 }, favoriteAt: 2, updatedAt: 1,
    favoriteEpisodes: { s1e1: 4, s1e3: 4 },
    stopped: { "f:b": { fileId: "b", seconds: 700, durationSeconds: 1200, at: 6 } },
  }); // prettier-ignore
  const files = new Map(
    await Promise.all(
      ["a", "b", "c"].map(
        async (id) => [id, entryOf(fileSchema.parse(await read("files", id)))] as const,
      ),
    ),
  );
  const at = (fileId: string, episode: number, reason: "other-number" | "other-name") => ({
    fileId, titleId: "t", season: 1, episode, reason,
  }); // prettier-ignore
  await save.saveNumbers(
    store,
    [at("a", 2, "other-number"), at("b", 1, "other-number"), at("c", 3, "other-name")],
    files,
    9,
  );
  expect(await fileEntry("a")).toMatchObject({ episode: 2, needsReview: true, reviewReason: "other-number" }); // prettier-ignore
  // A doubt about the series itself is more important.
  expect(await fileEntry("b")).toMatchObject({ episode: 1, reviewReason: "several" });
  expect(await fileEntry("c")).toMatchObject({ episode: 3, reviewReason: "other-name" });
  expect(await read("files", "c")).toMatchObject({ confidence: 0.8 });
  const item = (await read("profiles", "p", "items", "title_t"))!;
  expect(item.watched).toEqual({ s1e2: 5, "f:a": 5, s1e3: 7, "f:c": 7 });
  expect(item).toMatchObject({ favoriteAt: 2, updatedAt: 9 });
  expect(item.favoriteEpisodes).toEqual({ s1e2: 4, s1e3: 4 });
  // Nothing of it moved, so it stays.
  expect(item.stopped).toMatchObject({ "f:b": { seconds: 700 } });
});

test("a video that was watched stays so when it gets its number", async () => {
  const episode = { titleId: "t", type: "episode", identifiedBy: "claude", confidence: 0.5 };
  for (const id of ["seen", "copy", "marked", "new"]) await addFile(id, episode);
  // Claude's number was a guess, and an old app removed the mark of one of them.
  await addFile("guessed", { ...episode, season: 7, episode: 1 });
  await addFile("unmarked", { ...episode, season: 7, episode: 2 });
  await addFile("mine", { ...episode, identifiedBy: "user" });
  for (const id of ["p", "q", "r"])
    await setDoc(ref("profiles", id), { name: id, createdAt: 1, updatedAt: 1 });
  const watched = {
    "f:seen": 5, "f:copy": 6, "f:marked": 7, s1e2: 3, "f:guessed": 8, s7e1: 8, "f:unmarked": 4, "f:mine": 4,
  }; // prettier-ignore
  const item = { favoriteAt: 2, watched, updatedAt: 1, fromNewerApp: "kept" };
  await setDoc(ref("profiles", "p", "items", "title_t"), item);
  await setDoc(ref("profiles", "q", "items", "title_t"), { watched: { "f:new": 9 }, updatedAt: 1 });
  const at = (fileId: string, number: number) => ({
    fileId,
    titleId: "t",
    season: 1,
    episode: number,
  });
  await save.saveNumbers(
    store,
    [at("seen", 1), at("copy", 1), at("marked", 2), at("new", 3), at("guessed", 4), at("unmarked", 5), at("mine", 6)],
    new Map(),
    20,
  ); // prettier-ignore

  const saved = (await read("profiles", "p", "items", "title_t"))!;
  expect(saved).toMatchObject({ favoriteAt: 2, updatedAt: 20, fromNewerApp: "kept" });
  expect(saved.syncedAt).toBeDefined();
  // No video is the episode of the wrong guess any more.
  const { s7e1: _, ...kept } = watched;
  expect(saved.watched).toEqual({ ...kept, s1e1: 6, s1e4: 8 });
  const other = (await read("profiles", "q", "items", "title_t"))!;
  expect(other.watched).toEqual({ "f:new": 9, s1e3: 9 });
  expect(await read("profiles", "r", "items", "title_t")).toBeUndefined();
});

test("the dates and sizes of files are added to the index, and nothing else changes", async () => {
  const day = 86_400_000;
  // These are in one index record.
  const [a, b, gone, other] = ["d7", "d27", "d56", "d85"] as const;
  const shard = shardOf(a);
  await addFile(a);
  const before = await read("files", a);
  const old = JSON.stringify(["r", "a.mkv", 1, "t"]);
  const newer = JSON.stringify(["r", "b.mkv", 1, ...Array<null>(14).fill(null), 5, 7]);
  await setDoc(ref("index", shard), {
    files: { [a]: old, [b]: newer, [other]: old },
    titles: { t: "[1]" },
  });
  const listed = new Map([a, b, gone].map((id) => [id, { modifiedAt: day, size: 9 }]));
  await fileWriter(store.db, uid).saveListed(shard, listed);
  const { files, titles, updatedAt } = (await read("index", shard))!;
  expect(unpackFile(files[a])).toEqual({ ...unpackFile(old), modifiedAt: day, size: 9 });
  expect({ ...files, [a]: old }).toEqual({ [a]: old, [b]: newer, [other]: old });
  expect(titles).toEqual({ t: "[1]" });
  expect(updatedAt).toBeDefined();
  expect(await read("files", a)).toEqual(before);
});

test("songs are added to music videos once, and what another PC found stays", async () => {
  const base = { kind: "music-video", name: "Paper Boats", performer: "The Lanterns", source: "claude", createdAt: 1, updatedAt: 1, fromNewerApp: "kept" }; // prettier-ignore
  await setDoc(ref("titles", "a"), base);
  await setDoc(ref("titles", "b"), { ...base, song: { lookedAt: 1, album: { name: "First" } } });
  const about = { name: "Harbor", text: null, page: null };
  const details = { ...noSong(5), overview: "About it" };
  details.song.album = { ...about, released: "1985" };
  await save.saveSongs(store, new Map(["a", "b", "gone"].map((id) => [id, details])), 5);
  expect(await read("titles", "a")).toMatchObject({
    overview: "About it", fromNewerApp: "kept", song: { album: { name: "Harbor" }, lookedAt: 5 },
  }); // prettier-ignore
  expect(unpackTitle(await titleEntry("a")).album).toBe("Harbor");
  expect(unpackTitle(await titleEntry("b")).album).toBe("First");
  expect(await read("titles", "gone")).toBeUndefined();
});

test("a cover is added to a song, and nothing else changes", async () => {
  const cover = { of: "album" as const, releaseGroup: "11111111-1111-4111-8111-111111111111" };
  const other = { ...cover, releaseGroup: "22222222-2222-4222-8222-222222222222" };
  const base = { kind: "music-video", name: "Mine", performer: "The Lanterns", year: 1999, userFields: ["name", "year"], source: "user", createdAt: 1, updatedAt: 1, fromNewerApp: "kept" }; // prettier-ignore
  const song = { lookedAt: 1, album: { name: "Harbor", released: "1985" }, fromNewerApp: "kept" };
  await setDoc(ref("titles", "a"), { ...base, song });
  await setDoc(ref("titles", "b"), { ...base, song: { ...song, cover: other } });
  await setDoc(ref("titles", "c"), base);
  expect([...(await save.readSongs(store, ["a", "b", "c", "gone"])).keys()]).toEqual(["a", "b"]);
  await save.saveCovers(store, new Map(["a", "b", "c", "gone"].map((id) => [id, cover])), 5);
  expect(await read("titles", "a")).toMatchObject({
    ...base,
    updatedAt: 5,
    song: { ...song, cover },
  });
  expect(unpackTitle(await titleEntry("a"))).toMatchObject({ name: "Mine", year: 1999, posterPath: `album:${cover.releaseGroup}`, albumYear: 1985 }); // prettier-ignore
  expect(unpackTitle(await titleEntry("b")).posterPath).toBe(`album:${other.releaseGroup}`);
  expect((await read("titles", "c"))!.song).toBeUndefined();
});

const short = (name: string, fields: object = {}) =>
  titleSchema.parse({
    kind: "short",
    name,
    source: "claude",
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  });
const otters = titleSchema.parse({
  kind: "series", isWeb: true, name: "Told by Otters", source: "claude", createdAt: 1, updatedAt: 1,
}); // prettier-ignore
const group = (moves: Record<string, string>) => ({
  titleId: "otters",
  newTitle: otters,
  episodes: null,
  from: new Map(Object.entries(moves)),
  emptied: new Set(Object.values(moves)),
  links: Object.keys(moves).map((fileId) => ({
    fileId,
    link: { ...link, titleId: "otters", type: "episode" as const, needsReview: false, reviewReason: null },
  })),
}); // prettier-ignore

test("grouped videos leave their pages, and what was watched and starred comes along", async () => {
  await addFile("a", { titleId: "sa", type: "short", identifiedBy: "claude" });
  await addFile("b", { titleId: "sb", type: "short", identifiedBy: "claude" });
  for (const id of ["sa", "sb"]) await setDoc(ref("titles", id), short(id));
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  const old = { favoriteAt: 5, watched: { main: 7 }, updatedAt: 1 };
  await setDoc(ref("profiles", "p", "items", "title_sa"), old);
  await save.saveGrouped(store, group({ a: "sa", b: "sb" }), 9);

  expect(await read("files", "a")).toMatchObject({ titleId: "otters", type: "episode" });
  expect(await fileEntry("b")).toMatchObject({ titleId: "otters" });
  expect(unpackTitle(await titleEntry("otters"))).toMatchObject({ isWeb: true });
  expect([await read("titles", "sa"), await titleEntry("sa")]).toEqual([undefined, undefined]);
  expect(await read("profiles", "p", "items", "title_otters")).toMatchObject({
    favoriteAt: 5,
    watched: { "f:a": 7 },
  });
  expect(await read("profiles", "p", "items", "title_sa")).toMatchObject({
    favoriteAt: null,
    watched: {},
  });
});

test("grouping leaves alone what a person decided", async () => {
  await addFile("mine", { titleId: "s1", type: "short", identifiedBy: "user" });
  await addFile("rated", { titleId: "s2", type: "short", identifiedBy: "claude" });
  await addFile("hidden", { titleId: "s3", type: "short", identifiedBy: "claude" });
  await addFile("elsewhere", { titleId: "s5", type: "short", identifiedBy: "claude" });
  await setDoc(ref("titles", "s1"), short("1"));
  await setDoc(ref("titles", "s2"), short("2", { userFields: ["minimumAge"] }));
  await setDoc(ref("titles", "s3"), short("3"));
  await setDoc(ref("titles", "s4"), short("4"));
  const limits = { alwaysHide: [{ type: "title", id: "s3" }] };
  await setDoc(ref("profiles", "p"), { name: "P", limits, createdAt: 1, updatedAt: 1 });
  await save.saveGrouped(store, group({ mine: "s1", rated: "s2", hidden: "s3", elsewhere: "s4" }));
  const titles = ["mine", "rated", "hidden", "elsewhere"].map((id) => read("files", id));
  expect((await Promise.all(titles)).map((data) => data!.titleId)).toEqual(["s1", "s2", "s3", "s5"]);
  expect(await read("titles", "otters")).toBeUndefined();
  expect(await read("titles", "s4")).toBeDefined();
}); // prettier-ignore

test("a group over several transactions is moved whole", async () => {
  const ids = Array.from({ length: 70 }, (_, i) => `v${i}`);
  await Promise.all(
    ids.flatMap((id) => [
      addFile(id, { titleId: `s-${id}`, type: "short", identifiedBy: "claude" }),
      setDoc(ref("titles", `s-${id}`), short(id)),
    ]),
  );
  await save.saveGrouped(store, group(Object.fromEntries(ids.map((id) => [id, `s-${id}`]))));
  expect(await fileEntry("v69")).toMatchObject({ titleId: "otters" });
  expect(await read("titles", "s-v69")).toBeUndefined();
});

test("a person moves a series to the web and back, and Claude cannot undo it", async () => {
  await setDoc(ref("titles", "s"), titleSchema.parse({ ...title, kind: "series" }));
  await save.setWebSeries(store, ["s"], true, "claude");
  expect(unpackTitle(await titleEntry("s"))).toMatchObject({ isWeb: true });
  await save.setWebSeries(store, ["s"], false, "user");
  await save.setWebSeries(store, ["s"], true, "claude");
  expect(await read("titles", "s")).toMatchObject({ isWeb: false, userFields: ["isWeb"] });
  expect(unpackTitle(await titleEntry("s"))).toMatchObject({ isWeb: false });
});

test("a movie becomes a concert, and Claude changes nothing that a person decided", async () => {
  const entry = async () => unpackTitle(await titleEntry("m"));
  const set = (performer: string | null, isConcert: boolean, by: "user" | "claude") =>
    save.placeMovies(store, new Map([["m", { place: isConcert ? "concerts" : "movies", performer }]]), by);
  const movie = { ...title, kind: "movie", performer: null, userFields: ["minimumAge"], minimumAge: 7 };
  await setDoc(ref("titles", "m"), titleSchema.parse(movie));
  await setDoc(ref("titles", "s"), titleSchema.parse({ ...title, kind: "series" }));
  await save.placeMovies(store, new Map([["s", { place: "concerts", performer: "X" }]]), "claude");
  expect(await read("titles", "s")).toMatchObject({ isConcert: false });
  await set("The Lanterns", true, "claude");
  expect(await entry()).toMatchObject({ isConcert: true, performer: "The Lanterns", minimumAge: 7 });
  await set(null, false, "user");
  await set("Someone", true, "claude");
  expect(await read("titles", "m")).toMatchObject({
    isConcert: false,
    performer: "The Lanterns",
    userFields: ["minimumAge", "isConcert", "isMusical"],
  });
  expect(await entry()).toMatchObject({ isConcert: false });
  await set("Ada Reed", true, "user");
  expect(await entry()).toMatchObject({ isConcert: true, performer: "Ada Reed" });
}); // prettier-ignore

test("a concert that a person moved gets a performer, and keeps the one it has", async () => {
  const add = (id: string, fields: object) =>
    setDoc(ref("titles", id), titleSchema.parse({ ...title, kind: "movie", performer: null, ...fields }));
  const userFields = ["isConcert", "isMusical"];
  await add("c", { isConcert: true, userFields });
  await add("known", { isConcert: true, performer: "Ada Reed" });
  await add("film", { isConcert: false });
  await save.savePerformers(store, new Map(["c", "known", "film", "gone"].map((id) => [id, "The Lanterns"])), 9);
  expect(await read("titles", "c")).toMatchObject({ performer: "The Lanterns", isConcert: true, userFields, updatedAt: 9 });
  expect(unpackTitle(await titleEntry("c"))).toMatchObject({ performer: "The Lanterns", isConcert: true });
  expect(await read("titles", "known")).toMatchObject({ performer: "Ada Reed" });
  expect(unpackTitle(await titleEntry("known"))).toMatchObject({ performer: "Ada Reed" });
  expect(await read("titles", "film")).toMatchObject({ performer: null });
  expect(await read("titles", "gone")).toBeUndefined();
}); // prettier-ignore

test("a concert becomes a staged musical, unless a person decided", async () => {
  const entry = async () => unpackTitle(await titleEntry("c"));
  const place = (id: string, where: "movies" | "concerts" | "musicals", by: "user" | "claude") =>
    save.placeMovies(store, new Map([[id, { place: where, performer: null }]]), by);
  const concert = { ...title, kind: "movie", performer: "Ada Reed", isConcert: true, userFields: [] };
  await setDoc(ref("titles", "c"), titleSchema.parse(concert));
  // Moved to the concerts by a person, by an app that had no staged musicals.
  await setDoc(ref("titles", "u"), titleSchema.parse({ ...concert, userFields: ["isConcert"] }));
  await place("c", "musicals", "claude");
  await place("u", "musicals", "claude");
  expect(await read("titles", "c")).toMatchObject({ isConcert: false, isMusical: true, userFields: [] });
  expect(await entry()).toMatchObject({ isConcert: false, isMusical: true });
  expect(await read("titles", "u")).toMatchObject({ isConcert: true, isMusical: false });
  await place("c", "concerts", "user");
  await place("c", "musicals", "claude");
  expect(await entry()).toMatchObject({ isConcert: true, isMusical: false, performer: "Ada Reed" });
}); // prettier-ignore

test("marks follow a video that a person puts into a series", async () => {
  await addFile("a", { titleId: "sa", type: "short" });
  await setDoc(ref("titles", "sa"), short("A"));
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  const stop = { fileId: "a", seconds: 900, durationSeconds: 1800, at: 8 };
  await setDoc(ref("profiles", "p", "items", "title_sa"), { watched: { main: 7 }, stopped: { main: stop }, updatedAt: 1 });
  await save.correctFiles(store, ["a"], { titleId: "otters", newTitle: otters, episodes: null }, () => ({
    type: "episode",
  }));
  await save.takeMarksAlong(store, ["a"], new Map([["a", "sa"]]));
  expect(await read("profiles", "p", "items", "title_otters")).toMatchObject({ watched: { "f:a": 7 }, stopped: { "f:a": stop } });
  // A favorite alone clears nothing that the series has.
  await setDoc(ref("profiles", "p", "items", "title_sa"), { favoriteAt: 9, rating: 10, updatedAt: 1 });
  await save.takeMarksAlong(store, ["a"], new Map([["a", "sa"]]));
  expect(await read("profiles", "p", "items", "title_otters")).toMatchObject({ favoriteAt: 9, rating: 10, watched: { "f:a": 7 }, stopped: { "f:a": stop } });
  // Emptied, so nothing keeps the old title.
  await save.removeIfUnused(store, "sa");
  expect(await read("titles", "sa")).toBeUndefined();
}); // prettier-ignore

test("a list from YouTube is saved, refreshed with one write, and removed", async () => {
  const content = (id: string, ...names: string[]) => ({
    id, name: "Reviews", channel: "Lantern", isOfficial: true, isWhole: true,
    videos: names.map((name, i) => ({ id: `v${i}`, name, date: "2015-03-24" })),
  }); // prettier-ignore
  await setDoc(ref("titles", "w"), titleSchema.parse({ ...title, kind: "series", isWeb: true }));
  await save.saveYoutube(store, "w", { content: content("PL1", "A") }, "app", 1);
  expect(await read("youtube", "w")).toMatchObject({ id: "PL1", fetchedAt: 1 });
  expect(unpackTitle(await titleEntry("w"))).toMatchObject({ youtube: "PL1", isWeb: true });
  const week = 7 * 24 * 3600 * 1000;
  expect(await save.youtubeToRefresh(store, 10, week)).toEqual([]);
  expect(await save.youtubeToRefresh(store, 10, week + 1)).toEqual([
    { titleId: "w", listId: "PL1", fetchedAt: 1 },
  ]);
  const before = await read("titles", "w");
  await save.saveYoutube(store, "w", { content: content("PL1", "A", "B") }, "app", 9);
  expect((await read("youtube", "w"))!.videos).toHaveLength(2);
  expect(await read("titles", "w")).toEqual(before);

  // What a person chose stays.
  await save.saveYoutube(store, "w", { content: content("PL2", "C") }, "user");
  await save.saveYoutube(store, "w", { content: content("PL1", "A") }, "app");
  await save.saveYoutube(store, "w", { content: null, videos: 4 }, "app");
  expect(await read("youtube", "w")).toMatchObject({ id: "PL2" });
  await save.saveYoutube(store, "w", { content: null, videos: 0 }, "user");
  expect(await read("youtube", "w")).toBeUndefined();
  expect(unpackTitle(await titleEntry("w")).youtube).toBe("");

  // Gone from YouTube: nothing is left, and it is looked for again.
  await save.saveYoutube(store, "w", { content: content("PL2", "C") }, "user");
  await save.saveYoutube(store, "w", "gone", "app");
  expect(await read("youtube", "w")).toBeUndefined();
  expect(await read("titles", "w")).toMatchObject({ youtube: null, userFields: [] });
  await save.saveYoutube(store, "missing", { content: content("PL1", "A") }, "app");
  expect(await read("youtube", "missing")).toBeUndefined();
});

test("English names are shown first, and names that a person typed stay", async () => {
  const series = (name: string, fields: object = {}) =>
    titleSchema.parse({
      kind: "series", name, englishName: "Ronja", language: "ja", source: "tmdb", createdAt: 1, updatedAt: 1, ...fields,
    }); // prettier-ignore
  await setDoc(ref("titles", "ronja"), {
    ...series("Sanzoku no Musume Ronja"),
    fromNewerApp: "kept",
  });
  await setDoc(ref("titles", "typed"), series("My Ronja", { userFields: ["name"] }));
  await setDoc(ref("titles", "right"), series("Ronja", { englishName: "Ronja" }));
  const names = {
    name: "Ronja the Robber's Daughter",
    originalName: "山賊の娘ローニャ",
    language: "ja",
  };
  const all = new Map(
    ["ronja", "typed", "right", "gone"].map((id) => [
      id,
      id === "right" ? { ...names, name: "Ronja" } : names,
    ]),
  );
  await save.saveNames(store, all, 9);
  const wanted = {
    name: "Ronja the Robber's Daughter",
    englishName: "Ronja the Robber's Daughter",
    listedName: "Sanzoku no Musume Ronja",
  };
  expect(await read("titles", "ronja")).toMatchObject({
    ...wanted,
    updatedAt: 9,
    fromNewerApp: "kept",
  });
  expect(unpackTitle(await titleEntry("ronja"))).toMatchObject({ ...wanted, englishName: null });
  for (const id of ["typed", "right"]) {
    expect(await read("titles", id)).toMatchObject({ updatedAt: 1 });
    expect(await titleEntry(id)).toBeUndefined();
  }
  // Another PC may look once more, and must not take the English name for the listed one.
  await save.saveNames(store, all, 10);
  expect(await read("titles", "ronja")).toMatchObject({ ...wanted, updatedAt: 9 });
});

test("a video that is certain now leaves its guessed title, which goes when it was the last", async () => {
  const guess = { type: "short", identifiedBy: "claude", needsReview: true, reviewReason: "unsure" };
  await addFile("a", { ...guess, titleId: "sa" });
  await addFile("b", { ...guess, titleId: "sb" });
  await addFile("copy", { ...guess, titleId: "sb" });
  await addFile("same", { ...guess, titleId: "otters" });
  for (const id of ["sa", "sb"]) await setDoc(ref("titles", id), short(id));
  await setDoc(ref("titles", "otters"), { ...otters, userFields: ["name"] });
  const sure = { ...link, titleId: "otters", type: "episode" as const, needsReview: false, reviewReason: null };
  const to = (fileId: string, from: string, ...siblings: string[]) => ({ fileId, link: sure, from, siblings });
  const changed = await save.saveRetried(
    store,
    [
      { titleId: "otters", newTitle: null, episodes: null, links: [to("a", "sa", "a"), to("b", "sb", "b", "copy"), to("same", "otters", "same")] },
      { titleId: "lost", newTitle: null, episodes: null, links: [to("copy", "sb", "b", "copy")] },
    ],
    9,
  );
  expect(changed).toEqual(new Set(["a", "b", "same"]));
  for (const id of changed) {
    expect(await read("files", id)).toMatchObject({ titleId: "otters", needsReview: false, fromNewerApp: "kept" });
    expect(await fileEntry(id)).toMatchObject({ titleId: "otters", needsReview: false });
  }
  expect([await read("titles", "sa"), await titleEntry("sa")]).toEqual([undefined, undefined]);
  // Its other copy is still there, because the title for that one is gone.
  expect(await read("titles", "sb")).toBeDefined();
  expect(await read("titles", "otters")).toMatchObject({ userFields: ["name"] });
}); // prettier-ignore

test("trying again leaves alone what a person decided, marked or watched", async () => {
  const guess = { type: "short", identifiedBy: "claude", needsReview: true };
  await addFile("confirmed", { ...guess, titleId: "s1", needsReview: false });
  await addFile("mine", { ...guess, titleId: "s2", identifiedBy: "user" });
  await addFile("renamed", { ...guess, titleId: "s3" });
  await addFile("starred", { ...guess, titleId: "s4" });
  await addFile("elsewhere", { ...guess, titleId: "s6" });
  for (const n of [1, 2, 4, 5]) await setDoc(ref("titles", `s${n}`), short(`${n}`));
  await setDoc(ref("titles", "s3"), short("3", { userFields: ["name"] }));
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  await setDoc(ref("profiles", "p", "items", "title_s4"), { favoriteAt: 5, updatedAt: 1 });
  const ids = ["confirmed", "mine", "renamed", "starred", "elsewhere"];
  const links = ids.map((fileId, i) => ({
    fileId, from: `s${i + 1}`, siblings: [fileId], link: { ...link, titleId: "otters", needsReview: false },
  }));
  const changed = await save.saveRetried(store, [{ titleId: "otters", newTitle: otters, episodes: null, links }]);
  expect(changed.size).toBe(0);
  const titles = await Promise.all(ids.map(async (id) => (await read("files", id))!.titleId));
  expect(titles).toEqual(["s1", "s2", "s3", "s4", "s6"]);
  expect(await read("titles", "otters")).toBeUndefined();
  expect(await read("titles", "s4")).toBeDefined();
}); // prettier-ignore

test("a title that is only on disc is added without files, and removed when no disc has it", async () => {
  const { removeUnusedTitles } = await import("../apps/ui/src/discs.ts");
  const one = { name: "One", airDate: "1990-01-01", overview: null, runtimeMinutes: null };
  const episodes = [{ season: 1, episode: 1, ...one }];
  await setDoc(ref("titles", "mine"), { ...title, name: "Mine" });
  await save.saveNewTitles(store, [
    { titleId: "t", newTitle: title, episodes: null },
    { titleId: "s", newTitle: titleSchema.parse({ ...title, kind: "series" }), episodes },
    { titleId: "mine", newTitle: title, episodes: null },
  ]);
  const entry = unpackTitle(await titleEntry("t"));
  expect(entry).toMatchObject({ name: "The Matrix", tmdb: "m603" });
  expect(unpackTitle(await titleEntry("s"))).toMatchObject({ outline: ["1x1"] });
  expect((await read("episodes", "s"))!.episodes).toHaveLength(1);
  expect(await read("titles", "mine")).toMatchObject({ name: "Mine" });

  const discTitle = { title: "m603", name: "The Matrix", year: 1999, posterPath: null };
  const disc = { match: { title: null, doubt: null } } as unknown as Disc;
  const holding = (titles: (typeof discTitle)[]) => ({
    discs: new Map([["1", disc]]),
    purchases: new Map(),
    answers: new Map([["1", titles]]),
  });
  const library = { titles: new Map([["t", entry]]), files: new Map() };
  const [before, after] = [holding([discTitle]), holding([])];
  await removeUnusedTitles(store, library, before, before);
  expect(await read("titles", "t")).toBeDefined();
  const file = { titleId: "t" } as FileEntry;
  await removeUnusedTitles(store, { ...library, files: new Map([["f", file]]) }, before, after);
  expect(await read("titles", "t")).toBeDefined();
  await removeUnusedTitles(store, library, before, after);
  expect(await read("titles", "t")).toBeUndefined();
  expect(await titleEntry("t")).toBeUndefined();
});

const listed = (season: number, number: number, name: string) => ({
  season, episode: number, name, airDate: null, overview: null, runtimeMinutes: null,
}); // prettier-ignore

/** "Tales" with two episodes in its list, and with a video that is not in it. */
async function addTales() {
  const tales = titleSchema.parse({
    ...title, kind: "series", isWeb: true, name: "Tales", tmdb: { type: "tv", id: 5, fetchedAt: 1, refreshAt: 5 }, outline: ["1x1-2"],
  }); // prettier-ignore
  await setDoc(ref("titles", "tales"), tales);
  const old = [listed(1, 1, "Kite"), listed(1, 2, "Harbor")];
  await setDoc(ref("episodes", "tales"), { episodes: old, updatedAt: 1 });
  const own = { titleId: "tales", type: "episode", identifiedBy: "claude" };
  await addFile("kite", { ...own, path: "Kite.mp4", season: 1, episode: 1 });
  await addFile("hand", { ...own, path: "x.mp4", season: 1, episode: 2, identifiedBy: "user" });
  await addFile("snow", { ...own, path: "Snow.mp4", needsReview: true, reviewReason: "no-number" });
  await setDoc(ref("profiles", "p"), { name: "P", createdAt: 1, updatedAt: 1 });
  return { all: ["kite", "hand", "snow"], counted: new Set(["kite", "hand", "snow"]) };
}

test("the list of TheTVDB replaces another one, and videos and marks stay with their episodes", async () => {
  const files = await addTales();
  const stop = (fileId: string) => ({ fileId, seconds: 700, durationSeconds: 1200, at: 2 });
  await setDoc(ref("profiles", "p", "items", "title_tales"), {
    favoriteAt: 3, watched: { s1e1: 4, "f:kite": 4, "f:snow": 6 }, stopped: { "f:hand": stop("hand"), s1e2: stop("hand") }, updatedAt: 1,
  }); // prettier-ignore
  const episodes = [listed(1, 1, "Harbor"), listed(1, 2, "Kite"), listed(1, 3, "Snow")];
  await save.saveTvdb(store, "tales", { id: 77, isGuess: true, episodes }, files, 9);

  expect(await read("episodes", "tales")).toMatchObject({ episodes });
  expect(await read("titles", "tales")).toMatchObject({
    tvdb: { id: 77, videos: 0, refreshAt: null },
    outline: ["1x1-3 ?"],
    tmdb: { id: 5, refreshAt: 5 },
  });
  expect(unpackTitle(await titleEntry("tales"))).toMatchObject({ tvdb: "77" });
  const places = { kite: 2, hand: 1, snow: 3 };
  for (const [id, episode] of Object.entries(places)) {
    expect(await read("files", id)).toMatchObject({ season: 1, episode, fromNewerApp: "kept" });
    expect(await fileEntry(id)).toMatchObject({ season: 1, episode, needsReview: false });
  }
  expect((await read("files", "hand"))!.identifiedBy).toBe("user");
  const item = (await read("profiles", "p", "items", "title_tales"))!;
  expect(item.watched).toEqual({ s1e2: 4, "f:kite": 4, "f:snow": 6, s1e3: 6 });
  expect(item.stopped).toEqual({ "f:hand": stop("hand"), s1e1: stop("hand") });
  expect(item).toMatchObject({ favoriteAt: 3, updatedAt: 9 });
  expect(item.syncedAt).toBeDefined();

  // Another PC that looked at the same time changes nothing, and neither does another source.
  const other = [listed(1, 1, "Kite")];
  await save.saveTvdb(store, "tales", { id: 78, isGuess: false, episodes: other }, files);
  const details = { name: "Tales", ref: { type: "tv", id: 5 }, genres: [], posterPath: null };
  await save.saveRefreshed(store, [
    { id: "tales", details: details as unknown as TitleDetails, tvdb: null, episodes: other },
  ]);
  expect(await read("episodes", "tales")).toMatchObject({ episodes });
  expect(await read("titles", "tales")).toMatchObject({ tvdb: { id: 77 }, outline: ["1x1-3 ?"] });
  // It stays when the other sources lose the series, and is then fetched again by itself.
  await save.saveRefreshed(store, [{ id: "tales", details: null, tvdb: 77, episodes: null }], 10);
  expect(await read("episodes", "tales")).toMatchObject({ episodes });
  expect(await save.titlesToRefresh(store, 10, 0, 10)).toEqual([]);
  expect(await save.titlesToRefresh(store, 10, 0, 8 * 24 * 3600 * 1000)).toEqual([
    { id: "tales", tmdb: null, tvmaze: null, tvdb: 77 },
  ]);
});

test("a list from TheTVDB that is no better, or would lose a mark, is only remembered", async () => {
  const files = await addTales();
  const before = await read("episodes", "tales");
  await setDoc(ref("profiles", "p", "items", "title_tales"), {
    watched: { s1e2: 4 },
    updatedAt: 1,
  });
  const lists = [
    null,
    { id: 77, isGuess: false, episodes: [listed(1, 1, "Kite"), listed(1, 2, "Harbor")] },
    // Better, but Harbor was watched and is not in it.
    { id: 77, isGuess: false, episodes: [listed(1, 1, "Kite"), listed(1, 2, "Snow")] },
  ];
  for (const one of lists) {
    await save.saveTvdb(store, "tales", one, files);
    expect(await read("titles", "tales")).toMatchObject({ tvdb: { id: null, videos: 1 } });
    expect(unpackTitle(await titleEntry("tales")).tvdb).toBe(1);
  }
  expect(await read("episodes", "tales")).toEqual(before);
  expect(await read("files", "snow")).not.toHaveProperty("season");
  expect((await read("profiles", "p", "items", "title_tales"))!.watched).toEqual({ s1e2: 4 });
});

test("a list from TheTVDB is taken back from a series that no other source knows, and its marks stay", async () => {
  await addTales();
  const lost = {
    tmdb: null,
    tvdb: { id: 77, videos: 0, refreshAt: 5 },
    episodeNames: ["1x1 Kite"],
  };
  await setDoc(ref("profiles", "p", "items", "title_tales"), {
    watched: { s1e2: 4 },
    updatedAt: 1,
  });
  // Another source has it.
  await setDoc(ref("titles", "tales"), { tvdb: lost.tvdb }, { merge: true });
  await save.dropTvdb(store, "tales", 3);
  expect(await read("titles", "tales")).toMatchObject({ tvdb: { id: 77 } });
  expect(await read("episodes", "tales")).toBeDefined();
  await setDoc(ref("titles", "tales"), lost, { merge: true });
  await save.dropTvdb(store, "tales", 3);
  expect(await read("titles", "tales")).toMatchObject({
    tvdb: { id: null, videos: 3, refreshAt: null },
    outline: null,
    episodeNames: null,
  });
  expect(unpackTitle(await titleEntry("tales"))).toMatchObject({ tvdb: 3, outline: null });
  expect(await read("episodes", "tales")).toBeUndefined();
  expect(await read("files", "kite")).toMatchObject({ season: 1, episode: 1 });
  expect((await read("profiles", "p", "items", "title_tales"))!.watched).toEqual({ s1e2: 4 });
});

const jpegBase64 = (text: string) => Buffer.from(text).toString("base64");
const pictures = (...names: string[]) =>
  names.map((name) => ({
    from: "web" as const, page: "https://example.com/", seconds: null, width: 4, height: 6,
    showsName: false, jpegBase64: jpegBase64(name),
  })); // prettier-ignore
const imageOf = async (fileId: string) => {
  const record = await read("thumbnails", fileId);
  return record && Buffer.from(record.image.toUint8Array()).toString();
};
const bare = { ...title, tmdb: null, source: "claude" as const };
async function addBare(fields: object = {}) {
  await addFile("a", { titleId: "t" });
  await setDoc(ref("titles", "t"), { ...bare, ...fields });
}

test("the best picture is shown, and the others wait for a person", async () => {
  await addBare();
  const all = { titleId: "t", fileId: "a", pictures: pictures("one", "two"), chosen: 1 };
  await save.savePictures(store, [all], 5000);
  expect(await imageOf("a")).toBe("two");
  expect(await fileEntry("a")).toMatchObject({ hasThumbnail: true });
  const review = { state: "review", changedAt: 5000 };
  expect(unpackTitle(await titleEntry("t")).picture).toEqual(review);
  expect(await read("pictures", "t")).toMatchObject({ chosen: 1, options: [{}, { width: 4 }] });

  const { Bytes } = await import("firebase/firestore");
  const image = Bytes.fromBase64String(jpegBase64("one"));
  // In the same second, so the index would not show a difference.
  await save.choosePicture(store, "t", "a", { width: 4, height: 6, image }, 5001);
  expect(await imageOf("a")).toBe("one");
  expect(await read("pictures", "t")).toBeUndefined();
  expect(await read("titles", "t")).toMatchObject({ userFields: ["picture"] });
  expect(unpackTitle(await titleEntry("t")).picture).toEqual({ state: "settled", changedAt: 6000 });

  // Another PC that was slower changes nothing.
  await save.savePictures(store, [{ ...all, chosen: 1 }], 9000);
  expect(await imageOf("a")).toBe("one");
  expect(await read("pictures", "t")).toBeUndefined();

  await save.choosePicture(store, "t", "a", null, 9000);
  expect(unpackTitle(await titleEntry("t")).picture).toMatchObject({ state: "none" });
});

test("one picture needs no review, and a title that got a poster meanwhile stays as it is", async () => {
  await addBare();
  const one = { titleId: "t", fileId: "a", pictures: pictures("one"), chosen: 0 };
  await save.savePictures(store, [one], 5000);
  expect(unpackTitle(await titleEntry("t")).picture).toMatchObject({ state: "settled" });
  expect(await read("pictures", "t")).toBeUndefined();

  await setDoc(ref("titles", "t"), title);
  await save.savePictures(store, [{ ...one, pictures: pictures("late") }], 9000);
  expect(await imageOf("a")).toBe("one");
  expect(await read("titles", "t")).toMatchObject({ picture: null });
});

test("nothing was found, or a person keeps what there is", async () => {
  await addBare();
  await save.savePictures(store, [{ titleId: "t", fileId: "a", pictures: [], chosen: null }], 5000);
  expect(unpackTitle(await titleEntry("t")).picture).toMatchObject({ state: "none" });
  expect(await read("thumbnails", "a")).toBeUndefined();

  await addBare();
  const all = { titleId: "t", fileId: "a", pictures: pictures("one", "two"), chosen: 0 };
  await save.savePictures(store, [all], 5000);
  await save.keepPictures(store, ["t"], 9000);
  expect(await imageOf("a")).toBe("one");
  expect(await read("pictures", "t")).toBeUndefined();
  expect(unpackTitle(await titleEntry("t")).picture).toEqual({ state: "settled", changedAt: 5000 });
  expect(await read("titles", "t")).toMatchObject({ userFields: ["picture"] });
});
