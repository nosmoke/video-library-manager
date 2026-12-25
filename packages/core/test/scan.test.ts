import { expect, test } from "vitest";
import {
  isUnchanged,
  isWanted,
  newFileId,
  packFileEntry,
  placeKey,
  planScan,
  unpackFile,
  type Change,
  type Content,
  type FileEntry,
  type FileFacts,
} from "../src/index.ts";

const entry = (path: string, more: Partial<FileEntry> = {}): FileEntry => ({
  ...unpackFile(JSON.stringify(["r", path, 1])),
  ...more,
});
/** The content stands for both size and fingerprint. */
const content = (text: string): Content => ({ size: text.length, fingerprint: text });
const facts = (text: string): FileFacts => ({
  ...content(text),
  modifiedAt: 5,
  durationSeconds: null,
  width: null,
  height: null,
});

interface Case {
  /** The library: ID, path and content. */
  known?: [id: string, path: string | FileEntry, text: string][];
  /** The disk: path and content; null when the file cannot be opened. */
  disk?: [path: string, text: string | null][];
  other?: [path: string, text: string][];
  unreadable?: string[];
}

function plan({ known = [], disk = [], other, unreadable = [] }: Case): Promise<Change[]> {
  const found = new Map<string, FileFacts>();
  const list = (rootId: string, files: [string, string | null][]) =>
    files.map(([path, text]) => {
      if (text !== null) found.set(placeKey(rootId, path), facts(text));
      return { path, size: text?.length ?? 0, modifiedAt: 5 };
    });
  const roots = [{ rootId: "r", files: list("r", disk), subtitles: [], unreadable }];
  if (other)
    roots.push({ rootId: "other", files: list("other", other), subtitles: [], unreadable: [] });
  return planScan({
    roots,
    known: new Map(known.map(([id, at]) => [id, typeof at === "string" ? entry(at) : at])),
    facts: found,
    saved: new Map(known.map(([id, , text]) => [id, content(text)])),
  });
}

/** Leaves out the facts, to keep the expectations short. */
const short = (changes: Change[]) =>
  changes
    .map((change) => {
      if (change.kind === "missing") return `missing ${change.id}`;
      if (change.kind === "added") return `added ${change.rootId}/${change.path}`;
      const how = (["moved", "replaced", "returned"] as const).filter((key) => change[key]);
      return `${how.join("+")} ${change.id} ${change.rootId}/${change.path}`;
    })
    .toSorted();

test("a new library gets the permanent IDs of the data format", async () => {
  const changes = await plan({ disk: [["Movies/סרט.mkv", "x"]] });
  const id = await newFileId("r", "Movies/סרט.mkv", 1, "x");
  expect(changes).toEqual([
    { kind: "added", id, rootId: "r", path: "Movies/סרט.mkv", facts: facts("x") },
  ]);
});

test("nothing changed", async () => {
  expect(await plan({ known: [["a", "a.mkv", "x"]], disk: [["a.mkv", "x"]] })).toEqual([]);
});

test("a deleted file becomes missing, once", async () => {
  expect(short(await plan({ known: [["a", "a.mkv", "x"]] }))).toEqual(["missing a"]);
  const gone = entry("a.mkv", { missing: true });
  expect(await plan({ known: [["a", gone, "x"]] })).toEqual([]);
});

test("a file with new content in the same place keeps its ID", async () => {
  const changes = await plan({ known: [["a", "a.mkv", "x"]], disk: [["a.mkv", "better"]] });
  expect(short(changes)).toEqual(["replaced a r/a.mkv"]);
  expect(changes[0]).toMatchObject({ facts: { size: 6 } });
});

test("moved and renamed files keep their IDs", async () => {
  const known: Case["known"] = [
    ["a", "Old/a.mkv", "x"],
    ["b", "Old/b.mkv", "y"],
  ];
  expect(
    short(
      await plan({
        known,
        disk: [
          ["New/a.mkv", "x"],
          ["Old/renamed.mkv", "y"],
        ],
      }),
    ),
  ).toEqual(["moved a r/New/a.mkv", "moved b r/Old/renamed.mkv"]);
});

test("only a change of capitals is a move, not a new file", async () => {
  expect(short(await plan({ known: [["a", "a.mkv", "x"]], disk: [["A.mkv", "x"]] }))).toEqual([
    "moved a r/A.mkv",
  ]);
});

test("files that swapped names swap their IDs", async () => {
  const known: Case["known"] = [
    ["a", "1.mkv", "x"],
    ["b", "2.mkv", "y"],
  ];
  const disk: Case["disk"] = [
    ["1.mkv", "y"],
    ["2.mkv", "x"],
  ];
  expect(short(await plan({ known, disk }))).toEqual(["moved a r/2.mkv", "moved b r/1.mkv"]);
});

test("a file moved over another one leaves that one missing", async () => {
  const known: Case["known"] = [
    ["a", "a.mkv", "x"],
    ["b", "b.mkv", "y"],
  ];
  expect(short(await plan({ known, disk: [["b.mkv", "x"]] }))).toEqual([
    "missing b",
    "moved a r/b.mkv",
  ]);
});

test("a file can move to another library folder", async () => {
  expect(short(await plan({ known: [["a", "a.mkv", "x"]], other: [["b.mkv", "x"]] }))).toEqual([
    "moved a other/b.mkv",
  ]);
});

test("a copy is a new file while the original is still there", async () => {
  expect(
    short(
      await plan({
        known: [["a", "a.mkv", "x"]],
        disk: [
          ["a.mkv", "x"],
          ["copy.mkv", "x"],
        ],
      }),
    ),
  ).toEqual(["added r/copy.mkv"]);
});

test("identical copies that moved are told apart by name", async () => {
  const known: Case["known"] = [
    ["a", "a.mkv", "x"],
    ["b", "b.mkv", "x"],
  ];
  const disk: Case["disk"] = [
    ["New/b.mkv", "x"],
    ["New/a.mkv", "x"],
  ];
  expect(short(await plan({ known, disk }))).toEqual([
    "moved a r/New/a.mkv",
    "moved b r/New/b.mkv",
  ]);
});

test("a missing file is recognised when it comes back, also elsewhere", async () => {
  const gone = entry("a.mkv", { missing: true });
  expect(short(await plan({ known: [["a", gone, "x"]], disk: [["a.mkv", "x"]] }))).toEqual([
    "returned a r/a.mkv",
  ]);
  expect(short(await plan({ known: [["a", gone, "x"]], disk: [["b/a.mkv", "x"]] }))).toEqual([
    "moved+returned a r/b/a.mkv",
  ]);
});

test("nothing is missing in a library folder that was not read", async () => {
  const elsewhere = entry("a.mkv", { rootId: "offline" });
  expect(await plan({ known: [["a", elsewhere, "x"]] })).toEqual([]);
  // The same video in a folder that is read is then a second copy.
  expect(short(await plan({ known: [["a", elsewhere, "x"]], disk: [["a.mkv", "x"]] }))).toEqual([
    "added r/a.mkv",
  ]);
});

test("nothing is missing in a subfolder that could not be opened", async () => {
  const known: Case["known"] = [
    ["a", "Locked/In/a.mkv", "x"],
    ["b", "Locked 2/b.mkv", "y"],
  ];
  expect(short(await plan({ known, unreadable: ["locked"] }))).toEqual(["missing b"]);
});

test("a file that cannot be opened now is neither added nor missing", async () => {
  expect(
    await plan({
      known: [["a", "a.mkv", "x"]],
      disk: [
        ["a.mkv", null],
        ["copying.mkv", null],
      ],
    }),
  ).toEqual([]);
});

test("a file put where a moved one began does not take over its ID", async () => {
  const id = await newFileId("r", "a.mkv", 1, "x");
  const changes = await plan({
    known: [[id, "moved.mkv", "x"]],
    disk: [
      ["moved.mkv", "x"],
      ["a.mkv", "x"],
    ],
  });
  expect(short(changes)).toEqual(["added r/a.mkv"]);
  expect(changes[0]!.id).not.toBe(id);
});

test("of two records in one place, the present one counts", async () => {
  const known: Case["known"] = [
    ["old", entry("a.mkv", { missing: true }), "x"],
    ["new", "a.mkv", "y"],
  ];
  expect(await plan({ known, disk: [["a.mkv", "y"]] })).toEqual([]);
});

test("a file is opened again only after its size or time changed", () => {
  const listed = { path: "a.mkv", size: 1, modifiedAt: 5 };
  expect(isUnchanged(listed, facts("x"))).toBe(true);
  expect(isUnchanged(listed, undefined)).toBe(false);
  expect(isUnchanged({ ...listed, modifiedAt: 6 }, facts("x"))).toBe(false);
  expect(isUnchanged({ ...listed, size: 2 }, facts("x"))).toBe(false);
});

test("music without a picture counts only with surround sound or Dolby Atmos", () => {
  const track = { language: null, codec: null, title: null };
  const wanted = (path: string, ...sounds: [channels: number | null, atmos?: boolean][]) =>
    isWanted(path, {
      ...facts("x"),
      tracks: {
        audio: sounds.map(([channels, atmos = false]) => ({ ...track, channels, atmos })),
        subtitles: [],
      },
    });
  expect(wanted("a.m4a", [6, true])).toBe(true);
  expect(wanted("a.M4A", [null, true])).toBe(true);
  expect(wanted("a.m4a", [6])).toBe(true);
  expect(wanted("a.m4a", [2], [8])).toBe(true);
  expect(wanted("a.m4a", [2])).toBe(false);
  expect(wanted("a.m4a", [null])).toBe(false);
  expect(wanted("a.m4a")).toBe(false);
  expect(isWanted("a.m4a", { ...facts("x"), tracks: null })).toBe(false);
  // It could not be opened, so a known one must not count as gone.
  expect(isWanted("a.m4a", undefined)).toBe(true);
  expect(wanted("a.mkv", [2])).toBe(true);
});

test("an index entry survives being changed by a scan", () => {
  const full = entry("a.mkv", { titleId: "t", type: "movie", season: 0, label: "Cut" });
  expect(unpackFile(packFileEntry({ ...full, missing: true }))).toEqual({ ...full, missing: true });
});

test("20,000 files are compared within seconds", async () => {
  const names = Array.from({ length: 20_000 }, (_, n) => `Folder ${n % 500}/Video ${n}.mkv`);
  const known: Case["known"] = names.map((name, n) => [`id${n}`, name, `content ${n}`]);
  const disk: Case["disk"] = names.map((name, n) => [`Moved/${name}`, `content ${n}`]);
  expect(await plan({ known, disk })).toHaveLength(20_000);
}, 5000);
