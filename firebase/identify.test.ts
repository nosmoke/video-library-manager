import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, type Firestore } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  libraryPath,
  noSong,
  ratedByHand,
  ratedByTmdb,
  shardOf,
  titleSchema,
  unpackFile,
  unpackFilms,
  unpackTitle,
  type FileLink,
  type TitleDetails,
} from "../packages/core/src/index.ts";
import { renderRules } from "../scripts/render-rules.ts";

// save.ts counts usage in the browser's storage and knows its platform from the build.
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const save = await import("../apps/ui/src/identify/save.ts");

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
  const audio = [{ language: "en", codec: "AC-3", channels: 6, title: null }];
  const links = one!.links.map((item) => ({ ...item, tracks: { audio, subtitles: [] } }));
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
    audio: ["en 5.1"],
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
    name: "The Matrix", originalName: null, englishName: null, language: "en", year: 1999, genres: ["Action"],
    overview: "New", minimumAge: 17, ratingLabel: "R", posterPath: "/new.jpg", seasons: [], names: [], runtimeMinutes: null, episodeCounts: new Map(),
  }; // prettier-ignore
  await save.saveRefreshed(store, [{ id: "t", details, episodes: null }], 6);
  expect(await save.titlesToRefresh(store, 10, 0, 7)).toEqual([]);
  expect(unpackTitle(await titleEntry("t"))).toMatchObject({ posterPath: "/new.jpg", year: 1999 });
  await save.saveRefreshed(store, [{ id: "t", details: null, episodes: null }], 8);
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
    ref: null, tvmaze: { id: 526, posterPath: "1/2.jpg" }, name: "Shtisel", originalName: null, englishName: null,
    language: "he", year: 2013, genres: [], overview: null, minimumAge: null, ratingLabel: null, posterPath: null,
    seasons: [1], names: [], runtimeMinutes: null, episodeCounts: new Map(),
  }; // prettier-ignore
  const before = await read("files", "a");
  await save.saveRefreshed(store, [{ id: "t", details: show, episodes: [] }], 6);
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
        episodes: [episode(1, "2020-01-01"), episode(2, "2027-01-01")],
        films: { id: 2344, list: { fetchedAt: 5000, parts } },
      },
    ],
    now,
  );
  expect((await read("titles", "t"))!.outline).toEqual(["1x1", "1x2 2027-01-01"]);
  expect(unpackTitle(await titleEntry("t")).outline).toEqual(["1x1", "1x2 2027-01-01"]);
  const films = async () => (await read("index", shardOf("2344")))!.films;
  expect(unpackFilms((await films())["2344"])).toEqual({ fetchedAt: 5000, parts });

  const details = { ...title, ref: null, tvmaze: { id: 1, posterPath: null }, isEnded: true };
  await save.saveRefreshed(
    store,
    [{ id: "t", details: details as unknown as TitleDetails, episodes: [episode(1, null)] }],
    now,
  );
  expect(unpackTitle(await titleEntry("t")).outline).toEqual(["1x1"]);
  await save.saveFilms(store, new Map([[2344, null]]));
  expect(await films()).toEqual({});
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
    9,
  );
  expect(await read("files", "a")).toMatchObject({
    season: 2, episode: 4, confidence: 0.9, needsReview: false, reviewReason: null, fromNewerApp: "kept",
  }); // prettier-ignore
  expect(await fileEntry("a")).toMatchObject({ season: 2, episode: 4, needsReview: false });
  expect(await fileEntry("b")).toMatchObject({ season: 2, needsReview: true, reviewReason: "several" }); // prettier-ignore
  expect((await read("files", "mine"))!.season).toBeUndefined();
  expect((await read("files", "moved"))!.season).toBeUndefined();
  expect(await save.readEpisodes(store, "nothing")).toEqual([]);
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
