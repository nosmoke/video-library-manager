import { describe, expect, test } from "vitest";
import {
  episodesOf,
  judgeViewing,
  lateEpisodes,
  marksOf,
  nextEpisode,
  placeToResume,
  preferredCopy,
  profileItemSchema,
  stopOf,
  surpriseFrom,
  videoWatchedAt,
  watchedAt,
  type EpisodeFile,
  type PlaybackReport,
  type ViewableFile,
} from "../src/index.ts";

const today = "2026-12-23";
const file = (season: number | null, episode: number | null, more: Partial<EpisodeFile> = {}) => ({
  id: `f${season}-${episode}`,
  role: "main" as const,
  season,
  episode,
  episodeEnd: null,
  missing: false,
  height: null,
  addedAt: 0,
  ...more,
});
const listed = (season: number, count: number, airDate: string | null = "2020-01-01") =>
  Array.from({ length: count }, (_, index) => ({ season, episode: index + 1, airDate }));

const viewable = (more: Partial<ViewableFile>): ViewableFile => ({
  id: "x",
  titleId: "t",
  type: "movie",
  role: "main",
  season: null,
  episode: null,
  episodeEnd: null,
  ...more,
});

describe("next episode", () => {
  test("a new series starts at the beginning, whatever the order of the files", () => {
    expect(
      nextEpisode({ files: [file(1, 10), file(1, 2), file(1, 1)], watched: {}, today }),
    ).toEqual({
      state: "play",
      episode: { season: 1, episode: 1 },
      fileId: "f1-1",
      gaps: [],
      started: false,
    });
  });

  test("it continues in the next season", () => {
    const next = nextEpisode({
      files: [file(1, 1), file(1, 2), file(2, 1)],
      watched: { s1e1: 1, s1e2: 2 },
      today,
    });
    expect(next).toMatchObject({ state: "play", fileId: "f2-1", gaps: [], started: true });
  });

  test("it goes on from the last one watched, not from a skipped one", () => {
    const files = [1, 2, 3, 4, 5].map((episode) => file(1, episode));
    const next = (watched: Record<string, number>) => nextEpisode({ files, watched, today });
    expect(next({ s1e1: 1, s1e3: 2 })).toMatchObject({ fileId: "f1-4", gaps: [] });
    // Going back to an earlier episode does not repeat ones already watched.
    expect(next({ s1e1: 1, s1e3: 2, s1e2: 3 })).toMatchObject({ fileId: "f1-4" });
    // A whole season marked at once has equal times.
    expect(next({ s1e1: 7, s1e2: 7, s1e3: 7 })).toMatchObject({ fileId: "f1-4" });
    expect(next({ s1e5: 1 })).toEqual({ state: "finished" });
  });

  test("shorts of season 1.5 come between seasons 1 and 2, and leave no gap", () => {
    const files = [file(1, 1), file(10015, 1), file(2, 1), file(3, 1)];
    const next = (watched: Record<string, number>, episodes?: ReturnType<typeof listed>) =>
      nextEpisode({ files, watched, today, ...(episodes && { episodes }) });
    const list = [...listed(1, 1), ...listed(2, 1), ...listed(3, 1)];
    for (const episodes of [undefined, list]) {
      expect(next({ s1e1: 1 }, episodes)).toMatchObject({ fileId: "f10015-1", gaps: [] });
      expect(next({ s10015e1: 1 }, episodes)).toMatchObject({ fileId: "f2-1", gaps: [] });
      expect(next({ s3e1: 1 }, episodes)).toEqual({ state: "finished" });
    }
  });

  test("gaps are named, with and without a list of episodes", () => {
    const files = [file(1, 1), file(1, 4), file(3, 2)];
    expect(nextEpisode({ files, watched: { s1e1: 1 }, today })).toMatchObject({
      fileId: "f1-4",
      gaps: [
        { season: 1, episode: 2 },
        { season: 1, episode: 3 },
      ],
    });
    expect(nextEpisode({ files, watched: { s1e4: 1 }, today })).toMatchObject({
      fileId: "f3-2",
      gaps: [
        { season: 2, episode: null },
        { season: 3, episode: 1 },
      ],
    });
    const episodes = [...listed(1, 4), ...listed(2, 1), ...listed(3, 2)];
    expect(nextEpisode({ files, episodes, watched: { s1e4: 1 }, today })).toMatchObject({
      fileId: "f3-2",
      gaps: [
        { season: 2, episode: 1 },
        { season: 3, episode: 1 },
      ],
    });
  });

  test("an episode on disc is next in its place, unless it is a video too or not out", () => {
    const episodes = [...listed(1, 2), ...listed(2, 2), ...listed(3, 1, "2999-01-01")];
    const next = (watched: Record<string, number>, seasons: number[]) =>
      nextEpisode({
        files: [file(1, 1), file(2, 2)],
        episodes,
        watched,
        today,
        isOnDisc: ({ season }) => seasons.includes(season),
      });
    expect(next({}, [1])).toMatchObject({ state: "play", fileId: "f1-1" });
    expect(next({ s1e1: 1 }, [2])).toEqual({
      state: "on-disc",
      episode: { season: 2, episode: 1 },
      gaps: [{ season: 1, episode: 2 }],
      started: true,
    });
    expect(next({ s2e1: 1 }, [2])).toMatchObject({ state: "play", fileId: "f2-2" });
    expect(next({ s2e2: 1 }, [3])).toMatchObject({ state: "upcoming" });
  });

  test("a series numbered through its seasons has no false gaps", () => {
    const episodes = [
      { season: 1, episode: 12, airDate: "2020-01-01" },
      { season: 2, episode: 13, airDate: "2021-01-01" },
    ];
    const files = [file(1, 12), file(2, 13)];
    expect(nextEpisode({ files, episodes, watched: { s1e12: 1 }, today })).toMatchObject({
      fileId: "f2-13",
      gaps: [],
    });
  });

  test("it tells apart missing, upcoming and finished", () => {
    const files = [file(1, 1), file(1, 2, { missing: true })];
    const watched = { s1e1: 1 };
    const next = (airDate: string | null) =>
      nextEpisode({
        files: [file(1, 1)],
        episodes: [...listed(1, 1), { season: 1, episode: 2, airDate }],
        watched,
        today,
      });
    const episode = { season: 1, episode: 2 };
    expect(nextEpisode({ files, watched, today })).toEqual({ state: "not-in-library", episode });
    expect(next(today)).toEqual({ state: "not-in-library", episode });
    expect(next("2026-12-24")).toEqual({ state: "upcoming", episode, airDate: "2026-12-24" });
    expect(next(null)).toEqual({ state: "upcoming", episode, airDate: null });
    expect(nextEpisode({ files: [file(1, 1)], watched, today })).toEqual({ state: "finished" });
    expect(nextEpisode({ files: [], watched: {}, today })).toEqual({ state: "none" });
  });

  test("extras and specials never come next", () => {
    const files = [file(0, 1), file(1, 1), file(1, 2, { role: "trailer" }), file(1, null)];
    expect(nextEpisode({ files, watched: {}, today })).toMatchObject({ fileId: "f1-1" });
    expect(nextEpisode({ files, watched: { s1e1: 1 }, today })).toEqual({ state: "finished" });
    // Watching a special does not move the place in the series.
    expect(nextEpisode({ files, watched: { s0e1: 9 }, today })).toMatchObject({
      fileId: "f1-1",
      started: false,
    });
    expect(nextEpisode({ files: [file(0, 1)], watched: {}, today })).toMatchObject({
      fileId: "f0-1",
    });
  });

  test("a file with two episodes is skipped only when both are watched", () => {
    const files = [file(1, 1, { episodeEnd: 2 }), file(1, 3)];
    expect(nextEpisode({ files, watched: { s1e1: 1 }, today })).toMatchObject({
      episode: { season: 1, episode: 2 },
      fileId: "f1-1",
    });
    expect(nextEpisode({ files, watched: { s1e1: 1, s1e2: 1 }, today })).toMatchObject({
      fileId: "f1-3",
    });
  });

  test("the best copy that is really there is played", () => {
    const files = [
      file(1, 1, { id: "gone", height: 2160, missing: true }),
      file(1, 1, { id: "sd", height: 480 }),
      file(1, 1, { id: "hd", height: 1080 }),
    ];
    expect(nextEpisode({ files, watched: {}, today })).toMatchObject({ fileId: "hd" });
    expect(preferredCopy([])).toBeNull();
  });
});

describe("episodes that came late", () => {
  const ids = (files: EpisodeFile[], watched: Record<string, number>, passed = {}) =>
    lateEpisodes({ files, watched, passed }).map(({ fileId }) => fileId);

  test("only those that came after a later episode had been watched", () => {
    const files = [file(1, 1, { addedAt: 9 }), file(1, 2, { addedAt: 3 }), file(2, 1)];
    expect(ids(files, { s2e1: 5 })).toEqual(["f1-1"]);
    expect(ids(files, { s2e1: 10 })).toEqual([]);
    expect(ids(files, { s2e1: 5, s1e1: 10 })).toEqual([]);
    expect(ids(files, { s2e1: 5 }, { s1e1: 10 })).toEqual([]);
    // A new one at the end is simply the next one.
    expect(ids([file(1, 1), file(1, 2, { addedAt: 9 })], { s1e1: 5 })).toEqual([]);
    // The later one need not be here any more, but a special says nothing.
    expect(ids([file(1, 1, { addedAt: 9 })], { s1e3: 5 })).toEqual(["f1-1"]);
    expect(ids([file(1, 1, { addedAt: 9 })], { s0e3: 5 })).toEqual([]);
  });

  test("a better copy of an episode that was here is no news", () => {
    const better = file(1, 1, { id: "hd", addedAt: 9 });
    const old = file(1, 1, { id: "sd", addedAt: 3, missing: true });
    expect(ids([better], { s1e2: 5 })).toEqual(["hd"]);
    expect(ids([old, better], { s1e2: 5 })).toEqual([]);
  });

  test("a file with two episodes is offered once", () => {
    expect(ids([file(1, 1, { episodeEnd: 2, addedAt: 9 })], { s1e3: 5 })).toEqual(["f1-1"]);
  });
});

test("a surprise can be any episode, rather a favorite or one from long ago", () => {
  const seen = [3, 1, 2].map((at) => ({ at, isFavorite: false }));
  const draws = Array.from({ length: 60 }, (_, index) => index / 60);
  const times = (list: typeof seen, at: number) =>
    draws.filter((random) => surpriseFrom(list, random)!.at === at).length;
  expect([1, 2, 3].map((at) => times(seen, at))).toEqual([30, 20, 10]);
  const starred = seen.map((one) => ({ ...one, isFavorite: one.at === 3 }));
  expect(times(starred, 3)).toBeGreaterThan(times(starred, 1));
  expect(surpriseFrom([], 0.5)).toBeNull();
});

describe("marks", () => {
  test("each kind of file has its own marks", () => {
    expect(marksOf(viewable({}))).toEqual({ target: "title_t", keys: ["main"] });
    // A trailer never marks its movie or episode.
    expect(marksOf(viewable({ role: "trailer", season: 1, episode: 2 })).keys).toEqual(["f:x"]);
    expect(
      marksOf(viewable({ type: "episode", season: 1, episode: 2, episodeEnd: 3 })).keys,
    ).toEqual(["s1e2", "s1e3"]);
    expect(marksOf(viewable({ type: "episode" })).keys).toEqual(["f:x"]);
    expect(marksOf(viewable({ titleId: null }))).toEqual({ target: "file_x", keys: ["main"] });
  });

  test("a misread range does not mark a whole series", () => {
    const wrong = { role: "main" as const, season: 1, episode: 5, episodeEnd: 1080 };
    expect(episodesOf(wrong)).toEqual([{ season: 1, episode: 5 }]);
    expect(episodesOf({ ...wrong, episodeEnd: 2 })).toHaveLength(1);
    expect(episodesOf({ ...wrong, season: null })).toEqual([]);
  });

  test("marks from before a file was identified still count", () => {
    const item = (watched: Record<string, number>) =>
      profileItemSchema.parse({ watched, updatedAt: 1 });
    const early = new Map([["file_x", item({ main: 5 })]]);
    expect(watchedAt(early, viewable({}))).toBe(5);
    const both = viewable({ type: "episode", season: 1, episode: 1, episodeEnd: 2 });
    expect(videoWatchedAt(new Map([["title_t", item({ s1e1: 5 })]]), both)).toBeNull();
    expect(videoWatchedAt(new Map([["title_t", item({ s1e1: 5, s1e2: 8 })]]), both)).toBe(8);
  });
});

describe("where a video was stopped", () => {
  const item = (at: number, fileId = "x", key = "main", watched = {}) =>
    profileItemSchema.parse({
      watched,
      stopped: { [key]: { fileId, seconds: 100, at } },
      updatedAt: 1,
    });

  test("it counts for that file only, and until it is watched", () => {
    const movie = viewable({});
    expect(stopOf(new Map([["title_t", item(5)]]), movie)).toMatchObject({ seconds: 100, at: 5 });
    expect(stopOf(new Map([["title_t", item(5, "copy")]]), movie)).toBeNull();
    expect(
      stopOf(new Map([["title_t", item(5, "x", "main", { main: 6, "f:x": 6 })]]), movie),
    ).toBeNull();
    // Watching it once more.
    expect(
      stopOf(new Map([["title_t", item(5, "x", "main", { main: 4, "f:x": 4 })]]), movie),
    ).not.toBeNull();
    // Finishing another copy does not end it. Each copy has its own place.
    expect(
      stopOf(new Map([["title_t", item(5, "x", "main", { main: 6, "f:y": 6 })]]), movie),
    ).not.toBeNull();
    expect(stopOf(new Map([["title_t", item(5, "x", "f:x")]]), movie)).not.toBeNull();
    // From before it was identified.
    expect(stopOf(new Map([["file_x", item(5)]]), movie)).not.toBeNull();
    const both = viewable({ type: "episode", season: 1, episode: 1, episodeEnd: 2 });
    expect(stopOf(new Map([["title_t", item(5, "x", "s1e1")]]), both)).not.toBeNull();
  });

  test("the edges and short videos are not worth it", () => {
    const place = (stoppedSeconds: number | null, durationSeconds: number | null) =>
      placeToResume(
        {
          openSeconds: 1,
          handedOver: false,
          playedSeconds: 1,
          furthestSeconds: 1,
          stoppedSeconds,
          durationSeconds,
        },
        5000,
      );
    expect(place(2590.7, 6000)).toEqual({ seconds: 2590, durationSeconds: 6000 });
    expect(place(2590, null)).toEqual({ seconds: 2590, durationSeconds: 5000 });
    expect(place(null, 6000)).toBeNull();
    expect(place(59, 6000)).toBeNull();
    expect(place(5950, 6000)).toBeNull();
    expect(place(120, 240)).toBeNull();
  });
});

describe("the watched threshold", () => {
  const open = (openSeconds: number, handedOver = false): PlaybackReport => ({
    openSeconds,
    handedOver,
    playedSeconds: null,
    furthestSeconds: null,
    stoppedSeconds: null,
    durationSeconds: null,
  });
  const position = (playedSeconds: number, furthestSeconds: number): PlaybackReport => ({
    openSeconds: 99_999,
    handedOver: false,
    playedSeconds,
    furthestSeconds,
    stoppedSeconds: furthestSeconds,
    durationSeconds: 1000,
  });

  test("without a position, the time the player was open decides", () => {
    expect(judgeViewing(open(850), 1000, 0.85)).toBe("watched");
    expect(judgeViewing(open(849), 1000, 0.85)).toBe("partly");
    expect(judgeViewing(open(849), 1000, 0.8)).toBe("watched");
    expect(judgeViewing(open(850), null, 0.85)).toBe("unknown");
    expect(judgeViewing(open(1, true), 1000, 0.85)).toBe("unknown");
  });

  test("a known position is more exact than the time", () => {
    // Paused all night, near the beginning.
    expect(judgeViewing(position(100, 100), 1000, 0.85)).toBe("partly");
    // The second half, on another day.
    expect(judgeViewing(position(400, 900), 1000, 0.85)).toBe("watched");
    // A quick look at the ending.
    expect(judgeViewing(position(5, 990), 1000, 0.85)).toBe("partly");
  });
});
