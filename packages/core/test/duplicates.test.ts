import { describe, expect, test } from "vitest";
import {
  fileSchema,
  findDuplicates,
  packFile,
  packTitle,
  titleSchema,
  unpackFile,
  unpackTitle,
} from "../src/index.ts";

const title = (kind: string, name: string) =>
  unpackTitle(packTitle(titleSchema.parse({ kind, name, source: "claude", createdAt: 1, updatedAt: 1 }))); // prettier-ignore
const titles = new Map([
  ["harbor", title("movie", "Silent Harbor")],
  ["mills", title("series", "Mills")],
  ["song", title("music-video", "Lantern")],
]);
const file = (path: string, more: object = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r", path, titleId: "harbor", type: "movie", size: 100, modifiedAt: 1, fingerprint: path,
        addedAt: 1, updatedAt: 1, height: 1080, durationSeconds: 6000, ...more,
      }), // prettier-ignore
    ),
  );
const episode = (path: string, number: number | null, more: object = {}) =>
  file(path, { titleId: "mills", type: "episode", season: number && 1, episode: number, ...more });

const find = (
  files: Record<string, ReturnType<typeof file>>,
  { ignored = [], kept = {} }: { ignored?: string[]; kept?: Record<string, string> } = {},
) => findDuplicates(titles, new Map(Object.entries(files)), new Set(ignored), kept);
/** The files of each copy, with "*" at those that are spare. */
const shown = (found: ReturnType<typeof find>) =>
  found.flatMap(({ videos }) =>
    videos.map(({ copies }) =>
      copies.map(
        ({ files, isSpare }) => files.map(({ id }) => id).join("+") + (isSpare ? "*" : ""),
      ),
    ),
  );

describe("copies of a movie", () => {
  test("the best comes first, and the others are what could be freed", () => {
    const found = find({
      small: file("a.mkv", { height: 720, size: 900 }),
      large: file("b.mkv", { size: 500 }),
      best: file("c.mkv", { height: 2160, size: 400 }),
    });
    expect(shown(found)).toEqual([["best", "large*", "small*"]]);
    expect(found[0]).toMatchObject({ titleId: "harbor", spareCopies: 2, spareBytes: 1400 });
  });

  test("another edition is another video, however its name is written", () => {
    const cut = { edition: "Director's Cut" };
    expect(find({ a: file("a.mkv"), b: file("b.mkv", cut) })).toEqual([]);
    const found = find({
      a: file("a.mkv"),
      b: file("b.mkv", cut),
      c: file("c.mkv", { edition: "Director’s cut" }),
    });
    expect(shown(found)).toEqual([["b", "c*"]]);
  });

  test("lengths that differ are pointed out, because the cuts may too", () => {
    const differs = (seconds: number | null) =>
      find({ a: file("a.mkv"), b: file("b.mkv", { durationSeconds: seconds }) })[0]!.videos[0]!
        .mayDiffer;
    expect(differs(6050)).toBe(false);
    expect(differs(6400)).toBe(true);
    expect(differs(null)).toBe(false);
  });

  test("the parts of a movie are one copy", () => {
    expect(find({ a: file("Harbor cd1.avi"), b: file("Harbor cd2.avi") })).toEqual([]);
    // Also when they are numbered as two episodes.
    const parts = { a: file("Harbor 4x23 Mill, Part 1.mkv"), b: file("Harbor 4x24 Mill, Part 2.mkv") }; // prettier-ignore
    expect(find(parts)).toEqual([]);
    expect(find({ a: file("Harbor/CD1/film.avi"), b: file("Harbor/CD2/film.avi") })).toEqual([]);
    expect(find({ a: file("Harbor (1 of 2).avi"), b: file("Harbor (2 of 2).avi") })).toEqual([]);
    expect(find({ a: file("Harbor Disc 1/VIDEO_TS"), b: file("Harbor Disc 2/VIDEO_TS") })).toEqual(
      [],
    );
    const found = find({
      a: file("Harbor cd1.avi", { height: 480 }),
      b: file("Harbor cd2.avi", { height: 480 }),
      c: file("Harbor.mkv"),
    });
    expect(shown(found)).toEqual([["c", "a+b*"]]);
    expect(found[0]!.spareBytes).toBe(200);
  });

  test("extras, missing and ignored files are no copies, and neither is a song without its video", () => {
    expect(
      find(
        {
          a: file("a.mkv"),
          trailer: file("b.mkv", { role: "trailer" }),
          trailer2: file("c.mkv", { role: "trailer" }),
          gone: file("d.mkv", { status: "missing" }),
          ignored: file("e.mkv"),
          clip: file("f.mkv", { titleId: "song", type: "music-video" }),
          sound: file("f.m4a", { titleId: "song", type: "music-video" }),
          unknown: file("g.mkv", { titleId: null }),
          unknown2: file("h.mkv", { titleId: null }),
        },
        { ignored: ["ignored"] },
      ),
    ).toEqual([]);
  });

  test("a size that is not known yet counts as nothing", () => {
    const unknown = { ...file("b.mkv", { height: 480 }), size: null };
    const found = find({ a: file("a.mkv"), b: unknown });
    expect(found[0]).toMatchObject({ spareCopies: 1, spareBytes: 0 });
    expect(found[0]!.videos[0]!.copies[1]!.size).toBeNull();
  });
});

describe("copies of episodes", () => {
  test("they are listed with their series, in order", () => {
    const found = find({
      b1: episode("b1.mkv", 2),
      b2: episode("b2.mkv", 2, { height: 720 }),
      a1: episode("a1.mkv", 1),
      a2: episode("a2.mkv", 1, { height: 720 }),
      c: episode("c.mkv", 3),
      x: episode("x.mkv", null),
      y: episode("y.mkv", null),
    });
    expect(shown(found)).toEqual([
      ["a1", "a2*"],
      ["b1", "b2*"],
    ]);
  });

  test("a file with two episodes is spare only when both are elsewhere", () => {
    const both = episode("both.mkv", 1, { episodeEnd: 2, height: 720 });
    expect(shown(find({ both, one: episode("one.mkv", 1), two: episode("two.mkv", 2) }))).toEqual([
      ["one", "two", "both*"],
    ]);
    // The better one is spare, because only the other has the second episode.
    expect(shown(find({ both, one: episode("one.mkv", 1) }))).toEqual([["one*", "both"]]);
    const next = episode("next.mkv", 2, { episodeEnd: 3 });
    expect(find({ both, next })).toEqual([]);
    expect(shown(find({ both, one: episode("one.mkv", 1, { height: 480 }) }))).toEqual([
      ["both", "one*"],
    ]);
  });
});

test("the title with the most to free comes first", () => {
  const found = find({
    a: file("a.mkv"),
    b: file("b.mkv"),
    c: episode("c.mkv", 1, { size: 900 }),
    d: episode("d.mkv", 1, { size: 800 }),
  });
  expect(found.map(({ titleId }) => titleId)).toEqual(["mills", "harbor"]);
});

test("copies that a person keeps stay away until there is another one", () => {
  const files = { a: file("a.mkv"), b: file("b.mkv") };
  expect(find(files, { kept: { a: "harbor", b: "harbor" } })).toEqual([]);
  // Kept as copies of another title, before a correction.
  expect(find(files, { kept: { a: "harbor", b: "mills" } })).toHaveLength(1);
  const more = { ...files, c: file("c.mkv") };
  expect(shown(find(more, { kept: { a: "harbor", b: "harbor" } }))).toEqual([["a", "b*", "c*"]]);
});
