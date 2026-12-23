// @vitest-environment jsdom
import { packFile, packTitle, profileItemSchema, unpackFile, unpackTitle } from "@vlm/core";
import type { FileEntry, ProfileItems, TitleEntry } from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";
import type { LibraryIndex } from "../src/library-index.ts";
import type { Watching } from "../src/watching.ts";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
vi.stubGlobal("__FIREBASE_CONFIG__", null);
const store = {
  setMark: vi.fn(),
  setFileWatched: vi.fn(),
  setWatchedTimes: vi.fn(),
};
const play = vi.fn();
const notify = vi.fn();
vi.mock("../src/profiles.ts", () => store);
vi.mock("../src/playback.ts", () => ({ play, describePlayFailure: () => "It did not work" }));
vi.mock("../src/notices.tsx", () => ({
  notify,
  closeNotice: vi.fn(),
  reportFailure: () => vi.fn(),
}));
const { commands, continueWatching, isWatched } = await import("../src/watching.ts");

const title = (kind: "series" | "movie", name: string): TitleEntry =>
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
    ["sd", file({ titleId: "film", type: "movie", height: 480 })],
    ["hd", file({ titleId: "film", type: "movie", height: 1080 })],
    ["loose", file({ type: null, path: "a/home.mp4" })],
  ]),
  films: new Map(),
  ignored: new Set(),
  ignoredMarks: { files: {}, folders: [] },
};
const items = (all: Record<string, Record<string, number>>): ProfileItems =>
  new Map(
    Object.entries(all).map(([key, watched]) => [
      key,
      profileItemSchema.parse({ watched, updatedAt: 1 }),
    ]),
  );
const ref = { db: {} as never, uid: "u", profileId: "p" };
const act = (marks: ProfileItems) =>
  commands(library, {
    profile: { ref },
    items: marks,
    ready: true,
    shared: {},
  } as unknown as Watching);
const show = { type: "title", id: "show" } as const;
const film = { type: "title", id: "film" } as const;
const lastNotice = () =>
  notify.mock.lastCall![0] as { text: string; actions?: { label: string; run: () => void }[] };

beforeEach(() => {
  vi.clearAllMocks();
  for (const change of Object.values(store)) change.mockResolvedValue(undefined);
  play.mockResolvedValue({ ended: Promise.resolve("partly") });
});

test("playing a movie takes the best copy, and a series its next episode", () => {
  act(new Map()).playItem(film);
  expect(play.mock.lastCall![0]).toMatchObject({ profile: ref, file: { id: "hd" } });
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
  expect(store.setFileWatched.mock.lastCall![2]).toMatchObject({ id: "e1" });
  expect(store.setFileWatched.mock.lastCall![3]).toBe(true);
});

test("a series is marked without its extras, and undo restores the earlier marks", () => {
  const marks = items({ title_show: { s1e1: 5 } });
  act(marks).toggleWatched(show);
  const [, target, times] = store.setWatchedTimes.mock.lastCall!;
  expect(target).toBe("title_show");
  expect(times).toEqual({ s1e2: expect.any(Number) as number });
  lastNotice().actions![0]!.run();
  expect(store.setWatchedTimes.mock.lastCall![2]).toEqual({ s1e2: null });

  // Everything is watched, so the same key takes the marks away.
  act(items({ title_show: { s1e1: 5, s1e2: 6 } })).toggleWatched(show);
  expect(store.setWatchedTimes.mock.lastCall![2]).toEqual({ s1e1: null, s1e2: null });
  lastNotice().actions![0]!.run();
  expect(store.setWatchedTimes.mock.lastCall![2]).toEqual({ s1e1: 5, s1e2: 6 });
});

test("one watched copy is enough for a movie, but a series needs every episode", () => {
  expect(isWatched(library, items({ title_film: { main: 1 } }), film)).toBe(true);
  expect(isWatched(library, items({ file_sd: { main: 1 } }), film)).toBe(true);
  expect(isWatched(library, items({ title_show: { s1e1: 1 } }), show)).toBe(false);
  expect(isWatched(library, new Map(), { type: "file", id: "loose" })).toBe(false);
});

test("only started series with something left are continued", () => {
  expect(continueWatching(library, new Map())).toEqual([]);
  expect(continueWatching(library, items({ title_show: { s1e1: 5 } }))).toMatchObject([
    { target: show, lastWatched: 5, next: { fileId: "e2" } },
  ]);
  expect(continueWatching(library, items({ title_show: { s1e1: 5, s1e2: 6 } }))).toEqual([]);
});

test("an ignored episode is not the next one, and does not count as unwatched", () => {
  const marks = items({ title_show: { s1e1: 5 } });
  expect(continueWatching(library, marks)).toHaveLength(1);
  const without = { ...library, ignored: new Set(["e2"]) };
  expect(continueWatching(without, marks)).toEqual([]);
  expect(isWatched(without, marks, show)).toBe(true);
});
