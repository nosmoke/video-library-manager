import {
  albumStamp,
  LookupError,
  OmdbLimit,
  answerFromName,
  noSong,
  titleSchema,
  fileSchema,
  packFile,
  packTitle,
  unpackFile,
  unpackTitle,
  type Answer,
  type Disc,
  type NewPicture,
  type OmdbAnswer,
  type OmdbFound,
  type TrailerFacts,
  type QuestionItem,
  type Sources,
} from "@vlm/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { LibraryIndex } from "../src/library-index.ts";
import type { Backend } from "../src/identify/runner.ts";

// These modules reach the browser's storage and the build's constants.
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { coverFinder } = await import("../src/identify/covers.ts");
const { Runner, coversWanted, wantPictures, wantStill, webCandidates } =
  await import("../src/identify/runner.ts");
const { readClaudeOutput } = await import("../src/identify/ask-claude.ts");
const { reviewItems } = await import("../src/identify/review-items.ts");
const { IdentifyError } = await import("../src/identify/problem.ts");

const file = (path: string, fields: object = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r", path, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1, ...fields,
      }),
    ),
  ); // prettier-ignore
const title = (name: string, fields: object = {}) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({ kind: "movie", name, source: "claude", createdAt: 1, updatedAt: 1, ...fields }),
    ),
  ); // prettier-ignore
const library = (
  files: Record<string, object>,
  titles: Record<string, object> = {},
  ignored: string[] = [],
) =>
  ({
    uid: "owner",
    ready: true,
    problem: null,
    files: new Map(Object.entries(files)),
    titles: new Map(Object.entries(titles)),
    films: new Map(),
    omdb: new Map(),
    albums: new Map(),
    trailers: new Map(),
    ignored: new Set(ignored),
    languages: ["en", "he"],
    ignoredMarks: { files: {}, folders: [], kept: {}, dismissed: {} },
  }) as LibraryIndex;

const movie = (name: string): Answer => ({
  kind: "movie",
  role: "main",
  title: name,
  confidence: 0.9,
});

function fakeBackend(change: Partial<Backend> = {}) {
  const saved: string[] = [];
  const asked: string[][] = [];
  const backend: Backend = {
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources: {
          tmdb: { search: () => Promise.resolve([]) },
          tvmaze: { search: () => Promise.resolve([]) },
        } as unknown as Sources,
      }),
    rootNames: () => Promise.resolve(new Map([["r", "Movies"]])),
    ask: (items: QuestionItem[]) => {
      asked.push(items.map((item) => item.files[0]!.path));
      return Promise.resolve(items.map((item) => movie(item.files[0]!.path)));
    },
    tracks: () => Promise.resolve(new Map()),
    askAgain: (retries) => Promise.resolve(retries.map(() => null)),
    askWebSeries: () => Promise.resolve([]),
    setWebSeries: () => Promise.resolve(),
    saveGrouped: () => Promise.resolve(),
    askConcerts: () => Promise.resolve([]),
    placeMovies: () => Promise.resolve(),
    concertsChecked: () => Promise.resolve(),
    askPerformers: (concerts) => Promise.resolve(concerts.map(() => null)),
    savePerformers: () => Promise.resolve(),
    noPerformer: { has: () => false, add: () => {} },
    saveNames: () => Promise.resolve(),
    saveNewTitles: () => Promise.resolve(),
    namesChecked: () => Promise.resolve(),
    pairsChecked: () => Promise.resolve(),
    webSeriesChecked: () => Promise.resolve(),
    save: (found) => {
      saved.push(...found.flatMap((item) => item.links.map(({ fileId }) => fileId)));
      return Promise.resolve();
    },
    episodes: () => Promise.resolve([]),
    saveNumbers: () => Promise.resolve(),
    saveOmdb: () => Promise.resolve(),
    saveTrailers: () => Promise.resolve(),
    trailerSearches: { left: () => 0, use: () => {} },
    saveRetried: (found) =>
      Promise.resolve(new Set(found.flatMap(({ links }) => links.map(({ fileId }) => fileId)))),
    still: () => Promise.resolve({ width: 1, height: 1, jpegBase64: "" }),
    saveStills: () => Promise.resolve(),
    noStill: { has: () => false, add: () => {} },
    comparedNames: { has: () => false, add: () => {} },
    isReachable: () => Promise.resolve(true),
    findPages: (titles) => Promise.resolve(titles.map(() => [])),
    webPictures: () => Promise.resolve([]),
    videoPictures: () => Promise.resolve([]),
    savePictures: () => Promise.resolve(),
    song: () => Promise.resolve(noSong(1)),
    saveSongs: () => Promise.resolve(),
    covers: () => Promise.resolve(new Map()),
    saveCovers: () => Promise.resolve(),
    coversChecked: () => Promise.resolve(),
    checkAlbum: () => Promise.reject(new LookupError("offline", "Away.")),
    saveAlbums: () => Promise.resolve(),
    toRefresh: () => Promise.resolve([]),
    saveRefreshed: () => Promise.resolve(),
    saveTvdb: () => Promise.resolve(),
    dropTvdb: () => Promise.resolve(),
    saveFilms: () => Promise.resolve(),
    youtubeDue: () => Promise.resolve([]),
    saveYoutube: () => Promise.resolve(),
    room: () => ({ reads: 10_000, writes: 10_000, resetsAt: new Date(Date.now() + 3_600_000) }),
    ...change,
  };
  return { backend, saved, asked };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("everything not identified is asked about once, and known series are not asked about", async () => {
  const { backend, saved, asked } = fakeBackend();
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      {
        a: file("A.mkv"),
        gone: file("Gone.mkv", { status: "missing" }),
        e1: file("Lost/Lost.S01E01.mkv", { titleId: "lost", type: "episode" }),
        e2: file("Lost/Lost.S01E02.mkv"),
      },
      { lost: title("Lost", { kind: "series" }) },
    ),
    false,
  );
  await runner.start();
  expect(asked).toEqual([["A.mkv"]]);
  expect(saved.toSorted()).toEqual(["a", "e2"]);
  expect(runner.getState()).toMatchObject({ working: null, problem: null });
  await runner.start();
  expect(asked).toHaveLength(1);
});

test("ignored videos are not identified, get no still and are not reviewed", async () => {
  const { backend, saved, asked } = fakeBackend();
  const still = vi.fn(backend.still);
  const runner = new Runner();
  runner.connect({ ...backend, still });
  const all = {
    good: file("Movies/Good.mkv"),
    junk: file("Movies/Junk.mkv"),
    clip: file("Home/clip.mkv", { titleId: "home", type: "home-video", needsReview: true }),
  };
  const known = library(all, { home: title("Clip") }, ["junk", "clip"]);
  expect(reviewItems(known)).toEqual([]);
  runner.update(known, false);
  await runner.start();
  expect(asked.flat()).toEqual(["Movies/Good.mkv"]);
  expect(saved).toHaveLength(1);
  expect(still).not.toHaveBeenCalled();
});

test("tracks that are not known yet are saved together with the identification", async () => {
  const tracks = { audio: [], subtitles: [], hdr: null };
  const read = vi.fn<Backend["tracks"]>(() => Promise.resolve(new Map([["a", tracks]])));
  const saved: Record<string, unknown> = {};
  const { backend } = fakeBackend({
    tracks: read,
    save: (found) => {
      for (const one of found.flatMap(({ links }) => links)) saved[one.fileId] = one.tracks;
      return Promise.resolve();
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library({ a: file("A.mkv"), b: file("B.mkv"), known: file("C.mkv", tracks) }),
    false,
  );
  await runner.start();
  expect(read.mock.calls.map(([files]) => files.map(([id]) => id))).toEqual([["a", "b"]]);
  expect(saved).toEqual({ a: tracks, b: undefined, known: undefined });
});

test("a missing answer is asked for once more, and then the file name is used", async () => {
  const names: string[] = [];
  const ask = vi.fn((items: QuestionItem[]) =>
    Promise.resolve(
      items.map((item) => (item.files[0]!.path === "Bad.mkv" ? null : movie("Good"))),
    ),
  );
  const { backend } = fakeBackend({
    ask,
    save: (found) => {
      names.push(...found.map((item) => item.newTitle!.name));
      return Promise.resolve();
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ a: file("Bad.mkv"), b: file("Good.mkv") }), false);
  await runner.start();
  expect(ask.mock.calls.map(([items]) => items.length)).toEqual([2, 1]);
  expect(names).toEqual([
    answerFromName({ id: "", rootId: "", rootName: "", path: "Bad.mkv" }).title,
    "Good",
  ]);
});

test("Claude reads a name again when TMDB has nothing that fits", async () => {
  const askAgain = vi.fn<Backend["askAgain"]>((retries) =>
    Promise.resolve(retries.map(() => movie("Alien"))),
  );
  const alien = { type: "movie" as const, id: 348 };
  const { backend } = fakeBackend({
    askAgain,
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false, findNames: false, findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources: { tmdb: {
          search: (_: string, name: string) =>
            Promise.resolve(name === "Alien" ? [{ ...alien, name, originalName: name }] : []),
          details: () =>
            Promise.resolve({
              ref: alien, name: "Alien", names: ["Alien"], genres: [], seasons: [],
              originalName: null, englishName: null, language: null, year: 1979, overview: null,
              minimumAge: null, ratingLabel: null, posterPath: null,
              runtimeMinutes: 117, episodeCounts: new Map(),
            }),
        } } as unknown as Sources,
      }), // prettier-ignore
  });
  const links: Record<string, unknown> = {};
  backend.save = (found) => {
    for (const { newTitle, links: all } of found)
      for (const { fileId, link } of all)
        links[fileId] = [newTitle?.name ?? "known", link.reviewReason];
    return Promise.resolve();
  };
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library({
      fits: file("aln.mkv", { durationSeconds: 117 * 60 }),
      guess: file("bln.mkv"),
    }),
    false,
  );
  await runner.start();
  expect(askAgain).toHaveBeenCalledTimes(1);
  expect(askAgain.mock.calls[0]![0].map(({ previous }) => previous.title)).toEqual([
    "aln.mkv",
    "bln.mkv",
  ]);
  expect(links).toEqual({ fits: ["Alien", null], guess: ["known", "second-guess"] });
});

test("Claude checks the shows that TVmaze found, and an old series is renewed only once", async () => {
  const show = (id: number, year: number) => ({
    ref: null, tvmaze: { id, posterPath: null }, name: "Lost", names: ["Lost"], genres: [], seasons: [1],
    originalName: null, englishName: null, language: "en", year, overview: null, minimumAge: null, ratingLabel: null,
    posterPath: null, runtimeMinutes: null, episodeCounts: new Map([[1, 9]]), episodes: [], external: {},
  }); // prettier-ignore
  const shows = [show(1, 2004), show(2, 2012)];
  const askAgain = vi.fn<Backend["askAgain"]>((retries) =>
    Promise.resolve(retries.map(({ previous }) => ({ ...previous, choice: "v2" }))),
  );
  const saveRefreshed = vi.fn<Backend["saveRefreshed"]>(() => Promise.resolve());
  const tmdbShow = { ...show(0, 2004), ref: { type: "tv", id: 7 }, tvmaze: undefined };
  const sources = {
    tmdb: {
      search: () => Promise.resolve([]),
      findSeries: () => Promise.resolve(null),
      details: () => Promise.resolve(tmdbShow),
    },
    tvmaze: {
      search: () =>
        Promise.resolve(shows.map((one) => ({ ...one, id: one.tvmaze.id, weight: 50 }))),
      details: (id: number) => Promise.resolve(shows.find((one) => one.tvmaze.id === id)),
      lookup: () => Promise.resolve(1),
    },
  } as unknown as Sources;
  const found: unknown[] = [];
  const { backend } = fakeBackend({
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources,
      }),
    ask: (items) =>
      Promise.resolve(
        items.map((): Answer => ({ kind: "series", role: "main", title: "Lost", confidence: 0.9 })),
      ),
    askAgain,
    save: (all) => {
      found.push(
        ...all.map(({ newTitle, links }) => [newTitle?.year, links[0]!.link.reviewReason]),
      );
      return Promise.resolve();
    },
    saveRefreshed,
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      { a: file("Lost.S01E01.mkv") },
      {
        old: title("Old", { kind: "series", tmdb: { type: "tv", id: 7, posterPath: "/p.jpg", fetchedAt: 1 } }),
        film: title("Film", { filmSeries: {}, people: {}, art: {}, tmdb: { type: "movie", id: 8, posterPath: "/p.jpg", fetchedAt: 1 } }),
      }, // prettier-ignore
    ),
    false,
  );
  await runner.start();
  expect(askAgain.mock.calls[0]![0][0]!.choices).toHaveLength(2);
  expect(found).toEqual([[2012, null]]);
  expect(saveRefreshed).toHaveBeenCalledTimes(1);
  expect(saveRefreshed.mock.calls[0]![0]).toMatchObject([
    { id: "old", details: { tvmaze: { id: 1 } }, episodes: [] },
  ]);
});

test("it waits for the reset of the month, also when that is weeks away", async () => {
  vi.useFakeTimers();
  try {
    const resetsAt = new Date(Date.now() + 30 * 24 * 3_600_000);
    let isMonthly = true;
    const { backend, asked } = fakeBackend({
      room: () =>
        isMonthly
          ? { reads: 0, writes: 0, resetsAt, isMonthly }
          : { reads: 9999, writes: 9999, resetsAt },
    });
    const runner = new Runner();
    runner.connect(backend);
    runner.update(library({ a: file("A.mkv") }), true);
    await runner.start();
    expect(runner.getState().problem?.reason).toBe("monthly-limit");
    expect(runner.getState().retryAt).toBeGreaterThan(resetsAt.getTime());
    // A longer timer than the browser can count would fire at once, again and again.
    const room = vi.spyOn(backend, "room");
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(room).not.toHaveBeenCalled();
    isMonthly = false;
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(asked).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("it stops before the daily limit without asking Claude, and goes on after the reset", async () => {
  let writes = 10;
  const { backend, asked } = fakeBackend({
    room: () => ({ reads: 9999, writes, resetsAt: new Date(Date.now() + 3_600_000) }),
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ a: file("A.mkv") }), true);
  await runner.start();
  expect(asked).toEqual([]);
  expect(runner.getState().problem?.reason).toBe("daily-limit");
  writes = 10_000;
  await vi.advanceTimersByTimeAsync(3_600_000 + 60_000);
  expect(asked).toHaveLength(1);
});

test("a scan goes first, also in the middle, and nothing is lost or asked twice", async () => {
  let isScanNext = true;
  const many = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => [`f${i}`, file(`Movie ${1000 + i}.mkv`)]),
  );
  const { backend, saved, asked } = fakeBackend();
  const { ask } = backend;
  backend.ask = (items, names) => {
    isScanNext = asked.length < 3;
    return ask(items, names);
  };
  const runner = new Runner(() => isScanNext);
  runner.connect(backend);
  runner.update(library(many), true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toEqual([]);
  expect(runner.getState()).toMatchObject({ waitsForScan: true, working: null, problem: null });

  isScanNext = false;
  await vi.advanceTimersByTimeAsync(5_000);
  // Another scan became due during the first round, which is still saved.
  await vi.waitFor(() => expect(runner.getState().waitsForScan).toBe(true));
  expect(saved).toHaveLength(120);
  isScanNext = false;
  await vi.advanceTimersByTimeAsync(5_000);
  await vi.waitFor(() => expect(new Set(saved).size).toBe(300));
  expect(asked.flat()).toHaveLength(300);
  expect(runner.getState().waitsForScan).toBe(false);
});

test("updates for new features come before new videos, and one that fails holds up nothing", async () => {
  const order: string[] = [];
  const { backend, saved } = fakeBackend();
  const { ask, settings } = backend;
  const log =
    <T>(name: string, result: () => Promise<T>) =>
    () => {
      order.push(name);
      return result();
    };
  const show = (id: number) => ({
    tmdb: { type: "movie", id, posterPath: "/p.jpg", fetchedAt: 1 },
  });
  const details = () => Promise.reject(new Error("odd answer"));
  Object.assign(backend, {
    settings: async () => ({
      ...(await settings()),
      findConcerts: true,
      sources: {
        tmdb: {
          trailers: () => Promise.resolve({ videos: [], companies: [] }),
          search: () => Promise.resolve([]),
          details,
        },
        tvmaze: {},
      },
    }),
    askConcerts: log("concerts", () => Promise.resolve([])),
    song: log("song", () => Promise.resolve(noSong(1))),
    toRefresh: log("refresh", () => Promise.resolve([])),
    ask: (...all: Parameters<typeof ask>) => {
      order.push("identify");
      return ask(...all);
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      {
        a: file("A.mkv"),
        m: file("M.mkv", { titleId: "m" }),
        s: file("S.mkv", { titleId: "s", type: "music-video" }),
      },
      { m: title("M", show(8)), s: title("S", { kind: "music-video", performer: "P" }) },
    ),
    false,
  );
  await runner.start();
  expect(order).toEqual(["concerts", "song", "identify", "refresh"]);
  expect(saved).toEqual(["a"]);
  // Said at the end, and not kept quiet.
  expect(runner.getState().problem?.message).toBe("odd answer");
});

test("a limit of the Claude plan is retried, and a missing sign-in waits for the person", async () => {
  for (const [reason, retries] of [
    ["claude-limit", true],
    ["signed-out", false],
  ] as const) {
    const ask = vi.fn(() => Promise.reject(new IdentifyError(reason, "")));
    const runner = new Runner();
    runner.connect(fakeBackend({ ask }).backend);
    runner.update(library({ a: file("A.mkv") }), true);
    await runner.start();
    expect(runner.getState().retryAt !== null).toBe(retries);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(ask).toHaveBeenCalledTimes(retries ? 2 : 1);
    runner.stop();
  }
});

test("stopping saves what Claude already answered, and asks nothing more", async () => {
  const many = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => [`f${i}`, file(`Movie ${1000 + i}.mkv`)]),
  );
  const { backend, saved, asked } = fakeBackend();
  const runner = new Runner();
  const { ask } = backend;
  backend.ask = (items, names) => {
    queueMicrotask(() => runner.stop());
    return ask(items, names);
  };
  runner.connect(backend);
  runner.update(library(many), false);
  await runner.start();
  expect(asked.flat()).toHaveLength(120);
  expect(saved).toHaveLength(120);
});

test("one still is made for each title without a poster, and a damaged file stops nothing", async () => {
  const lib = library(
    {
      trailer: file("a trailer.mkv", { titleId: "home", role: "trailer" }),
      main: file("b.mkv", { titleId: "home" }),
      poster: file("c.mkv", { titleId: "poster" }),
      done: file("d.mkv", { titleId: "done", hasThumbnail: true }),
      damaged: file("e.mkv", { titleId: "damaged" }),
      offline: file("f.mkv", { titleId: "offline", rootId: "other" }),
      last: file("g.mkv", { titleId: "last" }),
    },
    {
      home: title("Home"), done: title("Done"), damaged: title("D"), offline: title("O"), last: title("L"),
      poster: title("P", { tmdb: { type: "movie", id: 1, posterPath: "/p.jpg", fetchedAt: 1 } }),
    },
  ); // prettier-ignore
  const none = { has: () => false, add: vi.fn() };
  expect(wantStill(lib, none).map(([id]) => id)).toEqual(["main", "damaged", "offline", "last"]);

  const stills: string[] = [];
  const { backend } = fakeBackend({
    noStill: none,
    still: ({ path }) =>
      path === "f.mkv"
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(path === "e.mkv" ? null : { width: 1, height: 1, jpegBase64: "" }),
    saveStills: (all) => {
      stills.push(...all.map((still) => still.fileId));
      return Promise.resolve();
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(lib, false);
  await runner.start();
  expect(stills).toEqual(["main", "last"]);
  expect(none.add.mock.calls).toEqual([["damaged"]]);
});

test("a video that was just identified gets its still without a restart", async () => {
  const stills: string[] = [];
  const { backend } = fakeBackend({
    saveStills: (all) => {
      stills.push(...all.map((still) => still.fileId));
      return Promise.resolve();
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ a: file("A.mkv") }), true);
  await runner.start();
  expect(stills).toEqual([]); // the library does not show the new title yet
  runner.update(library({ a: file("A.mkv", { titleId: "t" }) }, { t: title("A") }), true);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(stills).toEqual(["a"]);
});

test("Claude Code's output is read, and its problems are told apart", () => {
  expect(
    readClaudeOutput('Warning: old\n{"is_error":false,"structured_output":{"items":[]}}'),
  ).toEqual({ items: [] });
  const reasonOf = (output: object | string) => {
    try {
      readClaudeOutput(typeof output === "string" ? output : JSON.stringify(output));
    } catch (error) {
      return (error as InstanceType<typeof IdentifyError>).reason;
    }
    return null;
  };
  expect(
    reasonOf({
      is_error: true,
      api_error: "no_credential",
      result: "Not logged in · Please run /login",
    }),
  ).toBe("signed-out");
  expect(reasonOf({ is_error: true, result: "You've hit your session limit" })).toBe(
    "claude-limit",
  );
  expect(reasonOf({ is_error: true, result: "Overloaded" })).toBe("failed");
  expect(reasonOf("what?")).toBe("failed");
});

test("the review list joins the episodes of a series and keeps the rest apart", () => {
  const review = { needsReview: true, titleId: "t" };
  const items = reviewItems(
    library({
      b: file("S/2.mkv", { ...review, type: "episode", season: 1, episode: 2 }),
      a: file("S/1.mkv", { ...review, type: "episode", season: 1, episode: 1 }),
      odd: file("S/odd.mkv", { ...review, type: "episode" }),
      fine: file("S/3.mkv", { titleId: "t", type: "episode", season: 1, episode: 3 }),
    }),
  );
  expect(items.map((item) => item.files.map(([id]) => id))).toEqual([["a", "b"], ["odd"]]);
});

test("lists of film series are fetched when missing or old, and removed when not needed", async () => {
  const films = vi.fn((id: number) =>
    Promise.resolve([{ id, name: "Movie", date: null, posterPath: null }]),
  );
  const saved: [number, boolean][] = [];
  const { backend } = fakeBackend({
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources: { tmdb: { films } } as unknown as Sources,
      }),
    saveFilms: (lists) => {
      saved.push(...[...lists].map(([id, list]) => [id, list !== null] as [number, boolean]));
      return Promise.resolve();
    },
  });
  const part = (tmdbId: number) =>
    title("Movie", { filmSeries: { name: `Series ${tmdbId}`, tmdbId, posterPath: null } });
  const day = 24 * 3_600_000;
  const known = {
    ...library({}, { a: part(1), b: part(2), c: part(3), hand: title("Mine", { filmSeries: { name: "Mine" } }) }),
    films: new Map([
      [2, { fetchedAt: Date.now() - 8 * day, parts: [] }],
      [3, { fetchedAt: Date.now() - 6 * day, parts: [] }],
      [4, { fetchedAt: Date.now(), parts: [] }],
    ]),
  }; // prettier-ignore
  const runner = new Runner();
  runner.connect(backend);
  runner.update(known, false);
  await runner.start();
  expect(saved).toEqual([
    [1, true],
    [2, true],
    [4, false],
  ]);
  await runner.start();
  expect(films).toHaveBeenCalledTimes(2);
});

test("what is only on disc gets a page, without asking Claude", async () => {
  const movies: Record<number, object> = {
    20: { name: "Compass", genres: ["Drama", "Music"] },
    21: { name: "Harbor Live", genres: ["Music"] },
  };
  const details = vi.fn((ref: { type: string; id: number }) =>
    Promise.resolve(
      movies[ref.id]
        ? { ref, names: [], posterPath: null, year: 1990, runtimeMinutes: 100, ...movies[ref.id] }
        : null,
    ),
  );
  const saved: [string, boolean][] = [];
  const { backend, asked } = fakeBackend({
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources: {
          tmdb: { trailers: () => Promise.resolve({ videos: [], companies: [] }), details },
        } as unknown as Sources,
      }),
    saveNewTitles: (found) => {
      saved.push(...found.map(({ newTitle }) => [newTitle.name, newTitle.isConcert] as never));
      return Promise.resolve();
    },
  });
  const disc = (link: string | null, doubt: "several" | null = null) =>
    ({
      title: "On disc", year: 1990, formats: ["DVD"], seasons: [], minutes: 100,
      match: { title: link, posterPath: null, doubt, lookedOn: 1 },
    }) as unknown as Disc; // prettier-ignore
  const runner = new Runner();
  runner.updateDiscs({
    discs: new Map([
      ["1", disc("m1")],
      ["2", disc("m20")],
      ["3", disc("m21")],
      ["4", disc("m20")],
      ["gone", disc("m99")],
      ["doubtful", disc("m22", "several")],
      ["unknown", disc(null)],
    ]),
    purchases: new Map([["yt:aaaaaaaaaaa", disc("m20")]]),
    answers: new Map(),
  });
  runner.connect(backend);
  const film = title("Lantern", {
    tmdb: { type: "movie", id: 1, fetchedAt: 1 },
    filmSeries: { name: null },
    people: { directors: [], writers: [], actors: [] },
    art: { path: null },
  });
  runner.update(library({}, { lantern: film }), false);
  await runner.start();
  expect(runner.getState().problem).toBeNull();
  expect(saved).toEqual([
    ["Compass", false],
    ["Harbor Live", true],
  ]);
  expect(asked).toEqual([]);
  await runner.start();
  expect(details).toHaveBeenCalledTimes(3);
});

test("a series with the text of one episode at another is refreshed at once, and only once", async () => {
  const text =
    "Ann and Ben turn an old mill by the river at Harbor into a warm home for their family.";
  const episodes = (id: string) =>
    Promise.resolve([
      { ...day("Harbor", 1, 1), overview: text },
      { ...day(id === "wrong" ? "Westshire" : "Harbor Revisited", 2, 1), overview: text },
    ]);
  const saveRefreshed = vi.fn<Backend["saveRefreshed"]>(() => Promise.resolve());
  const { backend } = fakeBackend({ episodes, saveRefreshed });
  const gone = () => Promise.resolve(null);
  const settings = async () => ({
    ...(await backend.settings()),
    sources: { tmdb: { details: gone }, tvmaze: { details: gone } } as unknown as Sources,
  });
  const runner = new Runner();
  runner.connect({ ...backend, settings });
  const show = (id: number) =>
    title("Mills", { kind: "series", tvmaze: { id }, outline: ["1x1", "2x1"], episodeNames: [], people: {}, art: { path: null } }); // prettier-ignore
  const video = (titleId: string) =>
    file(`${titleId}/Mills - 1x01 - Harbor.mkv`, { titleId, type: "episode", season: 1, episode: 1 }); // prettier-ignore
  runner.update(library({ a: video("wrong"), b: video("right") }, { wrong: show(1), right: show(2) }), false); // prettier-ignore
  await runner.start();
  await runner.start();
  expect(saveRefreshed.mock.calls.flatMap(([fresh]) => fresh.map(({ id }) => id))).toEqual([
    "wrong",
  ]);
});

test("titles that an older version saved are looked up once more for what is missing, for people and for wide pictures", async () => {
  const saveRefreshed = vi.fn<Backend["saveRefreshed"]>(() => Promise.resolve());
  const gone = () => Promise.resolve(null);
  const { backend } = fakeBackend({
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: null,
        sources: { tmdb: { details: gone }, tvmaze: { details: gone } } as unknown as Sources,
      }),
    saveRefreshed,
  });
  const show = (id: number, outline: string[] | null, more = {}) =>
    title("Show", {
      kind: "series",
      tvmaze: { id },
      outline,
      episodeNames: outline && [],
      people: {},
      art: {},
      ...more,
    });
  // As version 0.7.7 packed a movie of a film series.
  const old = {
    ...title("Movie", { tmdb: { type: "movie", id: 5, fetchedAt: 1 } }),
    filmSeries: "Series",
  };
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({}, { a: show(1, null), b: show(2, []), c: show(3, [], { people: null }), d: show(4, [], { art: null }), e: show(5, [], { episodeNames: null }), old }), false); // prettier-ignore
  await runner.start();
  expect(saveRefreshed.mock.calls.flatMap(([fresh]) => fresh.map(({ id }) => id))).toEqual([
    "a",
    "c",
    "d",
    "e",
    "old",
  ]);
});

test("words that many files of a series have after the title are left out", async () => {
  const names = ["The Big Day", "Rain", "Kite", "Harbor", "Snowfall", "Lantern"];
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const { backend } = fakeBackend({
    episodes: () =>
      Promise.resolve([{ season: 1, episode: 3, name: "The Big Day" }] as Awaited<
        ReturnType<Backend["episodes"]>
      >),
    saveNumbers,
  });
  const runner = new Runner();
  runner.connect(backend);
  const files = Object.fromEntries(
    names.map((name) => [
      name,
      file(`${name} in 9 Minutes, Told by Cats.mkv`, { titleId: "show", type: "episode" }),
    ]),
  );
  runner.update(library(files, { show: title("Show", { kind: "series" }) }), false);
  await runner.start();
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [{ fileId: "The Big Day", titleId: "show", season: 1, episode: 3 }],
  ]);
});

test("a video as long as all chapters of its story gets all of them", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const chapters = ["One", "Two", "Three"].map((number, i) => ({
    season: 1, episode: i + 1, name: `Ann Miller: Chapter ${number}`, runtimeMinutes: 2,
  })) as Awaited<ReturnType<Backend["episodes"]>>; // prettier-ignore
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(chapters), saveNumbers });
  const runner = new Runner();
  runner.connect(backend);
  const more = { titleId: "show", type: "episode", season: 1, episode: 2, durationSeconds: 370 };
  runner.update(
    library(
      { story: file("Show - 02 - Ann Miller.mkv", more) },
      { show: title("Show", { kind: "series" }) },
    ),
    false,
  );
  await runner.start();
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [{ fileId: "story", titleId: "show", season: 1, episode: 1, episodeEnd: 3 }],
  ]);
});

test("episodes that were identified before get their numbers from their titles, once", async () => {
  const episodes = vi.fn<Backend["episodes"]>(() =>
    Promise.resolve([
      { season: 1, episode: 3, name: "The Big Day" },
      { season: 2, episode: 4, name: "Reunion" },
    ] as Awaited<ReturnType<Backend["episodes"]>>),
  );
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const { backend, asked } = fakeBackend({ episodes, saveNumbers });
  const runner = new Runner();
  runner.connect(backend);
  const episode = (path: string, fields: object = {}) =>
    file(path, { titleId: "show", type: "episode", ...fields });
  runner.update(
    library(
      {
        none: episode("Show - The Big Day.mkv", { needsReview: true, reviewReason: "no-number" }),
        wrong: episode("Show - Reunion.mkv", { season: 7, episode: 1 }),
        right: episode("Show - Reunion (copy).mkv", { season: 2, episode: 4 }),
        unknown: episode("Show - Other.mkv"),
        numbered: episode("Show S05E05 Reunion.mkv", { season: 5, episode: 5 }),
        ignored: episode("Show - Reunion 2.mkv"),
        other: file("Else S01E01.mkv", { titleId: "else", type: "episode", season: 1, episode: 1 }),
      },
      { show: title("Show", { kind: "series" }), else: title("Else", { kind: "series" }) },
      ["ignored"],
    ),
    false,
  );
  await runner.start();
  await runner.start();
  expect(asked).toEqual([]);
  expect(episodes.mock.calls).toEqual([["show"], ["else"]]);
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [
      { fileId: "none", titleId: "show", season: 1, episode: 3 },
      { fileId: "wrong", titleId: "show", season: 2, episode: 4 },
      { fileId: "numbered", titleId: "show", season: 2, episode: 4, reason: "other-number" },
    ],
  ]);
});

const MILLS = [
  [1, 1, "Harbor: The Red Mill"],
  [1, 2, "Valley: The Glass Barn"],
  [2, 1, "Island: The Round Tower"],
].map(([season, episode, name]) => ({ season, episode, name })) as Awaited<
  ReturnType<Backend["episodes"]>
>;

test("names win over numbers once, and what a person decided stays", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const episodes = vi.fn(() => Promise.resolve(MILLS));
  const stamps = new Map<string, string>();
  const comparedNames: Backend["comparedNames"] = {
    has: (id, stamp) => stamps.get(id) === stamp,
    add: (id, stamp) => void stamps.set(id, stamp),
  };
  const { backend } = fakeBackend({ episodes, saveNumbers, comparedNames });
  const own = (path: string, season: number, episode: number, more: object = {}) =>
    file(path, { titleId: "show", type: "episode", season, episode, ...more });
  const start = async (files: Record<string, object>) => {
    const runner = new Runner();
    runner.connect(backend);
    runner.update(library(files, { show: title("Mills", { kind: "series" }) }), false);
    await runner.start();
    expect(runner.getState().problem).toBeNull();
  };
  const confirmed = own("Mills 3x01 The Red Mill.mkv", 1, 1);
  const byHand = own("Mills 1x01 The Glass Barn.mkv", 1, 1, { identifiedBy: "user" });
  await start({
    right: own("Mills 1x01 The Red Mill.mkv", 1, 1),
    moved: own("Mills 1x01 The Round Tower (Island).mkv", 1, 1),
    odd: own("Mills 1x02 Something Else Entirely.mkv", 1, 2),
    bare: own("Mills 1x02.mkv", 1, 2),
    confirmed,
    byHand,
  });
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [
      { fileId: "moved", titleId: "show", season: 2, episode: 1, reason: "other-number" },
      { fileId: "odd", titleId: "show", season: 1, episode: 2, reason: "other-name" },
    ],
  ]);
  expect(stamps.size).toBe(0);

  // Once nothing is left to change, the list is not read again at every start.
  await start({ confirmed, byHand });
  await start({ confirmed, byHand });
  expect(saveNumbers).toHaveBeenCalledTimes(1);
  expect(episodes).toHaveBeenCalledTimes(2);
  await start({ confirmed, byHand, more: own("Mills 1x02 The Glass Barn.mkv", 1, 2) });
  expect(episodes).toHaveBeenCalledTimes(3);
});

test("shorts of season 1.5 that were taken for season 5 move there", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(MILLS), saveNumbers });
  const path = "Mills/Season 1.5 - Shorts/Mills - 1.5x01 - The Kite (2160p).mp4";
  const short = file(path, { titleId: "show", type: "episode", season: 5, episode: 1 });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ short }, { show: title("Mills", { kind: "series" }) }), false);
  await runner.start();
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [{ fileId: "short", titleId: "show", season: 10015, episode: 1 }],
  ]);
});

test("an extra with the name of an episode that has no video becomes that episode", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const episodes = vi.fn(() => Promise.resolve(MILLS));
  const { backend } = fakeBackend({ episodes, saveNumbers });
  const own = (path: string, more: object = {}) =>
    file(path, { titleId: "show", type: "other", role: "featurette", season: 1, ...more });
  const main = { type: "episode", role: "main" };
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      {
        episode: own("Mills/Season 1/Valley - The Glass Barn (1080p).mp4"),
        // Its place is only found in this run.
        moved: own("Mills 7x01 Harbor - The Red Mill.mkv", { ...main, season: 7, episode: 1 }),
        taken: own("Mills/Harbor - The Red Mill.mkv"),
        inFolder: own("Mills/Featurettes/Island - The Round Tower.mkv"),
        byHand: own("Mills/Island - The Round Tower.mkv", { identifiedBy: "user" }),
        ofMovie: own("Valley - The Glass Barn.mkv", { titleId: "movie" }),
      },
      { show: title("Mills", { kind: "series" }), movie: title("Mills") },
    ),
    false,
  );
  await runner.start();
  await runner.start();
  expect(runner.getState().problem).toBeNull();
  expect(episodes.mock.calls).toEqual([["show"]]);
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [
      { fileId: "moved", titleId: "show", season: 1, episode: 1, reason: "other-number" },
      { fileId: "episode", titleId: "show", season: 1, episode: 2, wasExtra: true },
    ],
  ]);
});

test("a renamed video leaves the review while the app runs, once its name fits", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(MILLS), saveNumbers });
  const runner = new Runner();
  runner.connect(backend);
  const own = (path: string, season: number, episode: number, reviewReason: string) =>
    file(path, { titleId: "show", type: "episode", season, episode, needsReview: true, reviewReason }); // prettier-ignore
  const start = async (names: { a: string; b: string; c: string; d: string }) => {
    const files = {
      a: own(names.a, 1, 2, "other-number"),
      b: own(names.b, 1, 1, "other-number"),
      c: own(names.c, 2, 1, "other-number"),
      d: own(names.d, 1, 2, "other-name"),
    };
    runner.update(library(files, { show: title("Mills", { kind: "series" }) }), false);
    await runner.start();
    expect(runner.getState().problem).toBeNull();
  };
  const before = {
    a: "Mills - 1x01 - The Glass Barn.avi",
    b: "Mills - 1x02 - The Red Mill.avi",
    c: "Mills - 1x03 - The Round Tower.avi",
    d: "Mills - 1x02 - Something Else Entirely.avi",
  };
  await start(before);
  expect(saveNumbers).not.toHaveBeenCalled();

  // The first two get the numbers of the list, and the third a number that is wrong too.
  await start({
    a: "Mills - 1x02 - The Glass Barn.avi",
    b: "Mills - 1x01 - The Red Mill.avi",
    c: "Mills - 1x04 - The Round Tower.avi",
    d: before.d,
  });
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [
      { fileId: "a", titleId: "show", season: 1, episode: 2 },
      { fileId: "b", titleId: "show", season: 1, episode: 1 },
    ],
  ]);
});

test("a video renamed to only its number leaves the review", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  let episodes = MILLS;
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(episodes), saveNumbers });
  const own = (path: string, reviewReason: string) =>
    file(path, { titleId: "show", type: "episode", season: 1, episode: 2, needsReview: true, reviewReason }); // prettier-ignore
  const start = async () => {
    const runner = new Runner();
    runner.connect(backend);
    const files = {
      same: own("Mills 1x02.avi", "other-number"),
      bare: own("Mills S01E02.avi", "other-name"),
      other: own("Mills 1x01.avi", "other-number"),
      series: own("Mills 1x02 (copy).avi", "several"),
    };
    runner.update(library(files, { show: title("Mills", { kind: "series" }) }), false);
    await runner.start();
  };
  await start();
  expect(saveNumbers.mock.calls.map(([found]) => found.map(({ fileId }) => fileId))).toEqual([
    ["same", "bare"],
  ]);
  // Without a list, nothing says that the names fit.
  episodes = [];
  await start();
  expect(saveNumbers).toHaveBeenCalledTimes(1);
});

test("a video that a person confirmed with one of its episodes gets the other too, once", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const pairsChecked = vi.fn<Backend["pairsChecked"]>(() => Promise.resolve());
  const episodes = ["Otters on Watch", "Garden Party", "Snowball", "Moon at Noon"].map(
    (name, i) => ({ season: 1, episode: i + 1, name, airDate: `2001-01-0${i < 2 ? 1 : 2}` }),
  ) as Awaited<ReturnType<Backend["episodes"]>>;
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(episodes), saveNumbers, pairsChecked }); // prettier-ignore
  const settings = await backend.settings();
  let findPairs = true;
  backend.settings = () => Promise.resolve({ ...settings, findPairs });
  const byHand = (path: string, episode: number) =>
    file(path, { titleId: "show", type: "episode", season: 1, episode, identifiedBy: "user" });
  const start = async () => {
    const runner = new Runner();
    runner.connect(backend);
    const files = {
      one: byHand("Mills 1x01 Otter Rescue - Garden Party.mkv", 2),
      // The person says that it is another episode than its name does.
      other: byHand("Mills 1x02 Snowball - Moon at Noon.mkv", 9),
    };
    runner.update(library(files, { show: title("Mills", { kind: "series" }) }), false);
    await runner.start();
    expect(runner.getState().problem).toBeNull();
  };
  await start();
  findPairs = false;
  await start();
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [{ fileId: "one", titleId: "show", season: 1, episode: 1, episodeEnd: 2, isAddition: true }],
  ]);
  expect(pairsChecked).toHaveBeenCalledTimes(1);
});

test("a confirmed video with a number for each episode gets the others in one more look", async () => {
  const saveNumbers = vi.fn<Backend["saveNumbers"]>(() => Promise.resolve());
  const episodes = ["The Mill (1)", "The Barn (2)"].map((name, i) => ({
    season: 1, episode: i + 1, name, airDate: `2001-01-0${i + 1}`,
  })) as Awaited<ReturnType<Backend["episodes"]>>; // prettier-ignore
  const { backend } = fakeBackend({ episodes: () => Promise.resolve(episodes), saveNumbers });
  const settings = await backend.settings();
  backend.settings = () => Promise.resolve({ ...settings, findPairs: "numbered" });
  const byHand = (path: string) =>
    file(path, { titleId: "show", type: "episode", season: 1, episode: 1, identifiedBy: "user" });
  const runner = new Runner();
  runner.connect(backend);
  const files = {
    each: byHand("Mills - 1x01 - The Mill - 1x02 - The Barn.avi"),
    // Looked at before, so a person may have decided this since.
    range: byHand("Mills - 1x01-02 - The Mill (1) + The Barn (2).avi"),
  };
  runner.update(library(files, { show: title("Mills", { kind: "series" }) }), false);
  await runner.start();
  expect(saveNumbers.mock.calls.map(([found]) => found)).toEqual([
    [{ fileId: "each", titleId: "show", season: 1, episode: 1, episodeEnd: 2, isAddition: true }],
  ]);
});

test("new videos follow the name of the episode, also in a folder that is known", async () => {
  const links: unknown[] = [];
  const { backend, asked } = fakeBackend({
    episodes: () => Promise.resolve(MILLS),
    save: (found) => {
      for (const one of found)
        for (const { fileId, link } of one.links)
          links.push([fileId, link.season, link.episode, link.needsReview, link.reviewReason]);
      return Promise.resolve();
    },
  });
  const known = (path: string, more: object) => file(path, { titleId: "show", type: "episode", ...more }); // prettier-ignore
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      {
        // Its own difference must not send every new video to the review.
        old: known("Mills/Mills 5x05 The Red Mill.mkv", {
          season: 1, episode: 1, needsReview: true, reviewReason: "other-number",
        }), // prettier-ignore
        same: file("Mills/Mills 1x02 The Glass Barn.mkv"),
        other: file("Mills/Mills 1x03 The Round Towers (Coast).mkv"),
        bare: file("Mills/Mills 1x04.mkv"),
      },
      { show: title("Mills", { kind: "series" }) },
    ),
    false,
  );
  await runner.start();
  expect(asked).toEqual([]);
  expect(links).toEqual([
    ["same", 1, 2, false, null],
    ["other", 2, 1, true, "other-number"],
    ["bare", 1, 4, false, null],
  ]);
});

test("differences in names are a group of their own in the review", () => {
  const own = (path: string, reviewReason: string) =>
    file(path, { titleId: "show", type: "episode", season: 1, episode: 1, needsReview: true, reviewReason }); // prettier-ignore
  const items = reviewItems(
    library(
      { a: own("A.mkv", "unsure"), b: own("B.mkv", "other-number"), c: own("C.mkv", "other-name"), d: own("D.mkv", "other-number") },
      { show: title("Mills", { kind: "series" }) },
    ),
  ); // prettier-ignore
  expect(items.map(({ files }) => files.map(([id]) => id))).toEqual([["a"], ["b", "d"], ["c"]]);
});

const clip = (name: string): Answer => ({
  ...movie(name),
  kind: "music-video",
  performer: "The Lanterns",
});

test("a new music video is saved with its song, and one from before gets it once", async () => {
  const save = vi.fn<Backend["save"]>(() => Promise.resolve());
  const saveSongs = vi.fn<Backend["saveSongs"]>(() => Promise.resolve());
  const song = vi.fn(() => Promise.resolve({ ...noSong(1), overview: "About it" }));
  const { backend } = fakeBackend({
    ask: (items) => Promise.resolve(items.map(() => clip("Paper Boats"))),
    save,
    song,
    saveSongs,
  });
  const performer = "The Lanterns";
  const known = {
    old: title("Glass Rain", { kind: "music-video", performer }),
    done: title("Harbor", { kind: "music-video", performer, song: { lookedAt: 1 } }),
    unknown: title("Clip", { kind: "music-video" }),
    film: title("Film"),
  };
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ a: file("Paper Boats.mp4") }, known), false);
  await runner.start();
  expect(save.mock.calls[0]![0][0]!.newTitle).toMatchObject({
    name: "Paper Boats",
    overview: "About it",
    song: { lookedAt: 1 },
  });
  expect(saveSongs.mock.calls.map(([songs]) => [...songs.keys()])).toEqual([["old"]]);
  await runner.start();
  expect(song).toHaveBeenCalledTimes(2);
});

test("without Wikipedia, videos are still identified and the songs are tried again later", async () => {
  const { backend, saved } = fakeBackend({
    ask: (items) => Promise.resolve(items.map(() => clip("Paper Boats"))),
    song: () => Promise.reject(new IdentifyError("offline", "Wikipedia could not be reached.")),
  });
  const runner = new Runner();
  runner.connect(backend);
  const old = title("Glass Rain", { kind: "music-video", performer: "The Lanterns" });
  runner.update(library({ a: file("Paper Boats.mp4") }, { old }), false);
  await runner.start();
  expect(saved).toEqual(["a"]);
  expect(runner.getState()).toMatchObject({ problem: { reason: "offline" } });
  expect(runner.getState().retryAt).not.toBeNull();
});

const otters = (n: number) => `Shorts/Film ${n} - Told by Otters.mp4`;
const mixed = () =>
  library(
    {
      r1: file("Clips/Lantern Reviews S01E01.mp4", { titleId: "reviews", type: "episode", season: 1, episode: 1 }),
      l1: file("TV/Lost.S01E01.mkv", { titleId: "lost", type: "episode", season: 1, episode: 1 }),
      o1: file(otters(1), { titleId: "s1", type: "short" }),
      o2: file(otters(2), { titleId: "s2", type: "other" }),
      o2b: file("Shorts/copy.mp4", { titleId: "s2", type: "trailer", role: "trailer" }),
      alone: file("Shorts/Lamp.mp4", { titleId: "lamp", type: "short" }),
      junk: file(otters(3), { titleId: "s3", type: "short" }),
      movie: file("Movies/A.mkv", { titleId: "a", type: "movie" }),
    },
    {
      reviews: title("Lantern Reviews", { kind: "series" }),
      lost: title("Lost", { kind: "series" }),
      s1: title("Film 1", { kind: "short" }),
      s2: title("Film 2", { kind: "other" }),
      s3: title("Film 3", { kind: "short" }),
      lamp: title("Lamp", { kind: "short" }),
      a: title("A"),
    },
    ["junk"],
  ); // prettier-ignore

function groupingBackend(confidence: number, change: Partial<Backend> = {}) {
  const { backend } = fakeBackend(change);
  const { settings } = backend;
  const checked = vi.fn<Backend["webSeriesChecked"]>(() => Promise.resolve());
  const setWebSeries = vi.fn<Backend["setWebSeries"]>(() => Promise.resolve());
  const saveGrouped = vi.fn<Backend["saveGrouped"]>(() => Promise.resolve());
  const askWebSeries = vi.fn<Backend["askWebSeries"]>((entries) => {
    const having = (text: string) =>
      entries.flatMap(({ path }, n) => (path.includes(text) ? [n] : []));
    return Promise.resolve([
      { title: "Lantern Reviews", year: null, confidence: 0.9, entries: having("Lantern") },
      { title: "Told by Otters", year: null, confidence, entries: having("Otters") },
    ]);
  });
  return Object.assign(backend, {
    settings: async () => ({ ...(await settings()), groupWebSeries: true }),
    webSeriesChecked: checked,
    setWebSeries,
    saveGrouped,
    askWebSeries,
  });
}

test("web series are found among what is identified, and only those are changed", async () => {
  const backend = groupingBackend(0.9);
  const runner = new Runner();
  runner.connect(backend);
  runner.update(mixed(), false);
  await runner.start();
  expect(runner.getState().problem).toBeNull();
  expect(backend.askWebSeries.mock.calls).toEqual([
    [
      [
        { path: "Movies/Clips/Lantern Reviews S01E01.mp4", episodes: 1 },
        { path: "Movies/TV/Lost.S01E01.mkv", episodes: 1 },
        { path: `Movies/${otters(1)}` },
        { path: `Movies/${otters(2)}` },
        { path: "Movies/Shorts/Lamp.mp4" },
      ],
      [],
    ],
  ]);
  expect(backend.setWebSeries).toHaveBeenCalledWith(["reviews"]);
  expect(backend.saveGrouped).toHaveBeenCalledTimes(1);
  const [group] = backend.saveGrouped.mock.calls[0]!;
  expect(group.newTitle).toMatchObject({ name: "Told by Otters", kind: "series", isWeb: true });
  expect(group.links.map(({ fileId, link }) => [fileId, link.type, link.needsReview])).toEqual([
    ["o1", "episode", false],
    ["o2", "episode", false],
  ]);
  expect([...group.from]).toEqual([["o1", "s1"], ["o2", "s2"]]); // prettier-ignore
  // The other title still has a trailer.
  expect([...group.emptied]).toEqual(["s1"]);
  expect(backend.webSeriesChecked).toHaveBeenCalledTimes(1);
});

test("a group that Claude doubts goes to Review together", async () => {
  const backend = groupingBackend(0.5);
  const runner = new Runner();
  runner.connect(backend);
  runner.update(mixed(), false);
  await runner.start();
  const [group] = backend.saveGrouped.mock.calls[0]!;
  expect(group.links.map(({ link }) => link.reviewReason)).toEqual(["grouped", "grouped"]);
  const fields = { titleId: "w", type: "episode", needsReview: true, reviewReason: "grouped" };
  const items = reviewItems(
    library(
      { a: file(otters(1), fields), b: file(otters(2), fields) },
      { w: title("Told by Otters", { kind: "series", isWeb: true }) },
    ),
  );
  expect(items.map(({ files }) => files.length)).toEqual([2]);
});

test("the search for web series is repeated when it did not finish, and not when it did", async () => {
  const backend = groupingBackend(0.9);
  backend.askWebSeries.mockRejectedValueOnce(new IdentifyError("claude-limit", "wait"));
  const runner = new Runner();
  runner.connect(backend);
  runner.update(mixed(), false);
  await runner.start();
  expect(backend.webSeriesChecked).not.toHaveBeenCalled();
  await runner.start();
  expect(backend.webSeriesChecked).toHaveBeenCalledTimes(1);

  const { backend: done } = fakeBackend();
  const ask = vi.spyOn(done, "askWebSeries");
  runner.connect(done);
  runner.update(mixed(), false);
  await runner.start();
  expect(ask).not.toHaveBeenCalled();
});

test("concerts and staged musicals are found once, and only the certain ones are moved", async () => {
  const askConcerts = vi.fn<Backend["askConcerts"]>(() =>
    Promise.resolve([
      { n: 1, isMusical: true, performer: null, confidence: 0.9 },
      { n: 2, isMusical: false, performer: "The Lanterns", confidence: 0.95 },
      { n: 3, isMusical: true, performer: null, confidence: 0.4 },
    ]),
  );
  const placeMovies = vi.fn<Backend["placeMovies"]>(() => Promise.resolve());
  const concertsChecked = vi.fn<Backend["concertsChecked"]>(() => Promise.resolve());
  const { backend } = fakeBackend({ askConcerts, placeMovies, concertsChecked });
  const { settings } = backend;
  backend.settings = async () => ({ ...(await settings()), findConcerts: true });
  askConcerts.mockRejectedValueOnce(new IdentifyError("claude-limit", "wait"));
  const runner = new Runner();
  runner.connect(backend);
  const movies = library(
    {
      film: file("Harbor.mkv", { titleId: "h" }),
      two: file("Lanterns Live/cd2.mkv", { titleId: "l" }),
      one: file("Lanterns Live/cd1.mkv", { titleId: "l" }),
      story: file("The Lanterns Story.mkv", { titleId: "s" }),
      known: file("Known.mkv", { titleId: "k" }),
      musical: file("Musical.mkv", { titleId: "m" }),
      short: file("Lamp.mkv", { titleId: "lamp" }),
      junk: file("Junk.mkv", { titleId: "j" }),
      trailer: file("T-trailer.mkv", { titleId: "t", role: "trailer" }),
    },
    {
      h: title("Harbor"),
      l: title("Live"),
      s: title("Story"),
      // Staged musicals were concerts before 0.9.45.
      k: title("Known", { isConcert: true }),
      m: title("Musical", { isMusical: true }),
      lamp: title("Lamp", { kind: "short" }),
      j: title("Junk"),
      t: title("T"),
    },
    ["junk"],
  );
  runner.update(movies, false);
  await runner.start();
  expect(placeMovies).not.toHaveBeenCalled();
  expect(concertsChecked).not.toHaveBeenCalled();
  await runner.start();
  expect(askConcerts.mock.lastCall).toEqual([
    [
      "Movies/Harbor.mkv",
      "Movies/Known.mkv",
      "Movies/Lanterns Live/cd1.mkv",
      "Movies/The Lanterns Story.mkv",
    ],
  ]);
  expect(placeMovies.mock.calls).toEqual([
    [
      new Map([
        ["k", { place: "musicals", performer: null }],
        ["l", { place: "concerts", performer: "The Lanterns" }],
      ]),
    ],
  ]);
  expect(concertsChecked).toHaveBeenCalledTimes(1);
});

test("a concert that a person moved gets its performer, and one on disc without asking Claude", async () => {
  const askPerformers = vi.fn<Backend["askPerformers"]>(() =>
    Promise.resolve([null, "The Lanterns"]),
  );
  const savePerformers = vi.fn<Backend["savePerformers"]>(() => Promise.resolve());
  const none = new Set<string>();
  const noPerformer = {
    has: (id: string) => none.has(id),
    add: (id: string) => void none.add(id),
  };
  const { backend } = fakeBackend({ askPerformers, savePerformers, noPerformer });
  const runner = new Runner();
  runner.connect(backend);
  const moved = { isConcert: true, userFields: ["isConcert", "isMusical"] };
  const concerts = library(
    {
      festival: file("Harbor Festival.mkv", { titleId: "f" }),
      live: file("Harbor/The Lanterns Live.mkv", { titleId: "l" }),
      known: file("Known.mkv", { titleId: "k" }),
      movie: file("Movie.mkv", { titleId: "m" }),
      stage: file("Stage.mkv", { titleId: "s" }),
      junk: file("Junk.mkv", { titleId: "j" }),
    },
    {
      f: title("Harbor Festival", moved),
      l: title("Live", { ...moved, year: 2003 }),
      k: title("Known", { ...moved, performer: "Ada Reed" }),
      m: title("Movie"),
      s: title("Stage", { isMusical: true }),
      j: title("Junk Live", moved),
      disc: title("An Evening with Ada Reed", moved),
      unclear: title("Snow", moved),
    },
    ["junk"],
  );
  runner.update(concerts, false);
  await runner.start();
  await runner.start();
  // Without permission, Claude gets no names from TMDB.
  expect(askPerformers.mock.calls).toEqual([
    [[{ path: "Movies/Harbor Festival.mkv" }, { path: "Movies/Harbor/The Lanterns Live.mkv" }]],
  ]);
  expect(savePerformers.mock.calls).toEqual([
    [new Map([["disc", "Ada Reed"]])],
    [new Map([["l", "The Lanterns"]])],
  ]);
  // It is not asked about at every start.
  expect([...none]).toEqual(["f"]);
});

test("series that were identified before get their English names once", async () => {
  const saveNames = vi.fn<Backend["saveNames"]>(() => Promise.resolve());
  const namesChecked = vi.fn<Backend["namesChecked"]>(() => Promise.resolve());
  const ronja = { name: "Ronja the Robber's Daughter", originalName: "山賊", language: "ja" };
  const details = vi.fn((ref: { id: number }) => Promise.resolve(ref.id === 1 ? ronja : null));
  const { backend } = fakeBackend({ saveNames, namesChecked });
  const settings = await backend.settings();
  backend.settings = () =>
    Promise.resolve({
      ...settings,
      findNames: true,
      sources: { ...settings.sources, tmdb: { details } } as unknown as Sources,
    });
  const known = {
    people: { directors: [], writers: [], actors: [] },
    art: { path: null },
    outline: [],
  };
  const series = (name: string, id: number | null, fields: object) =>
    title(name, {
      kind: "series", tvmaze: { id: 9 }, tmdb: id && { type: "tv", id, fetchedAt: 1 }, ...known, ...fields,
    }); // prettier-ignore
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      {},
      {
        ronja: series("Sanzoku no Musume Ronja", 1, { language: "ja", englishName: "Ronja" }),
        red: series("Reina Roja", null, { language: "es", englishName: "Red Queen" }),
        same: series("Dark", 3, { language: "de", englishName: "Dark" }),
        lost: series("Lost", 4, { language: "en", englishName: "Lost!" }),
        done: series("Red", 5, { language: "es", englishName: "Red!", listedName: "Rojo" }),
      },
    ),
    false,
  );
  await runner.start();
  expect(details.mock.calls.map(([ref]) => ref.id)).toEqual([1]);
  expect(saveNames.mock.calls).toEqual([
    [
      new Map([
        ["ronja", ronja],
        ["red", null],
      ]),
    ],
  ]);
  expect(namesChecked).toHaveBeenCalledTimes(1);
});

test("Claude hears the names of the web series, but none that only TMDB gave", async () => {
  const ask = vi.fn<Backend["ask"]>((items) => Promise.resolve(items.map(() => movie("A"))));
  const { backend } = fakeBackend({ ask });
  const runner = new Runner();
  runner.connect(backend);
  const tmdb = { type: "tv", id: 5, fetchedAt: 1 };
  const web = { kind: "series", isWeb: true };
  runner.update(
    library(
      { a: file("A.mkv") },
      {
        w: title("Told by Otters", web),
        both: title("Lantern Reviews", { ...web, tmdb, tvmaze: { id: 7 } }),
        named: title("Name in TMDB", { ...web, tmdb, tvmaze: { id: 8 }, listedName: "Linterna" }),
        t: title("Only TMDB", { ...web, tmdb }),
        lost: title("Lost", { kind: "series" }),
      },
    ),
    false,
  );
  await runner.start();
  expect(ask.mock.calls[0]![1]).toEqual(["Told by Otters", "Lantern Reviews", "Linterna"]);
});

const videosOf = (...names: string[]) =>
  names.map((name, i) => ({ id: `video${i}`, name, date: `201${i}-03-24` }));
const content = (id: string, name: string, ...names: string[]) => ({
  id, name, channel: name, videos: videosOf(...names), isOfficial: true, isWhole: true,
}); // prettier-ignore
const web = (fields: object = {}) =>
  title("Lantern Reviews", { kind: "series", isWeb: true, ...fields });
const episode = (path: string, fields: object = {}) =>
  file(path, { titleId: "w", type: "episode", ...fields });
const withYoutube = (youtube: object, change: Partial<Backend> = {}) => {
  const { backend } = fakeBackend(change);
  const saveYoutube = vi.fn(() => Promise.resolve());
  const settings = async () => ({ ...(await backend.settings()), youtube: youtube as never });
  const runner = new Runner();
  runner.connect({ ...backend, settings, saveYoutube, ...change });
  return { runner, saveYoutube };
};

test("a web series is looked for in YouTube once, and again when it has more videos", async () => {
  const found = content("PL1", "Lantern Reviews", "The Mill", "The Ferry");
  const search = vi.fn(() => Promise.resolve([{ id: "PL1", name: "", channel: "" }]));
  const load = vi.fn(() => Promise.resolve(found));
  const { runner, saveYoutube } = withYoutube({ search, load });
  const files = {
    a: episode("Lantern Reviews - The Mill.mp4"),
    // A numbered episode has its place already.
    b: episode("Lantern Reviews S01E01.mp4", { season: 1, episode: 1 }),
  };
  runner.update(library(files, { w: web(), tv: title("Harbor", { kind: "series" }) }), false);
  await runner.start();
  await runner.start();
  expect(search).toHaveBeenCalledTimes(1);
  expect(saveYoutube.mock.calls).toEqual([["w", { content: found }]]);

  runner.update(library(files, { w: web({ youtube: { listId: "PL1" } }) }), false);
  await runner.start();
  expect(search).toHaveBeenCalledTimes(1);

  // It was not found when it had one video, and now it has two.
  const more = { ...files, c: episode("Lantern Reviews - The Tower.mp4") };
  runner.update(library(more, { w: web({ youtube: { listId: null, videos: 1 } }) }), false);
  await runner.start();
  expect(search).toHaveBeenCalledTimes(2);
  // A person wants none.
  const none = { youtube: { listId: null, videos: 0 }, userFields: ["youtube"] };
  const most = { ...more, d: episode("Lantern Reviews - The Lamp.mp4") };
  runner.update(library(most, { w: web(none) }), false);
  await runner.start();
  expect(search).toHaveBeenCalledTimes(2);
});

test("videos from YouTube are fetched again in time, or else removed", async () => {
  const day = 24 * 3_600_000;
  const due = [
    { titleId: "new", listId: "PL1", fetchedAt: Date.now() - 8 * day },
    { titleId: "old", listId: "PL2", fetchedAt: Date.now() - 29 * day },
  ];
  const youtubeDue = () => Promise.resolve(due);
  const load = vi.fn(({ id }: { id: string }) =>
    Promise.resolve(id === "PL1" ? content("PL1", "A", "B") : null),
  );
  const fine = withYoutube({ load }, { youtubeDue });
  fine.runner.update(library({}), false);
  await fine.runner.start();
  // The second list is not there any more.
  expect(fine.saveYoutube.mock.calls).toEqual([
    ["new", { content: content("PL1", "A", "B") }],
    ["old", "gone"],
  ]);

  const fail = vi.fn(() => Promise.reject(new LookupError("failed", "Used up.")));
  const failing = withYoutube({ load: fail }, { youtubeDue });
  failing.runner.update(library({}), false);
  await failing.runner.start();
  expect(fail).toHaveBeenCalledTimes(1);
  expect(failing.saveYoutube.mock.calls).toEqual([["old", "gone"]]);
  expect(failing.runner.getState()).toMatchObject({ problem: null, youtubeProblem: "Used up." });
});

const song = (fields: object = {}) =>
  title("Song", {
    kind: "music-video",
    performer: "The Lanterns",
    song: { lookedAt: 1, ...fields },
  });
const COVER = { of: "album", releaseGroup: "11111111-1111-4111-8111-111111111111" } as const;

test("what a person grouped under Other is not looked through for web series", () => {
  const lib = library(
    {
      a: file("Finch/a.mp4", { titleId: "group", type: "episode" }),
      b: file("Finch/b.mp4", { titleId: "group", type: "episode" }),
      c: file("c.mp4", { titleId: "clip", type: "other" }),
    },
    { group: title("Dana Finch", { kind: "other" }), clip: title("Clip", { kind: "other" }) },
  );
  expect(webCandidates(lib).map(({ titleId }) => titleId)).toEqual(["clip"]);
});

test("covers come before still images, and are looked for once", async () => {
  const lib = library(
    {
      a: file("a.mp4", { titleId: "found" }),
      b: file("b.mp4", { titleId: "none" }),
      c: file("c.mp4", { titleId: "has" }),
      d: file("d.mp4", { titleId: "waiting" }),
    },
    {
      found: song(),
      none: song(),
      has: song({ cover: COVER }),
      waiting: title("New", { kind: "music-video", performer: "The Lanterns" }),
    },
  );
  expect(coversWanted(lib)).toEqual(["found", "none"]);
  // A song that was not looked up yet may still get a cover.
  expect(wantStill(lib, { has: () => false } as never).map(([id]) => id)).toEqual(["a", "b"]);

  const steps: string[] = [];
  const step = (name: string) => (steps.push(name), Promise.resolve());
  const { backend } = fakeBackend();
  const settings = await backend.settings();
  const runner = new Runner();
  runner.connect({
    ...backend,
    settings: () => Promise.resolve({ ...settings, findCovers: true }),
    covers: (ids) => Promise.resolve(new Map(ids.slice(0, 1).map((id) => [id, COVER]))),
    saveCovers: (covers) => {
      runner.update(
        { ...lib, titles: new Map(lib.titles).set("found", song({ cover: COVER })) },
        true,
      );
      return step(`covers ${[...covers.keys()].join()}`);
    },
    coversChecked: () => step("checked"),
    saveSongs: (songs) => step(`songs ${[...songs.keys()].join()}`),
    saveStills: (stills) => step(`stills ${stills.map((still) => still.fileId).join()}`),
  });
  runner.update(lib, false);
  await runner.start();
  expect(steps).toEqual(["covers found", "checked", "songs waiting", "stills b"]);
});

test("an archive that is out of reach stops nothing else", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { backend, saved } = fakeBackend();
  const settings = await backend.settings();
  const covers = vi.fn(() => Promise.reject(new LookupError("offline", "Away")));
  const coversChecked = vi.fn(() => Promise.resolve());
  const runner = new Runner();
  runner.connect({
    ...backend, covers, coversChecked,
    settings: () => Promise.resolve({ ...settings, findCovers: true }),
  }); // prettier-ignore
  runner.update(
    library({ a: file("a.mp4", { titleId: "t" }), b: file("b.mkv") }, { t: song() }),
    false,
  );
  await runner.start();
  await runner.start();
  expect(saved).toEqual(["b"]);
  expect(covers).toHaveBeenCalledTimes(1);
  expect(coversChecked).not.toHaveBeenCalled();
  expect(runner.getState().problem).toBeNull();
});

test("songs that are out of reach do not hold up still images", async () => {
  const stills = vi.fn(() => Promise.resolve());
  const { backend } = fakeBackend({
    song: () => Promise.reject(new LookupError("offline", "Away")),
    saveStills: stills,
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(
    library(
      { a: file("a.mp4", { titleId: "new" }), b: file("b.mkv", { titleId: "film" }) },
      { new: title("New", { kind: "music-video", performer: "X" }), film: title("Film") },
    ),
    false,
  );
  await runner.start();
  expect(stills).toHaveBeenCalledWith([expect.objectContaining({ fileId: "b" })]);
  expect(runner.getState().problem?.reason).toBe("offline");
});

test("a missing cover is told apart from an archive that is out of reach", async () => {
  const single = { of: "single", releaseGroup: "22222222-2222-4222-8222-222222222222" } as const;
  const asked: string[] = [];
  let isUp = true;
  const find = coverFinder((address) => {
    asked.push(address);
    return Promise.resolve(isUp && !address.includes(COVER.releaseGroup));
  });
  expect(await find([])).toBeNull();
  expect(await find([COVER, single])).toEqual(single);
  expect(await find([COVER])).toBeNull();
  expect(asked).toHaveLength(3); // the missing one, a known one, and the single

  isUp = false;
  const other = { ...COVER, releaseGroup: "33333333-3333-4333-8333-333333333333" };
  await expect(find([other])).rejects.toMatchObject({ reason: "offline" });
  isUp = true;
  await expect(find([other])).rejects.toMatchObject({ reason: "offline" }); // left alone for a while
  vi.advanceTimersByTime(3_600_000);
  expect(await find([other])).toEqual(other);
});

/** A library with a review list: a guess, two episodes of a corrected series, and a decided video. */
const reviewList = () =>
  library(
    {
      a: file("A.mkv", { titleId: "ta", type: "movie", needsReview: true, reviewReason: "unsure" }),
      b: file("B.mkv", { titleId: "tb", type: "movie", needsReview: true, reviewReason: "unsure" }),
      fixed: file("Show/Show.S01E01.mkv", { titleId: "right", type: "episode", season: 1, episode: 1 }),
      late: file("Show/Show.S01E02.mkv", { titleId: "wrong", type: "episode", season: 1, episode: 2, needsReview: true }),
      done: file("Done.mkv", { titleId: "td", type: "movie" }),
      new: file("New.mkv"),
    },
    {
      ta: title("A?"), tb: title("B?"), td: title("Done"),
      right: title("Right", { kind: "series" }), wrong: title("Wrong", { kind: "series" }),
    },
  ); // prettier-ignore

test("the review list is tried again, and only what is certain is changed", async () => {
  const saveRetried = vi.fn<Backend["saveRetried"]>((found) =>
    Promise.resolve(new Set(found.flatMap(({ links }) => links.map(({ fileId }) => fileId)))),
  );
  const { backend, saved, asked } = fakeBackend({ saveRetried });
  const ask: Backend["ask"] = (items) => {
    asked.push(items.map((item) => item.files[0]!.path));
    return Promise.resolve(
      items.map((item): Answer => {
        const isA = item.files[0]!.path === "A.mkv";
        return { kind: "short", role: "main", title: "Found", confidence: isA ? 0.9 : 0.3 };
      }),
    );
  };
  const runner = new Runner();
  runner.connect({ ...backend, ask });
  runner.update(reviewList(), false);
  await runner.retry(["b", "a", "late", "done", "gone"]);

  // The series was corrected by a person for another episode, so nothing is asked about it.
  expect(asked).toEqual([["A.mkv", "B.mkv"]]);
  const links = saveRetried.mock.calls.flatMap(([found]) => found.flatMap((one) => one.links));
  expect(links).toMatchObject([
    { fileId: "late", from: "wrong", siblings: ["late"], link: { titleId: "right", episode: 2 } },
    { fileId: "a", from: "ta", siblings: ["a"], link: { needsReview: false } },
  ]);
  // The new title came from either answer, and is there for the certain one.
  expect(saveRetried.mock.calls[1]![0][0]!.newTitle).toMatchObject({ name: "Found" });
  const { retry, working } = runner.getState();
  expect(retry).toEqual({ waiting: new Set(), done: 5, settled: 2 });
  // Identification is off, so the new video waits.
  expect([working, saved]).toEqual([null, []]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toHaveLength(1);
});

test("a retry waits for Claude's limit, can be stopped, and takes more videos along", async () => {
  let limited = true;
  const { backend, asked } = fakeBackend();
  const runner = new Runner();
  const ask: Backend["ask"] = (items, webSeries) => {
    if (limited) return Promise.reject(new IdentifyError("claude-limit", "Limit"));
    // Chosen while the first one is asked about.
    if (asked.length === 0) void runner.retry(["b"]);
    return backend.ask(items, webSeries);
  };
  runner.connect({ ...backend, ask });
  runner.update(reviewList(), false);
  await runner.retry(["a"]);
  expect(runner.getState()).toMatchObject({ problem: { reason: "claude-limit" } });
  expect(runner.getState().retry!.waiting).toEqual(new Set(["a"]));
  limited = false;
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  await vi.waitFor(() => expect(runner.getState().working).toBeNull());
  expect(asked).toEqual([["A.mkv"], ["B.mkv"]]);
  expect(runner.getState()).toMatchObject({
    problem: null,
    retry: { done: 2, waiting: new Set() },
  });

  limited = true;
  await runner.retry(["a"]);
  await runner.stopRetry();
  limited = false;
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  expect(asked).toHaveLength(2);
  expect(runner.getState()).toMatchObject({ problem: null, retry: { done: 0 } });
});

test("with identification on, the review list comes before new videos", async () => {
  const { backend, asked } = fakeBackend();
  const runner = new Runner();
  runner.connect(backend);
  runner.update(reviewList(), true);
  await runner.retry(["a"]);
  expect(asked).toEqual([["A.mkv"], ["New.mkv"]]);
});

const day = (name: string, season: number, number: number) => ({
  season, episode: number, name, airDate: null, overview: null, runtimeMinutes: null,
}); // prettier-ignore
const withTvdb = (tvdb: object, change: Partial<Backend> = {}) => {
  const { backend, asked } = fakeBackend(change);
  const saveTvdb = vi.fn<Backend["saveTvdb"]>(() => Promise.resolve());
  const settings = async () => ({ ...(await backend.settings()), tvdb: tvdb as never });
  const runner = new Runner();
  runner.connect({ ...backend, settings, saveTvdb, ...change });
  return { runner, saveTvdb, asked };
};

test("series in the library with videos outside their list are looked for in TheTVDB once, without Claude", async () => {
  const lists: Record<number, object[]> = {
    1: [day("Harbor", 1, 1)],
    2: [day("The Mill", 1, 1), day("The Tower", 1, 2)],
  };
  const search = vi.fn(() =>
    Promise.resolve([1, 2].map((id) => ({ id, names: ["Lantern Reviews"], year: null }))),
  );
  const episodes = vi.fn((id: number) => Promise.resolve(lists[id]));
  const { runner, saveTvdb, asked } = withTvdb({ search, episodes });
  const files = {
    a: episode("Lantern Reviews - The Mill.mp4"),
    b: episode("Lantern Reviews S01E01.mp4", { season: 1, episode: 1 }),
    gone: episode("Lantern Reviews - The Pond.mp4", { status: "missing" }),
    whole: file("Harbor S01E01.mp4", { titleId: "tv", type: "episode", season: 1, episode: 1 }),
  };
  const tv = title("Harbor", { kind: "series", outline: ["1x1-9"] });
  runner.update(library(files, { w: web({ outline: ["1x1"] }), tv }), false);
  await runner.start();
  await runner.start();
  expect(asked).toEqual([]);
  expect(search).toHaveBeenCalledTimes(1);
  expect(saveTvdb.mock.calls).toEqual([
    [
      "w",
      { id: 2, isGuess: true, episodes: lists[2] },
      { all: ["a", "b", "gone"], counted: new Set(["a", "b"]) },
    ],
  ]);

  // TheTVDB had no better list for one video, and now there are two.
  const more = { ...files, c: episode("Lantern Reviews - The Tower.mp4") };
  const looked = (videos: number, id: number | null = null) => ({
    w: web({ outline: ["1x1"], tvdb: { id, videos } }),
  });
  runner.connect(null);
  const again = withTvdb({ search, episodes });
  again.runner.update(library(more, looked(2)), false);
  await again.runner.start();
  again.runner.update(library(more, looked(0, 2)), false);
  await again.runner.start();
  expect(again.saveTvdb).not.toHaveBeenCalled();
  again.runner.update(library(more, looked(1)), false);
  await again.runner.start();
  expect(again.saveTvdb).toHaveBeenCalledTimes(1);
});

/** A series that shares its translated name with a foreign one, whose episodes have other titles. */
const MISTY = ["הרי הערפל/הרי הערפל - פרק 1.mpg", "הרי הערפל/הרי הערפל - פרק 2 (720p).mp4"];
const ofW = (paths: string[], numbered = true) =>
  Object.fromEntries(
    paths.map((path, i) => [`v${i}`, episode(path, numbered ? { season: 1, episode: i + 1 } : {})]),
  );
const foreign = [day("Pilot", 1, 1), day("The Mill", 1, 2), day("The Tower", 1, 3)];

test("a list from TheTVDB needs more than the same name", async () => {
  const lists = async (paths: string[], year: number | null, otherYear: number | null) => {
    const search = () =>
      Promise.resolve([{ id: 2, names: ["Other", "הרי הערפל"], year: otherYear }]);
    const { runner, saveTvdb } = withTvdb({ search, episodes: () => Promise.resolve(foreign) });
    const w = title("הרי הערפל", { kind: "series", year });
    runner.update(library(ofW(paths), { w }), false);
    await runner.start();
    runner.connect(null);
    expect(saveTvdb).toHaveBeenCalledTimes(1);
    return saveTvdb.mock.calls[0]![1];
  };
  const list = { id: 2, isGuess: true, episodes: foreign };
  expect(await lists(MISTY, null, 2012)).toBeNull();
  expect(await lists(MISTY, 2000, 2012)).toBeNull();
  expect(await lists(MISTY, 2012, 2012)).toEqual(list);
  expect(await lists(["הרי הערפל - The Mill.mp4"], null, 2012)).toEqual(list);
  expect(await lists(["הרי הערפל S01E02 The Mill.mp4"], null, 2012)).toEqual(list);
});

test("a list from TheTVDB that only the name spoke for is taken back once", async () => {
  const dropped = async (paths: string[], fields: object = {}) => {
    const dropTvdb = vi.fn<Backend["dropTvdb"]>(() => Promise.resolve());
    const { backend } = fakeBackend({
      dropTvdb,
      episodes: () => Promise.resolve(foreign.map((one) => ({ ...one, airDate: "2012-03-15" }))),
    });
    const runner = new Runner();
    runner.connect(backend);
    const w = title("הרי הערפל", {
      kind: "series", tvdb: { id: 2, videos: 0 }, outline: ["1x1-3"], episodeNames: ["1x1 Pilot\nThe Mill\nThe Tower"], ...fields,
    }); // prettier-ignore
    runner.update(library(ofW(paths), { w }), false);
    await runner.start();
    await runner.start();
    runner.connect(null);
    return dropTvdb.mock.calls;
  };
  expect(await dropped(MISTY)).toEqual([["w", 2]]);
  // A person can have given it the right year before.
  expect(await dropped(MISTY, { year: 2000 })).toEqual([["w", 2]]);
  expect(await dropped(MISTY, { year: 2012 })).toEqual([]);
  expect(await dropped(["הרי הערפל S01E02 The Mill.mp4"])).toEqual([]);
  expect(await dropped(["הרי הערפל - The Mill.mp4"])).toEqual([]);
});

test("a page of repeats that no source knows joins the show that lists them, once and without Claude", async () => {
  const mills = {
    ref: null, tvmaze: { id: 7, posterPath: null }, name: "Mills", originalName: "Mills", englishName: "Mills",
    listedName: null, language: "en", country: "Israel", year: 2001, genres: [], overview: null, minimumAge: null,
    ratingLabel: null, posterPath: null, seasons: [1], isEnded: false, names: ["Mills"],
    runtimeMinutes: null, episodeCounts: new Map([[1, 3]]), external: { imdb: null, tvdb: null },
    episodes: [day("Harbor", 1, 1), day("Valley", 1, 2), day("Revisited - Harbor", 1, 3)],
  }; // prettier-ignore
  const search = vi.fn((name: string) =>
    Promise.resolve(name === "Mills" ? [{ ...mills, ...mills.tvmaze }] : []),
  );
  const saveRetried = vi.fn<Backend["saveRetried"]>(() => Promise.resolve(new Set()));
  const { backend, asked } = fakeBackend({ saveRetried });
  const settings = async () => ({
    ...(await backend.settings()),
    sources: {
      tmdb: { findSeries: () => Promise.resolve(null), search: () => Promise.resolve([]) },
      tvmaze: { search, details: () => Promise.resolve(mills) },
    } as unknown as Sources,
  });
  const runner = new Runner();
  runner.connect({ ...backend, settings });
  const fields = { type: "episode", season: 1, episode: 1, needsReview: true, reviewReason: "not-found" }; // prettier-ignore
  const path = (show: string) => `${show}/${show} - 1x01 - Harbor.mkv`;
  const series = (name: string) => title(name, { kind: "series" });
  runner.update(
    library(
      {
        a: file(path("Mills Revisited"), { titleId: "m", ...fields }),
        // A person said that this page is right.
        b: file(path("Kite Revisited"), { titleId: "k", ...fields, needsReview: false }),
      },
      { m: series("Mills Revisited"), k: series("Kite Revisited") },
    ),
    false,
  );
  await runner.start();
  await runner.start();
  expect(asked).toEqual([]);
  expect(search.mock.calls.flat()).not.toContain("Kite");
  expect(saveRetried).toHaveBeenCalledTimes(1);
  expect(saveRetried.mock.calls[0]![0]).toMatchObject([
    {
      newTitle: { name: "Mills" },
      links: [
        { fileId: "a", from: "m", siblings: ["a"], link: { season: 1, episode: 3, needsReview: false } },
      ],
    },
  ]); // prettier-ignore
});

test("a series that came back as another show gets its episodes once, without a key", async () => {
  const show = (id: number, year: number, season: number, name: string) => ({
    ref: null, tvmaze: { id, posterPath: null }, name: "Harbor", originalName: "Harbor", englishName: "Harbor",
    listedName: null, language: "en", country: "Israel", year, genres: [], overview: null, minimumAge: null,
    ratingLabel: null, posterPath: null, seasons: [season], isEnded: id === 1, names: ["Harbor"],
    runtimeMinutes: null, episodeCounts: new Map([[season, 1]]), external: { imdb: null, tvdb: null },
    episodes: [{ ...day(name, season, 1), airDate: `${year}-01-01` }],
  }); // prettier-ignore
  const shows = [show(1, 2001, 1, "The Mill"), show(2, 2020, 1, "My Return")];
  const search = vi.fn(() => Promise.resolve(shows.map(({ tvmaze, ...one }) => ({ ...one, ...tvmaze })))); // prettier-ignore
  const saveRefreshed = vi.fn<Backend["saveRefreshed"]>(() => Promise.resolve());
  const { backend, asked } = fakeBackend({ saveRefreshed });
  const settings = async () => ({
    ...(await backend.settings()),
    sources: {
      tmdb: { findSeries: () => Promise.resolve(null) },
      tvmaze: { search, details: (id: number) => Promise.resolve(shows[id - 1]) },
    } as unknown as Sources,
  });
  const runner = new Runner();
  runner.connect({ ...backend, settings });
  const one = (season: number) =>
    file(`Harbor/Harbor ${season}x01.mkv`, { titleId: "h", type: "episode", season, episode: 1 });
  const h = (outline: string[]) =>
    title("Harbor", { kind: "series", tvmaze: { id: 1 }, outline, episodeNames: [], people: {}, art: { path: null } }); // prettier-ignore
  runner.update(library({ a: one(1) }, { h: h(["1x1"]) }), false);
  await runner.start();
  expect(search).not.toHaveBeenCalled();

  runner.update(library({ a: one(1), b: one(2) }, { h: h(["1x1"]) }), false);
  await runner.start();
  await runner.start();
  expect(asked).toEqual([]);
  expect(saveRefreshed).toHaveBeenCalledTimes(1);
  expect(saveRefreshed.mock.calls[0]![0]).toMatchObject([
    {
      id: "h",
      tvdb: null,
      details: { isEnded: false },
      episodes: [
        { season: 1, name: "The Mill" },
        { season: 2, name: "My Return" },
      ],
    },
  ]);
});

test("a key for TheTVDB that stopped working holds up nothing and changes no list", async () => {
  const refuse = vi.fn(() => Promise.reject(new LookupError("key", "Refused.")));
  const saveRefreshed = vi.fn<Backend["saveRefreshed"]>(() => Promise.resolve());
  const due = [{ id: "w", tmdb: null, tvmaze: null, tvdb: 5 }];
  const toRefresh = vi.fn(() => Promise.resolve([] as typeof due)).mockResolvedValueOnce(due);
  const { runner, saveTvdb, asked } = withTvdb(
    { search: refuse, episodes: refuse },
    { toRefresh, saveRefreshed },
  );
  const files = {
    a: episode("Lantern Reviews - The Mill.mp4"),
    b: file("Harbor - The Tower.mp4", { titleId: "tv", type: "episode" }),
    new: file("New.mp4"),
  };
  runner.update(
    library(files, { w: web({ tvdb: { id: 5 } }), tv: title("Harbor", { kind: "series" }) }),
    false,
  );
  await runner.start();
  await runner.start();
  expect(refuse).toHaveBeenCalledTimes(1);
  expect(asked).toHaveLength(1);
  expect(saveTvdb).not.toHaveBeenCalled();
  expect(saveRefreshed.mock.calls).toEqual([
    [[{ id: "w", details: null, tvdb: 5, episodes: null }]],
  ]);
  expect(runner.getState()).toMatchObject({ problem: null, tvdbProblem: "Refused." });

  // Another key is tried at once.
  runner.tvdbChanged();
  await vi.advanceTimersByTimeAsync(1);
  expect(refuse).toHaveBeenCalledTimes(2);
});

test("a new video of a series with the list of TheTVDB gets its number from there", async () => {
  const links: unknown[] = [];
  const { runner } = withTvdb(
    {},
    {
      ask: (items) =>
        Promise.resolve(
          items.map((): Answer => ({
            kind: "series", web: true, role: "main", title: "Lantern Reviews", season: 1, episode: 7, confidence: 0.9,
          })),
        ),
      episodes: () => Promise.resolve([day("The Mill", 3, 2)]),
      save: (found) => {
        links.push(...found.flatMap((one) => one.links.map(({ fileId, link }) => [fileId, link.season, link.episode])));
        return Promise.resolve();
      },
    },
  ); // prettier-ignore
  const files = {
    a: file("Lantern Reviews - The Mill.mp4"),
    b: file("Lantern Reviews - Pond.mp4"),
  };
  runner.update(library(files, { w: web({ tvdb: { id: 5 } }) }), false);
  await runner.start();
  expect(links.toSorted()).toEqual([
    ["a", 3, 2],
    ["b", null, null],
  ]);
});

const picture = (from: NewPicture["from"], jpegBase64: string): NewPicture => ({
  from, jpegBase64, page: null, seconds: null, width: 400, height: from === "web" ? 600 : 225, showsName: false,
}); // prettier-ignore

test("a better picture is looked for once, for titles whose name is certain and not private", () => {
  const wanted = (fileFields: object, titleFields: object, fileMore: object = {}) =>
    wantPictures(
      library(
        { f: file("A.mkv", { titleId: "t", ...fileFields, ...fileMore }) },
        { t: title("A", titleFields) },
      ),
    ).length;
  expect(wanted({}, {})).toBe(1);
  expect(wanted({ hasThumbnail: true }, {})).toBe(1);
  expect(wanted({ needsReview: true }, {})).toBe(0);
  expect(wanted({ status: "missing" }, {})).toBe(0);
  expect(wanted({}, { kind: "home-video" })).toBe(0);
  expect(wanted({}, { tmdb: { type: "movie", id: 1, fetchedAt: 1, posterPath: "/a.jpg" } })).toBe(
    0,
  );
  const settled = { picture: { state: "settled", changedAt: 1 } };
  expect(wanted({ hasThumbnail: true }, settled)).toBe(0);
  // After a backup was restored.
  expect(wanted({}, settled)).toBe(1);
  expect(wanted({}, { picture: { state: "none", changedAt: 1 } })).toBe(0);
});

test("the picture goes to the file whose still image is shown", () => {
  const some = library(
    {
      extra: file("A/a trailer.mkv", { titleId: "t", role: "trailer", hasThumbnail: true }),
      second: file("A/part 10.mkv", { titleId: "t", hasThumbnail: true }),
      first: file("A/part 9.mkv", { titleId: "t" }),
    },
    { t: title("A") },
  );
  expect(wantPictures(some)).toMatchObject([{ fileId: "second", file: { path: "A/part 9.mkv" } }]);
});

test("all pictures that were found are saved, with the best one chosen", async () => {
  const savePictures = vi.fn<Backend["savePictures"]>(() => Promise.resolve());
  const findPages = vi.fn<Backend["findPages"]>((titles) =>
    Promise.resolve(titles.map(({ name }) => (name === "Known" ? ["https://example.com/"] : []))),
  );
  const { backend } = fakeBackend({
    findPages,
    savePictures,
    isReachable: ({ path }) => Promise.resolve(path !== "Away.mkv"),
    webPictures: () => Promise.resolve([picture("web", "poster")]),
    videoPictures: ({ path }) =>
      Promise.resolve([picture("title", `${path} title`), picture("video", `${path} still`)]),
  });
  const runner = new Runner();
  runner.connect(backend);
  const titled = (titleId: string) => ({ titleId, hasThumbnail: true });
  runner.update(
    library(
      {
        a: file("Known.mkv", titled("known")),
        b: file("Unknown.mkv", titled("unknown")),
        c: file("Away.mkv", titled("away")),
      },
      { known: title("Known"), unknown: title("Unknown"), away: title("Away") },
    ),
    false,
  );
  // Also while identification is off.
  await runner.findPictures(true);
  expect(findPages.mock.calls.map(([titles]) => titles.map(({ name }) => name))).toEqual([
    ["Known", "Unknown"],
  ]);
  const [found] = savePictures.mock.calls[0]!;
  expect(
    found.map(({ titleId, pictures, chosen }) => [titleId, pictures[chosen!]!.jpegBase64]),
  ).toEqual([
    ["known", "poster"],
    ["unknown", "Unknown.mkv title"],
  ]);
  expect(found[0]!.pictures).toHaveLength(3);
  expect(runner.getState()).toMatchObject({ working: null, picturesFirst: false });
});

test("posters come after new videos, unless a person asks for them first", async () => {
  const order: string[] = [];
  const { backend } = fakeBackend({
    ask: (items) => {
      order.push("identify");
      return Promise.resolve(items.map((item) => movie(item.files[0]!.path)));
    },
    findPages: (titles) => {
      order.push("posters");
      return Promise.resolve(titles.map(() => []));
    },
  });
  const all = library(
    { a: file("New.mkv"), b: file("Known.mkv", { titleId: "known", hasThumbnail: true }) },
    { known: title("Known") },
  );
  for (const first of [false, true]) {
    const runner = new Runner();
    runner.connect(backend);
    runner.update(all, true);
    await (first ? runner.findPictures(true) : runner.start());
    runner.stop();
  }
  expect(order).toEqual(["identify", "posters", "posters", "identify"]);
});

test("without a free search of the web, the video itself still gives a picture", async () => {
  const savePictures = vi.fn<Backend["savePictures"]>(() => Promise.resolve());
  const { backend } = fakeBackend({
    findPages: () => Promise.resolve(null),
    videoPictures: () => Promise.resolve([picture("video", "still")]),
    savePictures,
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(library({ a: file("A.mkv", { titleId: "a" }) }, { a: title("A") }), false);
  await runner.findPictures(true);
  expect(savePictures.mock.calls[0]![0]).toMatchObject([{ titleId: "a", chosen: 0 }]);
});

test("each album folder is checked once, and a MusicBrainz out of reach holds up nothing", async () => {
  const track = (name: string) =>
    title(name, { kind: "music-video", performer: "Ada Reed", song: { lookedAt: 1, cover: null } });
  const now = library(
    {
      a: { ...file("Ada Reed/Winter/01 Snow.m4a"), titleId: "a", hasThumbnail: true },
      b: { ...file("Ada Reed/Autumn/01 Rain.m4a"), titleId: "b", hasThumbnail: true },
    },
    { a: track("Snow"), b: track("Rain") },
  );
  const saved: string[] = [];
  let isAway = false;
  const checkAlbum = vi.fn<Backend["checkAlbum"]>((folder) =>
    isAway
      ? Promise.reject(new LookupError("offline", "Away."))
      : Promise.resolve({
          of: albumStamp(folder), checkedAt: Date.now(), result: "fits", releaseGroup: null, year: null, misfits: [],
        }),
  ); // prettier-ignore
  const { backend } = fakeBackend({
    checkAlbum,
    saveAlbums: (found) => {
      saved.push(...found.keys());
      return Promise.resolve();
    },
  });
  const runner = new Runner();
  runner.connect(backend);
  runner.update(now, false);
  await runner.start();
  await runner.start();
  expect(saved).toEqual(["r/ada reed/autumn", "r/ada reed/winter"]);
  expect(checkAlbum).toHaveBeenCalledTimes(2);

  isAway = true;
  runner.connect(backend);
  runner.update(now, false);
  await runner.start();
  await runner.start();
  expect(checkAlbum).toHaveBeenCalledTimes(3);
  expect(runner.getState().problem).toBeNull();
  runner.stop();
});

describe("OMDb", () => {
  const settingsWith = (
    lookUp: (imdbId: string) => Promise<OmdbAnswer | null>,
    imdbId = vi.fn(),
  ) => ({
    settings: () =>
      Promise.resolve({
        country: "US",
        groupWebSeries: false,
        findCovers: false,
        findConcerts: false,
        findNames: false,
        findPairs: false,
        youtube: null,
        tvdb: null,
        omdb: { title: lookUp },
        sources: {
          tmdb: {
            trailers: () => Promise.resolve({ videos: [], companies: [] }),
            imdbId: imdbId.mockImplementation(({ id }: { id: number }) =>
              Promise.resolve(id === 9 ? null : `tt${id}`),
            ),
          },
          tvmaze: {
            details: (id: number) =>
              Promise.resolve({ external: { imdb: `tt5${id}`, tvdb: null } }),
          },
        } as unknown as Sources,
      }),
  });
  const inTmdb = (id: number, fields: object = {}) =>
    title(`Movie ${id}`, {
      year: 1990, filmSeries: {}, people: {}, art: {}, tmdb: { type: "movie", id, fetchedAt: 1 }, ...fields,
    }); // prettier-ignore
  const answer: OmdbAnswer = {
    imdb: 7.4, votes: 10, rottenTomatoes: 81, metacritic: null, awards: null, boxOffice: null, rated: null,
    genres: [], plot: null, directors: [], actors: [], posterPath: null,
  }; // prettier-ignore
  const known = (of: string, checkedAt = Date.now()) => ({
    ...answer,
    ratingLabel: null,
    of,
    checkedAt,
    imdbId: "tt77",
  });
  const oneDay = 24 * 3_600_000;

  test("they are looked up once by the number in IMDb, and those of removed titles go", async () => {
    const omdb = vi.fn((imdbId: string) => Promise.resolve(imdbId === "tt2" ? null : answer));
    const imdbId = vi.fn();
    const saved: [string, OmdbFound | null][] = [];
    const { backend } = fakeBackend({
      ...settingsWith(omdb, imdbId),
      saveOmdb: (found) => {
        saved.push(...found);
        return Promise.resolve();
      },
    });
    const now = {
      ...library(
        {},
        {
          a: inTmdb(1), b: inTmdb(2), unknown: inTmdb(9), fresh: inTmdb(3), old: inTmdb(4), corrected: inTmdb(5),
          show: title("Show", { kind: "series", people: {}, art: {}, outline: [], episodeNames: [], tvmaze: { id: 6 } }),
          song: title("Song"),
        },
      ),
      omdb: new Map([
        ["fresh", known("m3", Date.now() - 100 * oneDay)],
        ["old", known("m4", Date.now() - 200 * oneDay)],
        ["corrected", known("m50")],
        ["gone", known("m8")],
      ]),
    }; // prettier-ignore
    const runner = new Runner();
    runner.connect(backend);
    runner.update(now, false);
    await runner.start();
    expect(omdb.mock.calls.map(([id]) => id).toSorted()).toEqual([
      "tt1",
      "tt2",
      "tt5",
      "tt56",
      "tt77",
    ]);
    // The number of one that is only old was known.
    expect(imdbId).not.toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
    const byId = new Map(saved);
    expect([...byId.keys()].toSorted()).toEqual([
      "a",
      "b",
      "corrected",
      "gone",
      "old",
      "show",
      "unknown",
    ]);
    expect(byId.get("a")).toMatchObject({ of: "m1", imdbId: "tt1", answer });
    expect(byId.get("b")).toMatchObject({ imdbId: "tt2", answer: null });
    expect(byId.get("unknown")).toMatchObject({ imdbId: null, answer: null });
    expect(byId.get("show")).toMatchObject({ of: "v6", imdbId: "tt56" });
    expect(byId.get("gone")).toBeNull();
    // The library shows them only a moment later.
    await runner.start();
    expect(omdb).toHaveBeenCalledTimes(5);
  });

  test("a limit that another step reaches does not hold them up", async () => {
    const saveOmdb = vi.fn<Backend["saveOmdb"]>(() => Promise.resolve());
    const backend = groupingBackend(0.9, { saveOmdb });
    backend.askWebSeries.mockRejectedValue(new IdentifyError("claude-limit", "wait"));
    const { settings } = backend;
    const ours = await settingsWith(() => Promise.resolve(answer)).settings();
    backend.settings = async () => ({
      ...(await settings()),
      omdb: ours.omdb,
      sources: ours.sources,
    });
    const now = mixed();
    const runner = new Runner();
    runner.connect(backend);
    runner.update(
      { ...now, titles: new Map([...now.titles, ...library({}, { m: inTmdb(1) }).titles]) },
      false,
    );
    await runner.start();
    expect(runner.getState().problem).toMatchObject({ reason: "claude-limit" });
    expect([...saveOmdb.mock.calls[0]![0].keys()]).toEqual(["m"]);
    runner.stop();
  });

  test("at the limit of the day, what was found is saved, and new videos are still identified", async () => {
    let left = 5;
    const omdb = vi.fn(() =>
      left-- > 0 ? Promise.resolve(answer) : Promise.reject(new OmdbLimit()),
    );
    const sizes: number[] = [];
    const { backend, saved } = fakeBackend({
      ...settingsWith(omdb),
      saveOmdb: (found) => {
        sizes.push(found.size);
        return Promise.resolve();
      },
    });
    const sources = (await backend.settings()).sources as unknown as {
      tmdb: object;
      tvmaze: object;
    };
    backend.settings = async () => ({
      ...(await settingsWith(omdb).settings()),
      sources: {
        tmdb: { ...sources.tmdb, search: () => Promise.resolve([]) },
        tvmaze: { search: () => Promise.resolve([]) },
      } as unknown as Sources,
    });
    const titles = Object.fromEntries(
      Array.from({ length: 30 }, (_, n) => [`t${n}`, inTmdb(n + 10)]),
    );
    const runner = new Runner();
    runner.connect(backend);
    runner.update(library({ new: file("New.mkv") }, titles), false);
    await runner.start();
    expect(sizes).toEqual([5]);
    expect(omdb.mock.calls.length).toBeLessThanOrEqual(8);
    expect(saved).toEqual(["new"]);
    expect(runner.getState()).toMatchObject({ omdbLimit: true, omdbProblem: null, problem: null });
    const asked = omdb.mock.calls.length;
    await runner.start();
    expect(omdb).toHaveBeenCalledTimes(asked);
    // Another key has lookups of its own.
    left = 100;
    runner.omdbChanged();
    expect(runner.getState().omdbLimit).toBe(false);
    await runner.start();
    expect(sizes.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(30);
  });

  test("a refused key and a broken service stop nothing else, and one odd title is passed over", async () => {
    const run = async (omdb: (id: string) => Promise<OmdbAnswer | null>) => {
      const saved: string[] = [];
      const { backend } = fakeBackend({
        ...settingsWith(omdb),
        saveOmdb: (found) => {
          saved.push(...found.keys());
          return Promise.resolve();
        },
      });
      const titles = Object.fromEntries(
        Array.from({ length: 20 }, (_, n) => [`t${n}`, inTmdb(n + 10)]),
      );
      const runner = new Runner();
      runner.connect(backend);
      runner.update(library({}, titles), false);
      await runner.start();
      expect(runner.getState().problem).toBeNull();
      return { saved, problem: runner.getState().omdbProblem };
    };
    const failing = vi.fn(() => Promise.reject(new LookupError("failed", "Error 500.")));
    expect(await run(failing)).toEqual({ saved: [], problem: "Error 500." });
    expect(failing.mock.calls.length).toBeLessThan(13);
    const refusing = vi.fn(() => Promise.reject(new LookupError("key", "Refused.")));
    expect(await run(refusing)).toEqual({ saved: [], problem: "Refused." });
    expect(refusing.mock.calls.length).toBeLessThan(5);
    const odd = await run((id) =>
      id === "tt12"
        ? Promise.reject(new LookupError("failed", "Error 500."))
        : Promise.resolve(answer),
    );
    expect(odd.problem).toBeNull();
    expect(odd.saved).toHaveLength(19);
  });
});

describe("trailers", () => {
  const [A, B, C, D] = ["a", "b", "c", "d"].map((letter) => letter.repeat(11)) as [string, string, string, string]; // prettier-ignore
  const inTmdb = (id: number, fields: object = {}) =>
    title(`Lantern Hill ${id}`, {
      year: 1990, filmSeries: {}, people: {}, art: {}, tmdb: { type: "movie", id, fetchedAt: 1 }, ...fields,
    }); // prettier-ignore
  const DAY = 24 * 3_600_000;

  function setUp({
    tmdb = {},
    plays = [],
    results = [],
    hasKey = true,
    searches = 10,
  }: {
    tmdb?: Record<number, string[]>;
    plays?: string[];
    results?: { id: string; name: string }[];
    hasKey?: boolean;
    searches?: number;
  }) {
    const inTmdbNow = vi.fn(({ id }: { id: number }) =>
      Promise.resolve({
        companies: ["Lantern Pictures"],
        videos: (tmdb[id] ?? []).map((video) => ({
          id: video,
          isOfficial: true,
          isTeaser: false,
          isEnglish: true,
        })),
      }),
    );
    const youtube = {
      search: () => Promise.resolve([]),
      load: () => Promise.resolve(null),
      searchVideos: vi.fn((_name: string) => Promise.resolve(results)),
      playable: vi.fn((ids: readonly string[]) =>
        Promise.resolve(
          new Map(
            ids
              .filter((id) => plays.includes(id))
              .map((id) => [id, { seconds: 120, isLimited: false, channel: null }]),
          ),
        ),
      ),
    };
    let left = searches;
    const saved = new Map<string, TrailerFacts | null>();
    const { backend } = fakeBackend({
      settings: () =>
        Promise.resolve({
          country: "US",
          groupWebSeries: false,
          findCovers: false,
          findConcerts: false,
          findNames: false,
          findPairs: false,
          youtube: hasKey ? youtube : null,
          tvdb: null,
          omdb: null,
          sources: { tmdb: { trailers: inTmdbNow }, tvmaze: {} } as unknown as Sources,
        }),
      saveTrailers: (found) => {
        for (const [id, facts] of found) saved.set(id, facts);
        return Promise.resolve();
      },
      trailerSearches: { left: () => left, use: () => void left-- },
    });
    const runner = new Runner();
    runner.connect(backend);
    const run = async (now: LibraryIndex) => {
      runner.update(now, false);
      await runner.start();
      expect(runner.getState().problem).toBeNull();
    };
    return { run, saved, youtube, inTmdbNow, runner };
  }
  const known = (change: Partial<TrailerFacts>): TrailerFacts => ({
    of: "m1", checkedAt: Date.now(), ids: [], isFromSearch: false, searchedAt: 0, broken: [], ...change,
  }); // prettier-ignore

  test("only titles without a trailer file get one, and only one that plays", async () => {
    const { run, saved, youtube, inTmdbNow } = setUp({
      tmdb: { 1: [A, B, C], 2: [D] },
      plays: [B, C, D],
    });
    const now = {
      ...library(
        {
          own: file("Own trailer.mkv", { titleId: "own", role: "trailer" }),
          lost: file("Lost trailer.mkv", { titleId: "lost", role: "trailer", status: "missing" }),
        },
        { a: inTmdb(1), own: inTmdb(3), lost: inTmdb(2), song: title("Song", { kind: "music-video", song: { lookedAt: 1 } }) },
      ),
      trailers: new Map([["own", known({ of: "m3", ids: [A] })], ["gone", known({})]]),
    }; // prettier-ignore
    await run(now);
    expect([...saved.keys()].toSorted()).toEqual(["a", "gone", "lost", "own"]);
    expect(saved.get("a")).toMatchObject({ of: "m1", ids: [B, C], isFromSearch: false });
    expect(saved.get("lost")).toMatchObject({ ids: [D] });
    expect(saved.get("own")).toBeNull();
    expect(saved.get("gone")).toBeNull();
    expect(youtube.searchVideos).not.toHaveBeenCalled();
    // The library shows them only a moment later.
    await run(now);
    expect(inTmdbNow).toHaveBeenCalledTimes(2);
  });

  test("YouTube is searched for the rest, up to the limit of the day, and later for what is left", async () => {
    const results = [
      { id: A, name: "Lantern Hill 1 trailer reaction" },
      { id: B, name: "Lantern Hill 1 (1990) Official Trailer" },
    ];
    const { run, saved, youtube, runner } = setUp({ results, plays: [A, B], searches: 1 });
    const titles = { a: inTmdb(1), z: inTmdb(2) };
    await run(library({ f: file("a.mkv", { titleId: "a", type: "movie", identifiedBy: "user" }) }, titles)); // prettier-ignore
    expect(youtube.searchVideos.mock.calls).toEqual([["Lantern Hill 1 1990 official trailer"]]);
    expect(saved.get("a")).toMatchObject({ ids: [B], isFromSearch: true });
    expect(saved.get("a")!.searchedAt).toBeGreaterThan(0);
    expect(saved.get("z")).toMatchObject({ ids: [], searchedAt: 0 });
    runner.stop();

    // The next day.
    const next = setUp({ results: [{ id: C, name: "Lantern Hill 2 Trailer" }], plays: [C] });
    const later = { ...library({}, titles), trailers: new Map([...saved] as [string, TrailerFacts][]) }; // prettier-ignore
    await next.run(later);
    // It knows of the key only after the first run has read the settings.
    await next.run(later);
    expect([...next.saved.keys()]).toEqual(["z"]);
    expect(next.saved.get("z")).toMatchObject({ ids: [C] });
  });

  test("links are checked again after three weeks, and one that did not play is replaced at once", async () => {
    const { run, saved } = setUp({ tmdb: { 1: [A, B], 2: [A, C], 3: [A] }, plays: [A, B] });
    await run({
      ...library({}, { a: inTmdb(1), b: inTmdb(2), c: inTmdb(3), fresh: inTmdb(4) }),
      trailers: new Map([
        ["a", known({ checkedAt: 0, broken: [A] })],
        ["b", known({ of: "m2", checkedAt: Date.now() - 22 * DAY, ids: [C] })],
        ["c", known({ of: "m3", checkedAt: Date.now() - 22 * DAY, ids: [B], broken: [A] })],
        ["fresh", known({ of: "m4", checkedAt: Date.now() - 20 * DAY, ids: [D] })],
      ]),
    });
    expect([...saved.keys()].toSorted()).toEqual(["a", "b", "c"]);
    expect(saved.get("a")).toMatchObject({ ids: [B], broken: [A] });
    expect(saved.get("b")).toMatchObject({ ids: [A] });
    // YouTube says that it plays now.
    expect(saved.get("c")).toMatchObject({ ids: [A], broken: [] });
  });

  test("without a key, TMDB alone is used, and what a search found goes in time", async () => {
    const { run, saved } = setUp({ tmdb: { 1: [A, B] }, hasKey: false });
    const searched = (days: number, of: string) =>
      known({
        of,
        ids: [C],
        isFromSearch: true,
        searchedAt: 1,
        checkedAt: Date.now() - days * DAY,
      });
    const now = {
      ...library({}, { a: inTmdb(1), kept: inTmdb(2), old: inTmdb(3) }),
      trailers: new Map([
        ["kept", searched(22, "m2")],
        ["old", searched(29, "m3")],
      ]),
    };
    await run(now);
    expect(saved.get("a")).toMatchObject({ ids: [A, B] });
    expect(saved.has("kept")).toBe(false);
    expect(saved.get("old")).toMatchObject({ ids: [], isFromSearch: false });
  });
});
