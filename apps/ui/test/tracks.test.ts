// @vitest-environment jsdom
import { unpackFile } from "@vlm/core";
import { expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { readTracks } = await import("../src/tracks.ts");

const file = (rootId: string, path: string) => unpackFile(JSON.stringify([rootId, path, 1]));

test("files out of reach are left out, and one folder does not stop the others", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const read = vi.fn(async (folder: string, paths: string[]) => {
    if (folder === "X:") throw new Error("offline");
    return {
      tracks: paths.map((path) => (path === "a.mkv" ? { audio: [], subtitles: [] } : null)),
      reached: paths.map((path) => path !== "gone.mkv"),
      videos: ["A.mkv", "b.mpg"],
      subtitles: ["a.he.srt"],
    };
  });
  const files = [
    ["1", file("r", "a.mkv")],
    ["2", file("r", "b.mpg")],
    ["3", file("r", "gone.mkv")],
    ["4", file("offline", "a.mkv")],
    ["5", file("elsewhere", "a.mkv")],
  ] as const;
  const found = await readTracks(files, read, { r: "D:", offline: "X:" });
  expect([...found.keys()]).toEqual(["1", "2"]);
  expect(found.get("1")).toMatchObject({ audio: [], subtitles: [{ language: "he" }] });
  expect(found.get("2")).toEqual({ audio: null, subtitles: null, hdr: null });
  expect(read).toHaveBeenCalledTimes(2);
});
