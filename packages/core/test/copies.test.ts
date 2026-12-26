import { describe, expect, test } from "vitest";
import {
  changeWatched,
  firstCopies,
  markCopies,
  profileItemSchema,
  videoWatchedAt,
  watchedAt,
  type CopyFile,
  type ProfileItems,
} from "../src/index.ts";

const file = (id: string, more: Partial<CopyFile> = {}): CopyFile => ({
  id,
  titleId: "t",
  type: "movie",
  role: "main",
  season: null,
  episode: null,
  episodeEnd: null,
  path: `Movie ${id}.mkv`,
  addedAt: 0,
  missing: false,
  ...more,
});
const episode = (id: string, number: number, end: number | null = null) =>
  file(id, { type: "episode", season: 1, episode: number, episodeEnd: end });
const items = (all: Record<string, Record<string, number>>): ProfileItems =>
  new Map(
    Object.entries(all).map(([key, watched]) => [
      key,
      profileItemSchema.parse({ watched, updatedAt: 1 }),
    ]),
  );
const [a, b] = [file("a"), file("b")];

/** Saves changes one after another, as the database does, and returns the files that are marked. */
function after(
  start: ProfileItems,
  files: CopyFile[],
  ...steps: Record<string, number | null>[]
): { marked: string[]; items: ProfileItems } {
  let now = markCopies(start, () => files).items;
  for (const step of steps) {
    const next = Object.fromEntries([...now].map(([key, item]) => [key, { ...item.watched }]));
    for (const [target, keys] of changeWatched(now, files, new Map(Object.entries(step))))
      for (const [key, at] of Object.entries(keys)) {
        const record = (next[target] ??= {});
        if (at === null) delete record[key];
        else record[key] = at;
      }
    now = markCopies(items(next), () => files).items;
  }
  return {
    marked: files.filter((each) => watchedAt(now, each) !== null).map((f) => f.id),
    items: now,
  };
}

describe("several files of one movie", () => {
  test("marking one leaves the other alone, and marks the movie", () => {
    const one = after(new Map(), [a, b], { b: 5 });
    expect(one.marked).toEqual(["b"]);
    expect(one.items.get("title_t")!.watched).toEqual({ main: 5, "f:b": 5 });
  });

  test("the movie is watched until the last of them is cleared", () => {
    const both: Record<string, number>[] = [{ a: 5 }, { b: 6 }];
    const one = after(new Map(), [a, b], ...both, { b: null });
    expect(one.marked).toEqual(["a"]);
    expect(one.items.get("title_t")!.watched).toEqual({ main: 5, "f:a": 5 });
    const none = after(new Map(), [a, b], ...both, { b: null }, { a: null });
    expect(none.items.get("title_t")!.watched).toEqual({});
  });

  test("marking the movie means its first file that is here, in the order of the page", () => {
    const ids = (files: CopyFile[]) => firstCopies(new Map(), files).map(({ id }) => id);
    expect(ids([b, a])).toEqual(["a"]);
    expect(ids([b, { ...a, missing: true }])).toEqual(["b"]);
  });

  test("a mark from before the file was identified is its own", () => {
    const start = items({ file_b: { main: 3 } });
    expect(after(start, [a, b]).marked).toEqual(["b"]);
    expect(after(start, [a, b], { a: 5 }, { b: null }).marked).toEqual(["a"]);
  });
});

describe("marks from before each file had its own", () => {
  const old = items({ title_t: { main: 100 } });

  test("the first file counts, but not one that was added later", () => {
    const { items: now, unclear } = markCopies(old, () => [b, a]);
    expect([watchedAt(now, a), watchedAt(now, b)]).toEqual([100, null]);
    expect(unclear).toEqual([
      { target: "title_t", key: "main", at: 100, fileIds: ["a", "b"], chosen: ["a"] },
    ]);
    expect(after(old, [{ ...a, addedAt: 101 }, b]).marked).toEqual(["b"]);
  });

  test("a single file is certain, also when it replaced the one that was watched", () => {
    const { items: now, unclear } = markCopies(old, () => [{ ...a, addedAt: 101 }]);
    expect(watchedAt(now, a)).toBe(100);
    expect(unclear).toEqual([]);
  });

  test("it stays when another file is marked", () => {
    expect(after(old, [a, b], { b: 200 }).marked).toEqual(["a", "b"]);
    expect(after(old, [a, b], { b: 200 }, { b: null }).marked).toEqual(["a"]);
  });

  test("an older app clears all files with the movie", () => {
    const left = items({ title_t: { "f:a": 5 } });
    expect(watchedAt(markCopies(left, () => [a, b]).items, a)).toBeNull();
  });
});

test("the parts of one version are watched together, and other versions are not", () => {
  const files = [
    file("1", { path: "m/Movie cd1.avi" }),
    file("2", { path: "m/Movie CD2.avi" }),
    file("x", { path: "m/Movie Extended.avi" }),
  ];
  expect(after(new Map(), files, { "2": 5 }).marked).toEqual(["1", "2"]);
  expect(after(new Map(), files, { "2": 5, x: 6 }, { "1": null }).marked).toEqual(["x"]);
  // Two episode numbers for the parts of one episode.
  const parts = [
    { ...episode("p1", 7), path: "m/Show 4x23 Mill, Part 1.mkv" },
    { ...episode("p2", 7), path: "m/Show 4x24 Mill, Part 2.mkv" },
  ];
  expect(after(new Map(), parts, { p1: 5 }).marked).toEqual(["p1", "p2"]);
  // Playing it only marks the part that was played.
  expect(after(items({ title_t: { main: 5, "f:2": 5 } }), files).marked).toEqual(["1", "2"]);
  const old = markCopies(items({ title_t: { main: 5 } }), () => files.slice(0, 2));
  expect(old.unclear).toEqual([]);
});

describe("episodes", () => {
  const [one, copy, two, both] = [
    episode("one", 1),
    episode("one-copy", 1),
    episode("two", 2),
    episode("z-both", 1, 2),
  ];

  test("copies have their own marks, and the episode counts with either", () => {
    const now = after(new Map(), [one, copy, two], { "one-copy": 5 });
    expect(now.marked).toEqual(["one-copy"]);
    expect(videoWatchedAt(now.items, one)).toBe(5);
    expect(now.items.get("title_t")!.watched).toEqual({ s1e1: 5, "f:one-copy": 5 });
  });

  test("a file with two episodes is apart from the single ones", () => {
    const files = [one, two, both];
    expect(after(new Map(), files, { one: 5 }, { two: 6 }).marked).toEqual(["one", "two"]);
    const now = after(new Map(), files, { "z-both": 5 }, { one: 6 }, { "z-both": null });
    expect(now.marked).toEqual(["one"]);
    expect(now.items.get("title_t")!.watched).toEqual({ s1e1: 6, "f:one": 6 });
  });

  test("marking a series takes one copy of each episode that is not watched", () => {
    const now = items({ title_t: { s1e2: 5, "f:two": 5 } });
    expect(firstCopies(now, [copy, one, two, both]).map(({ id }) => id)).toEqual(["one-copy"]);
  });

  test("extras and videos without a number have one mark", () => {
    const extra = file("t", { role: "trailer" });
    expect(changeWatched(new Map(), [one, extra], new Map([["t", 5]]))).toEqual(
      new Map([["title_t", { "f:t": 5 }]]),
    );
  });
});
