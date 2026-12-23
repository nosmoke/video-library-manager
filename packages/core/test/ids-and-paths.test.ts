import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import {
  can,
  checkCompatibility,
  fingerprint,
  isInFolder,
  newFileId,
  pacificDay,
  targetKey,
  toLocalPath,
  toStoredPath,
  watchKey,
} from "../src/index.ts";

test("two PCs give the same new file the same ID", async () => {
  const id = await newFileId("root", "Movies/סרט.mkv", 10, "ff");
  expect(id).toMatch(/^[\w-]{20}$/);
  expect(await newFileId("root", "Movies/סרט.mkv", 10, "ff")).toBe(id);
  expect(await newFileId("root", "Movies/סרט.mkv", 11, "ff")).not.toBe(id);
  // The parts are separated, so they cannot run into each other.
  expect(await newFileId("a", "bc", 1, "f")).not.toBe(await newFileId("ab", "c", 1, "f"));
});

test("a fingerprint covers both ends of a large file and all of a small one", async () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const small = new Uint8Array(131_072).fill(1);
  expect(await fingerprint(small)).toBe(sha(small));

  const large = new Uint8Array(300_000).fill(1);
  const before = await fingerprint(large);
  expect(before).toBe(sha(small));
  large[299_999] = 2;
  expect(await fingerprint(large)).not.toBe(before);
});

test("fingerprints are the same as those of the scanner", async () => {
  // The same bytes and results as in apps/windows/src-tauri/src/scan.rs.
  const bytes = (size: number) => Uint8Array.from({ length: size }, (_, n) => n % 251);
  expect(await fingerprint(bytes(3))).toBe(
    "ae4b3280e56e2faf83f414a6e3dabe9d5fbe18976544c05fed121accb85b53fc",
  );
  expect(await fingerprint(bytes(131_072))).toBe(
    "feb1e4409d009e0ec502eaabe321f86b5197a881e9b765252ec8a75d6957596d",
  );
  expect(await fingerprint(bytes(200_000))).toBe(
    "88699cfd743d20dbd393392f3456a4901ff114d7d86e768d844070ce4ed93b3c",
  );
});

test("the same file has one stored path, wherever its folder is", () => {
  expect(toStoredPath("Movies\\סרט טוב\\a.mkv")).toBe("Movies/סרט טוב/a.mkv");
  expect(toLocalPath("D:\\Media\\", "Movies/a.mkv")).toBe("D:\\Media\\Movies\\a.mkv");
  expect(toLocalPath("\\\\PC\\Media", "Movies/a.mkv")).toBe("\\\\PC\\Media\\Movies\\a.mkv");
  expect(toLocalPath("D:\\", "a.mkv")).toBe("D:\\a.mkv");
});

test.each(["", "..\\x.mkv", "a/../../x.mkv", "a//b", "./a"])("refuses the path %j", (path) => {
  expect(() => toStoredPath(path)).toThrow();
});

test("a stored path cannot point outside its folder", () => {
  expect(() => toLocalPath("D:\\Media", "../secret.mkv")).toThrow();
  expect(() => toLocalPath("D:\\Media", "C:/secret.mkv")).toThrow();
});

test("folder checks ignore case but respect whole names", () => {
  expect(isInFolder("Movies/Kids/a.mkv", "movies/kids")).toBe(true);
  expect(isInFolder("Movies/Kids2/a.mkv", "Movies/Kids")).toBe(false);
  expect(isInFolder("a.mkv", "")).toBe(true);
});

test("keys for marks and history", () => {
  expect(targetKey({ type: "title", id: "t1" })).toBe("title_t1");
  expect(watchKey({ type: "episode", season: 1, episode: 2 })).toBe("s1e2");
  expect(watchKey({ type: "extra", fileId: "x" })).toBe("f:x");
});

test("days follow Pacific time, in winter and summer", () => {
  expect(pacificDay(new Date("2026-12-23T07:59:00Z"))).toBe("2026-12-22");
  expect(pacificDay(new Date("2026-12-23T08:00:00Z"))).toBe("2026-12-23");
  expect(pacificDay(new Date("2026-07-01T06:59:00Z"))).toBe("2026-06-30");
  expect(pacificDay(new Date("2026-07-01T07:00:00Z"))).toBe("2026-07-01");
});

test("an app older than the database is told to update", () => {
  expect(checkCompatibility(null, 1)).toBe("new-database");
  expect(checkCompatibility(1, 1)).toBe("ok");
  expect(checkCompatibility(2, 1)).toBe("update-app");
  expect(checkCompatibility(1, 2)).toBe("upgrade-database");
});

test("the website has none of the Windows-only abilities", () => {
  for (const ability of ["scan", "identify", "play", "local-settings"] as const) {
    expect(can("windows", ability)).toBe(true);
    expect(can("web", ability)).toBe(false);
  }
});
