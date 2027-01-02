// @vitest-environment jsdom
import { packFile, packTitle, profileItemSchema, unpackFile, unpackTitle } from "@vlm/core";
import type { FileEntry, ProfileItems, TitleEntry } from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";
import type { LibraryIndex } from "../src/library-index.ts";
import type { WatchedSave } from "../src/profiles.ts";
import type { DiscsOf, Watching } from "../src/watching.ts";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
const store = {
  setEpisodeMarks: vi.fn(),
  setMark: vi.fn(),
  setThumb: vi.fn(),
  setStop: vi.fn(),
  saveWatched: vi.fn(),
};
const play = vi.fn();
const notify = vi.fn();
vi.mock("../src/profiles.ts", () => store);
vi.mock("../src/playback.ts", () => ({
  play,
  canResume: ({ preset }: { preset: string }) => preset !== "custom",
  describePlayFailure: () => "It did not work",
}));
vi.mock("../src/notices.tsx", () => ({
  notify,
  closeNotice: vi.fn(),
  reportFailure: () => vi.fn(),
}));
const { updateLocalSettings } = await import("../src/local-settings.ts");
const {
  commands,
  continueWatching,
  isPartWatched,
  isStarted,
  isWatched,
  nextOf,
  resumeWatching,
  stoppedIn,
  viewingName,
} = await import("../src/watching.ts");

const title = (kind: "series" | "movie" | "other", name: string): TitleEntry =>
  unpackTitle(
    packTitle({ kind, name, genres: [], userFields: [], createdAt: 0 } as unknown as Parameters<
      typeof packTitle
    >[0]),
  );
const file = (more: Partial<FileEntry>): FileEntry => ({
  ...unpackFile(packFile({ path: "x.mkv", rootId: "r", addedAt: 0, role: "main" } as never)),
  type: "episode",
  ...more,
});
const library: LibraryIndex = {
  ready: true,
  uid: "u",
  problem: null,
  titles: new Map([
    ["show", title("series", "Show")],
    ["film", title("movie", "Film")],
  ]),
  files: new Map([
    ["e1", file({ titleId: "show", season: 1, episode: 1 })],
    ["e2", file({ titleId: "show", season: 1, episode: 2 })],
    ["t", file({ titleId: "show", role: "trailer", type: "trailer" })],
    ["sd", file({ titleId: "film", type: "movie", path: "Film sd.mkv", height: 480 })],
    ["hd", file({ titleId: "film", type: "movie", path: "Film hd.mkv", height: 1080 })],
    ["loose", file({ type: null, path: "a/home.mp4" })],
  ]),
  films: new Map(),
  omdb: new Map(),
  albums: new Map(),
  trailers: new Map(),
  ignored: new Set(),
  ignoredMarks: { files: {}, folders: [], kept: {}, dismissed: {} },
  languages: ["en", "he"],
};
const items = (all: Record<string, Record<string, number>>): ProfileItems =>
  new Map(
    Object.entries(all).map(([key, watched]) => [
      key,
      profileItemSchema.parse({ watched, updatedAt: 1 }),
    ]),
  );
const noDiscs = { byKey: new Map() } as DiscsOf;
/** The catalog with a series of which these seasons are on disc. */
const discsOf = (key: string, seasons: number[]) =>
  ({
    byKey: new Map([[key, { name: "Box", physical: { formats: [], seasons }, hasVideo: false }]]),
  }) as unknown as DiscsOf;
const ref = { db: {} as never, uid: "u", profileId: "p" };
const partnerRef = { ...ref, profileId: "q" };
/** With `partner`, someone who has these marks is watching too. */
const act = (marks: ProfileItems, partner?: ProfileItems) =>
  commands(library, {
    profile: { ref },
    partners: partner ? [{ name: "Ben", ref: partnerRef, items: partner }] : [],
    items: marks,
    ready: true,
    shared: {},
    whole: noDiscs,
  } as unknown as Watching);
const show = { type: "title", id: "show" } as const;
const film = { type: "title", id: "film" } as const;
const lastNotice = () =>
  notify.mock.lastCall![0] as { text: string; actions?: { label: string; run: () => void }[] };

const now = expect.any(Number) as number;
const lastSaves = () => store.saveWatched.mock.lastCall![0] as WatchedSave[];
/** What was saved last, by profile and record. */
const savedToEach = () =>
  Object.fromEntries(
    lastSaves().map(({ profile, change }) => [profile.profileId, Object.fromEntries(change)]),
  ) as Record<string, object>;
/** What was saved last, by record. */
const saved = () => Object.fromEntries(lastSaves()[0]!.change) as Record<string, object>;

beforeEach(() => {
  vi.clearAllMocks();
  for (const change of Object.values(store)) change.mockResolvedValue(undefined);
  play.mockResolvedValue({ ended: Promise.resolve("partly") });
});

test("playing a movie takes the best copy, and a series its next episode", () => {
  act(new Map()).playItem(film);
  expect(play.mock.lastCall![0]).toMatchObject({ viewers: [ref], file: { id: "hd" } });
  act(items({ title_show: { s1e1: 5 } })).playItem(show);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "e2" } });
  act(new Map()).playItem({ type: "file", id: "t" });
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "t" } });
});

test("nothing plays when there is no next episode", () => {
  act(items({ title_show: { s1e1: 5, s1e2: 6 } })).playNext(show);
  expect(lastNotice().text).toContain("watched every episode");
  act(new Map()).playNext(film);
  expect(lastNotice().text).toBe("Film is not a series");
  expect(play).not.toHaveBeenCalled();
});

test("when nothing could be measured, the person is asked", async () => {
  play.mockResolvedValue({ ended: Promise.resolve("unknown") });
  await act(new Map()).playFile({ ...library.files.get("e1")!, id: "e1" });
  expect(lastNotice().text).toBe("Did you watch Show S1 E1?");
  lastNotice()
    .actions!.find(({ label }) => label === "Yes")!
    .run();
  expect(saved().title_show).toEqual({ s1e1: now, "f:e1": now });
  expect(lastSaves()[0]!.byHand).toMatchObject([{ id: "e1" }]);
});

test("a series is marked without its extras, and undo restores the earlier marks", () => {
  const marks = items({ title_show: { s1e1: 5 } });
  act(marks).toggleWatched(show);
  expect(saved()).toEqual({ title_show: { s1e2: now, "f:e2": now } });
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_show: { s1e2: null, "f:e2": null } });

  // Everything is watched, so the same key takes the marks away.
  act(items({ title_show: { s1e1: 5, "f:e1": 5, s1e2: 6, "f:e2": 6 } })).toggleWatched(show);
  expect(lastNotice().text).toBe("Marked 2 episodes of Show as unwatched");
  expect(saved()).toEqual({ title_show: { s1e1: null, "f:e1": null, s1e2: null, "f:e2": null } });
  // Many at once do not go into the history.
  expect(lastSaves()[0]!.byHand).toEqual([]);
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_show: { s1e1: 5, "f:e1": 5, s1e2: 6, "f:e2": 6 } });
});

test("marking a movie marks its first file, and clearing it clears all of them", () => {
  act(new Map()).toggleWatched(film);
  expect(saved()).toEqual({ title_film: { main: now, "f:hd": now } });
  act(items({ title_film: { main: 6, "f:hd": 5, "f:sd": 6 } })).toggleWatched(film);
  expect(saved()).toEqual({ title_film: { main: null, "f:hd": null, "f:sd": null } });
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_film: { main: 6, "f:hd": 5, "f:sd": 6 } });
  // One that is no longer in the library.
  act(new Map()).toggleWatched({ type: "title", id: "gone" });
  expect(saved()).toEqual({ title_gone: { main: now } });
});

test("a copy is marked alone", () => {
  const sd = { ...library.files.get("sd")!, id: "sd" };
  const marks = items({ title_film: { main: 5, "f:hd": 5 } });
  act(marks).setWatchedByHand(sd, true);
  expect(saved()).toEqual({ title_film: { main: now, "f:hd": 5, "f:sd": now } });
  act(items({ title_film: { main: 6, "f:hd": 5, "f:sd": 6 } })).setWatchedByHand(sd, false);
  expect(saved()).toEqual({ title_film: { main: 5, "f:hd": 5, "f:sd": null } });
});

test("a movie that was finished in another copy is not resumed", () => {
  const stopped = (at: number) =>
    stoppedAt({ title_film: { "f:sd": ["sd", 5] } }, { title_film: { main: at, "f:hd": at } });
  expect(stoppedIn(library, stopped(4), film)).toMatchObject({ file: { id: "sd" } });
  expect(stoppedIn(library, stopped(6), film)).toBeNull();
});

test("one watched copy is enough for a movie, but a series needs every episode", () => {
  expect(isWatched(library, items({ title_film: { main: 1 } }), film)).toBe(true);
  expect(isWatched(library, items({ file_sd: { main: 1 } }), film)).toBe(true);
  expect(isWatched(library, items({ title_show: { s1e1: 1 } }), show)).toBe(false);
  expect(isWatched(library, new Map(), { type: "file", id: "loose" })).toBe(false);
});

test("only started series with something left are continued", () => {
  expect(continueWatching(library, new Map(), noDiscs)).toEqual([]);
  expect(continueWatching(library, items({ title_show: { s1e1: 5 } }), noDiscs)).toMatchObject([
    { target: show, lastWatched: 5, next: { id: "e2" } },
  ]);
  expect(continueWatching(library, items({ title_show: { s1e1: 5, s1e2: 6 } }), noDiscs)).toEqual(
    [],
  );
});

test("watching an old episode again does not make one that was skipped the next", () => {
  const numbers = [1, 2, 3, 4, 5];
  const long: LibraryIndex = {
    ...library,
    files: new Map(numbers.map((n) => [`e${n}`, file({ titleId: "show", season: 1, episode: n })])),
  };
  const marks = (watched: Record<string, number>, firstWatched = {}): ProfileItems =>
    new Map([["title_show", profileItemSchema.parse({ watched, firstWatched, updatedAt: 1 })]]);
  const next = (all: ProfileItems) =>
    continueWatching(long, all, noDiscs).map((found) => found.next?.id);
  // The third was skipped.
  expect(next(marks({ s1e1: 1, s1e2: 2, s1e4: 4 }))).toEqual(["e5"]);
  expect(next(marks({ s1e1: 9, s1e2: 2, s1e4: 4 }, { s1e1: 1 }))).toEqual(["e5"]);
  expect(next(marks({ s1e1: 9, s1e2: 2, s1e4: 4, s1e5: 5 }, { s1e1: 1 }))).toEqual([]);
});

test("the first time is kept when an episode is watched again, and forgotten with its mark", async () => {
  const e1 = { ...library.files.get("e1")!, id: "e1" };
  const marks = items({ title_show: { s1e1: 5, "f:e1": 5 } });
  await act(marks, new Map()).playFile(e1);
  expect(play.mock.lastCall![0]).toMatchObject({ first: [{ s1e1: 5 }, {}] });
  act(marks).setWatchedByHand(e1, true);
  expect(lastSaves()[0]!.first!.get("title_show")).toEqual({ s1e1: 5 });
  const unmarked: ProfileItems = new Map([
    ["title_show", profileItemSchema.parse({ firstWatched: { s1e1: 5 }, updatedAt: 1 })],
  ]);
  act(unmarked).setWatchedByHand(e1, true);
  expect(lastSaves()[0]!.first!.get("title_show")).toEqual({ s1e1: null });
});

test("an episode that came late is offered until it is watched or passed on", () => {
  const withLate = (e1At: number): LibraryIndex => ({
    ...library,
    files: new Map(library.files).set(
      "e1",
      file({ titleId: "show", season: 1, episode: 1, addedAt: e1At }),
    ),
  });
  const marks = (more = {}): ProfileItems =>
    new Map([
      ["title_show", profileItemSchema.parse({ watched: { s1e2: 5 }, updatedAt: 1, ...more })],
    ]);
  const [found] = continueWatching(withLate(7), marks(), noDiscs);
  expect(found).toMatchObject({ why: "late", next: { id: "e1" }, lastWatched: 7 });
  // One that was here and was skipped is not news.
  expect(continueWatching(withLate(3), marks(), noDiscs)).toEqual([]);
  expect(continueWatching(withLate(7), marks({ passedEpisodes: { s1e1: 8 } }), noDiscs)).toEqual(
    [],
  );
  expect(continueWatching(withLate(7), marks({ notFollowingAt: 8 }), noDiscs)).toEqual([]);

  act(marks()).passOn(show, found!.late);
  expect(store.setEpisodeMarks.mock.lastCall!.slice(1)).toEqual([
    "title_show",
    "passedEpisodes",
    { s1e1: now },
  ]);
  lastNotice().actions![0]!.run();
  expect(store.setEpisodeMarks.mock.lastCall![3]).toEqual({ s1e1: null });
});

test("an episode that came after everything before it was watched is new", () => {
  const withNew = (addedAt: number): LibraryIndex => ({
    ...library,
    files: new Map(library.files).set(
      "e2",
      file({ titleId: "show", season: 1, episode: 2, addedAt }),
    ),
  });
  const why = (addedAt: number) =>
    continueWatching(withNew(addedAt), items({ title_show: { s1e1: 5 } }), noDiscs)[0]!.why;
  expect([why(3), why(7)]).toEqual(["next", "new"]);
});

/** Adds where videos were stopped to the marks above. */
const stoppedAt = (
  all: Record<string, Record<string, [fileId: string, at: number]>>,
  watched: Record<string, Record<string, number>> = {},
): ProfileItems =>
  new Map(
    [...new Set([...Object.keys(all), ...Object.keys(watched)])].map((key) => [
      key,
      profileItemSchema.parse({
        watched: watched[key] ?? {},
        stopped: Object.fromEntries(
          Object.entries(all[key] ?? {}).map(([part, [fileId, at]]) => [
            part,
            { fileId, at, seconds: 2590, durationSeconds: 6000 },
          ]),
        ),
        updatedAt: 1,
      }),
    ]),
  );

test("a stopped video goes on in the same copy, or from the beginning", async () => {
  const marks = stoppedAt({ title_film: { main: ["sd", 5] } });
  act(marks).playItem(film);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "sd" }, start: 2590 });
  expect(lastNotice().text).toBe("Opening Film from 43:10 in your player");
  const sd = { ...library.files.get("sd")!, id: "sd" };
  await act(marks).playFile(sd, true);
  expect(play.mock.lastCall![0]).toMatchObject({ start: 0 });
  await act(new Map()).playFile(sd);
  expect(play.mock.lastCall![0]).toMatchObject({ start: null });

  // A player that cannot do it plays the best copy, as always.
  updateLocalSettings({ player: { preset: "custom", path: "", arguments: [] } });
  act(marks).playItem(film);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "hd" }, start: null });
  updateLocalSettings({ player: { preset: "mpc", path: "", arguments: [] } });
});

test("from the beginning plays the same video, also when nothing was stopped", () => {
  act(stoppedAt({ title_film: { main: ["sd", 5] } })).playItem(film, true);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "sd" }, start: 0 });
  act(items({ title_show: { s1e1: 5 } })).playItem(show, true);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "e2" }, start: 0 });
});

test("the next episode goes on where it was stopped", () => {
  const marks = stoppedAt({ title_show: { s1e2: ["e2", 6] } }, { title_show: { s1e1: 5 } });
  act(marks).playNext(show);
  expect(play.mock.lastCall![0]).toMatchObject({ file: { id: "e2" }, start: 2590 });
});

test("what was stopped is listed once for each title, the latest first", () => {
  const list = (marks: ProfileItems) => resumeWatching(library, marks).map((each) => each.file.id);
  expect(
    list(
      stoppedAt({
        title_show: { s1e1: ["e1", 5], s1e2: ["e2", 7] },
        title_film: { main: ["hd", 9] },
        file_loose: { main: ["loose", 8] },
        // Stopped before it was identified.
        file_sd: { main: ["sd", 3] },
        file_gone: { main: ["gone", 10] },
      }),
    ),
  ).toEqual(["hd", "loose", "e2"]);
  // Whoever watched a later episode since has gone on.
  expect(list(stoppedAt({ title_show: { s1e1: ["e1", 5] } }, { title_show: { s1e2: 6 } }))).toEqual(
    [],
  );
  // Going back to an earlier one has not.
  const back = stoppedAt({ title_show: { s1e1: ["e1", 7] } }, { title_show: { s1e2: 6 } });
  expect(list(back)).toEqual(["e1"]);
});

test("a stop is forgotten by hand, and undone", () => {
  const marks = stoppedAt({ title_film: { main: ["hd", 5] } });
  const stopped = stoppedIn(library, marks, film)!;
  act(marks).forgetStop(stopped);
  expect(store.setStop.mock.lastCall![3]).toBeNull();
  lastNotice().actions![0]!.run();
  expect(store.setStop.mock.lastCall![3]).toEqual(stopped.stop);
});

test("a web series without numbers is continued too", () => {
  const videos = new Map(
    ["a", "b"].map((id) => [id, file({ titleId: "show", path: `${id}.mkv` })]),
  );
  const web = { ...library, files: videos };
  const [found] = continueWatching(web, items({ title_show: { "f:a": 5 } }), noDiscs);
  expect(found).toMatchObject({ target: show, next: { id: "b" } });
});

test("a group of different videos plays one after the other, and is watched once all are", () => {
  const group: LibraryIndex = {
    ...library,
    titles: new Map([["film", title("other", "Dana Finch")]]),
    files: new Map(
      ["a", "b"].map((id) => [id, file({ titleId: "film", path: `${id}.mkv`, height: 480 })]),
    ),
  };
  const played = (marks: ProfileItems) => {
    commands(group, {
      profile: { ref },
      partners: [],
      items: marks,
      ready: true,
      shared: {},
      whole: noDiscs,
    } as unknown as Watching).playItem(film);
    return play.mock.lastCall![0] as object;
  };
  const some = items({ title_film: { "f:a": 5 } });
  const all = items({ title_film: { "f:a": 5, "f:b": 6 } });
  expect(played(new Map())).toMatchObject({ file: { id: "a" } });
  expect(played(some)).toMatchObject({ file: { id: "b" } });
  expect(played(all)).toMatchObject({ file: { id: "a" } });
  expect([some, all].map((marks) => isWatched(group, marks, film))).toEqual([false, true]);
});

test("an ignored episode is not the next one, and does not count as unwatched", () => {
  const marks = items({ title_show: { s1e1: 5 } });
  expect(continueWatching(library, marks, noDiscs)).toHaveLength(1);
  const without = { ...library, ignored: new Set(["e2"]) };
  expect(continueWatching(without, marks, noDiscs)).toEqual([]);
  expect(isWatched(without, marks, show)).toBe(true);
});

test("a title is started once any of it was watched or stopped, but not its extras", () => {
  expect(isStarted(library, items({}), show)).toBe(false);
  expect(isStarted(library, items({ title_show: { "f:t": 5 } }), show)).toBe(false);
  expect(isStarted(library, items({ title_show: { s1e1: 5 } }), show)).toBe(true);
  expect(isStarted(library, items({ title_show: { s9e9: 5 } }), show)).toBe(true); // no longer here
  expect(isStarted(library, items({ title_film: { main: 5 } }), film)).toBe(true);
  expect(isStarted(library, items({ file_sd: { main: 5 } }), film)).toBe(true); // marked before it had a title
  const stopped = { main: { fileId: "hd", seconds: 600, durationSeconds: 6000, at: 5 } };
  const half = new Map([["title_film", profileItemSchema.parse({ stopped, updatedAt: 1 })]]);
  expect(isStarted(library, half, film)).toBe(true);
});

test("a series that is only on disc can be marked as watched, and has nothing to play", () => {
  const onDisc: LibraryIndex = {
    ...library,
    titles: new Map([["box", { ...title("series", "Box"), outline: ["1x1-2", "2x1 2999-01-01"] }]]),
    files: new Map(),
  };
  const target = { type: "title", id: "box" } as const;
  const run = (marks: ProfileItems) =>
    commands(onDisc, {
      profile: { ref },
      partners: [],
      items: marks,
      whole: discsOf("title_box", []),
    } as unknown as Watching);
  run(items({})).toggleWatched(target);
  const { change } = lastSaves()[0]!;
  expect(Object.keys(change.get("title_box")!)).toEqual(["s1e1", "s1e2"]);
  const marks = items({ title_box: { s1e1: 1, s1e2: 1 } });
  expect(isWatched(onDisc, marks, target)).toBe(true);
  expect(isWatched(onDisc, items({ title_box: { s1e1: 1 } }), target)).toBe(false);
  run(marks).playItem(target);
  expect(notify).toHaveBeenLastCalledWith({ text: "You have Box only on disc" });

  // Instead of playing the next episode, it offers to mark it.
  run(items({ title_box: { s1e1: 1 } })).playItem(target);
  expect(lastNotice().text).toBe("The next episode of Box, S1 E2, is on disc");
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_box: { s1e2: now } });
  expect(lastNotice().text).toBe("Marked Box S1 E2 as watched");
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_box: { s1e2: null } });
  expect(play).not.toHaveBeenCalled();
});

test("a series on disc is continued, with or without videos", () => {
  const box: LibraryIndex = {
    ...library,
    titles: new Map([
      ["box", { ...title("series", "Box"), outline: ["1x1-2", "2x1-2", "3x1 2999-01-01"] }],
    ]),
    files: new Map(),
  };
  const next = (from: LibraryIndex, seasons: number[], watched: Record<string, number>) => {
    const [found] = continueWatching(
      from,
      items({ title_box: watched }),
      discsOf("title_box", seasons),
    );
    return found && (found.next?.id ?? found.onDisc);
  };
  // A disc that names no season has all of them.
  for (const seasons of [[], [1, 2]]) {
    expect(next(box, seasons, {})).toBeUndefined();
    expect(next(box, seasons, { s1e1: 5 })).toEqual({ season: 1, episode: 2 });
    expect(next(box, seasons, { s1e1: 5, s1e2: 6 })).toEqual({ season: 2, episode: 1 });
    expect(next(box, seasons, { s2e2: 5 })).toBeUndefined();
  }
  expect(next(box, [1], { s1e2: 5 })).toBeUndefined();
  // The third season is not out, whatever the discs say.
  expect(next(box, [3], { s2e2: 5 })).toBeUndefined();

  const video = (season: number, episode: number) =>
    [`v${season}${episode}`, file({ titleId: "box", season, episode })] as const;
  const mixed = { ...box, files: new Map([video(1, 1), video(1, 2), video(2, 2)]) };
  expect(next(mixed, [2], { s1e1: 5 })).toBe("v12");
  expect(next(mixed, [2], { s1e2: 5 })).toEqual({ season: 2, episode: 1 });
  expect(next(mixed, [2], { s2e1: 5 })).toBe("v22");
  // Nobody knows whether a disc without a season has it.
  expect(next(mixed, [], { s1e2: 5 })).toBe("v22");
  // What is ignored is not next, also when a disc has it.
  const hidden = { ...mixed, ignored: new Set(["v12"]) };
  expect(next(hidden, [1, 2], { s1e1: 5 })).toEqual({ season: 2, episode: 1 });
});

test("an ignored episode is not said to be missing", () => {
  const video = (episode: number) =>
    [`v${episode}`, file({ titleId: "box", season: 1, episode })] as const;
  const target = { type: "title", id: "box" } as const;
  // With a list of the episodes, and without one, where the numbers tell.
  const listed = [1, 2, 3].map((episode) => ({ season: 1, episode, airDate: "2001-01-01" }));
  for (const episodes of [listed, undefined]) {
    const box: LibraryIndex = {
      ...library,
      titles: new Map([["box", title("series", "Box")]]),
      files: new Map([video(1), video(2), video(3)]),
      ignored: new Set(["v2"]),
    };
    const next = (from: LibraryIndex, watched: Record<string, number>) =>
      nextOf(from, items({ title_box: watched }), target, noDiscs, episodes);
    expect(next(box, { s1e1: 5 })).toMatchObject({ state: "play", fileId: "v3", gaps: [] });
    const last = { ...box, ignored: new Set(["v3"]) };
    expect(next(last, { s1e2: 5 })).toEqual({ state: "finished" });
    // One that was watched before it was ignored still counts, where a list knows it.
    if (episodes) expect(next(box, { s1e2: 5 })).toMatchObject({ fileId: "v3" });
  }
});

test("a video that is watched together is played for everyone", async () => {
  play.mockResolvedValue({ ended: Promise.resolve("watched") });
  await act(new Map(), new Map()).playFile({ ...library.files.get("hd")!, id: "hd" });
  expect(play.mock.lastCall![0]).toMatchObject({ viewers: [ref, partnerRef] });
  expect(notify.mock.calls.map(([notice]) => (notice as { text: string }).text)).toEqual([
    "Opening Film in your player for you and Ben",
    "Marked Film as watched for you and Ben",
  ]);
});

test("marking by hand together adds what is new to each, and undo restores both", () => {
  const mine = items({ title_show: { s1e1: 5, "f:e1": 5 } });
  const theirs = items({ title_show: { s1e2: 3, "f:e2": 3 } });
  act(mine, theirs).toggleWatched(show);
  expect(savedToEach()).toEqual({
    p: { title_show: { s1e2: now, "f:e2": now } },
    q: { title_show: { s1e1: now, "f:e1": now } },
  });
  lastNotice().actions![0]!.run();
  expect(savedToEach()).toEqual({
    p: { title_show: { s1e2: null, "f:e2": null } },
    q: { title_show: { s1e1: null, "f:e1": null } },
  });
});

test("taking a mark away together leaves what the other had watched before", () => {
  const mine = items({ title_film: { main: 9, "f:hd": 9 } });
  act(mine, items({ title_film: { main: 4, "f:hd": 4 } })).toggleWatched(film);
  expect(savedToEach()).toEqual({ p: { title_film: { main: null, "f:hd": null } } });
  // This one was marked for both at once.
  act(mine, mine).toggleWatched(film);
  expect(savedToEach()).toEqual({
    p: { title_film: { main: null, "f:hd": null } },
    q: { title_film: { main: null, "f:hd": null } },
  });
  // The same goes for a movie without videos.
  const gone = { type: "title", id: "gone" } as const;
  act(items({ title_gone: { main: 9 } }), items({ title_gone: { main: 4 } })).toggleWatched(gone);
  expect(savedToEach()).toEqual({ p: { title_gone: { main: null } } });
});

test("only a place where both stopped together is forgotten for both", () => {
  const mine = stoppedAt({ title_film: { "f:hd": ["hd", 9] } });
  const stopped = stoppedIn(library, mine, film)!;
  const forgotten = () =>
    store.setStop.mock.calls.map(([viewer]) => (viewer as typeof ref).profileId);
  act(mine, stoppedAt({ title_film: { "f:hd": ["hd", 4] } })).forgetStop(stopped);
  expect(forgotten()).toEqual(["p"]);
  store.setStop.mockClear();
  act(mine, mine).forgetStop(stopped);
  expect(forgotten()).toEqual(["p", "q"]);
});

test("the wishlist and favorites stay with the profile that chose them", () => {
  act(new Map(), new Map()).toggleFavorite(film);
  expect(store.setMark).toHaveBeenCalledTimes(1);
  expect(store.setMark.mock.lastCall![0]).toEqual(ref);
});

test("one season is marked, with what is on disc, in one change that can be undone", () => {
  const e1 = { ...library.files.get("e1")!, id: "e1" };
  const season = { target: show, name: "Season 1", files: [e1], keys: ["s1e3", "s1e4"] };
  const marks = items({ title_show: { s1e3: 5 } });
  expect(isPartWatched(marks, season)).toBe(false);
  act(marks).toggleSeason(season);
  expect(store.saveWatched).toHaveBeenCalledTimes(1);
  expect(saved()).toEqual({ title_show: { s1e1: now, "f:e1": now, s1e4: now } });
  // Many at once do not go into the history.
  expect(lastSaves()[0]!.byHand).toEqual([]);
  expect(lastNotice().text).toBe("Marked 2 episodes of Show, Season 1 as watched");
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_show: { s1e1: null, "f:e1": null, s1e4: null } });

  // The episode of another season, or without a video that can be marked, stays as it is.
  const all = items({ title_show: { s1e1: 6, "f:e1": 6, s1e2: 6, s1e3: 5, s1e4: 6 } });
  expect(isPartWatched(all, season)).toBe(true);
  act(all).toggleSeason(season);
  expect(saved()).toEqual({ title_show: { s1e1: null, "f:e1": null, s1e3: null, s1e4: null } });
  lastNotice().actions![0]!.run();
  expect(saved()).toEqual({ title_show: { s1e1: 6, "f:e1": 6, s1e3: 5, s1e4: 6 } });
});

test("a season that is watched together keeps what the other had watched before", () => {
  const season = { target: show, name: "Season 2", files: [], keys: ["s2e1", "s2e2"] };
  expect(isPartWatched(new Map(), { ...season, keys: [] })).toBe(false);
  act(new Map(), items({ title_show: { s2e1: 3 } })).toggleSeason(season);
  expect(savedToEach()).toEqual({
    p: { title_show: { s2e1: now, s2e2: now } },
    q: { title_show: { s2e2: now } },
  });
  const mine = items({ title_show: { s2e1: 9, s2e2: 9 } });
  act(mine, items({ title_show: { s2e1: 3, s2e2: 9 } })).toggleSeason(season);
  expect(savedToEach()).toEqual({
    p: { title_show: { s2e1: null, s2e2: null } },
    q: { title_show: { s2e2: null } },
  });
});

test("an episode without a video is marked alone", () => {
  act(items({ title_show: { s2e1: 5 } })).setKeyWatched(show, "s2e2", true);
  expect(saved()).toEqual({ title_show: { s2e2: now } });
  // One alone goes into the history, and many at once do not.
  expect(lastSaves()[0]!.isKeyByHand).toBe(true);
  act(new Map()).toggleSeason({
    target: show,
    name: "Season 2",
    files: [],
    keys: ["s2e1", "s2e2"],
  });
  expect(lastSaves()[0]!.isKeyByHand).toBe(false);
  act(items({ title_show: { s2e1: 5, s2e2: 6 } })).setKeyWatched(show, "s2e2", false);
  expect(saved()).toEqual({ title_show: { s2e2: null } });
});

test("the history says which episode was watched on disc", () => {
  expect(viewingName(library, show, "s2e12")).toBe("Show S2 E12");
  expect(viewingName(library, film, "main")).toBe("Film");
  const gone = { type: "title", id: "gone" } as const;
  expect(viewingName(library, gone, "s1e1")).toBe("No longer in the library");
});

test("only a series can be marked as not followed, and it can be undone", () => {
  act(new Map(), new Map()).toggleNotFollowing(film);
  expect(store.setMark).not.toHaveBeenCalled();
  act(new Map(), new Map()).toggleNotFollowing(show);
  expect(store.setMark.mock.calls).toEqual([[ref, "title_show", "notFollowingAt", true]]);
  lastNotice().actions![0]!.run();
  expect(store.setMark.mock.lastCall).toEqual([ref, "title_show", "notFollowingAt", false]);
});

test("a thumb can be changed, taken back and undone", () => {
  const thumbs = () => store.setThumb.mock.calls.map(([, target, thumb]) => [target, thumb]);
  const rated = (rating: number | null): ProfileItems =>
    new Map([["title_film", profileItemSchema.parse({ rating, updatedAt: 1 })]]);
  act(new Map(), new Map()).thumbUp(film);
  lastNotice().actions![0]!.run();
  act(rated(10), new Map()).thumbDown(film);
  lastNotice().actions![0]!.run();
  act(rated(10), new Map()).thumbUp(film);
  expect(lastNotice().text).toBe("Took the thumbs up of Film back");
  expect(thumbs()).toEqual(["up", null, "down", "up", null].map((thumb) => ["title_film", thumb]));
});

test("after a movie, a person can say at once how it was", async () => {
  play.mockResolvedValue({ ended: Promise.resolve("watched") });
  const labels = () => lastNotice().actions?.map(({ label }) => label) ?? [];
  await act(new Map(), new Map()).playFile({ ...library.files.get("hd")!, id: "hd" });
  expect(labels()).toEqual(["Thumbs up", "Thumbs down"]);
  await act(new Map(), new Map()).playFile({ ...library.files.get("e1")!, id: "e1" });
  expect(labels()).toEqual([]);
});
