// @vitest-environment jsdom
import {
  localSettingsSchema,
  sharedSettingsSchema,
  unpackFile,
  type PlaybackReport,
} from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const native = {
  playVideo: vi.fn(),
  playbackReport: vi.fn(),
  playbackSaved: vi.fn(),
};
const startViewing = vi.fn();
const endViewing = vi.fn();
vi.mock("../src/platform.ts", () => ({ native }));
vi.mock("../src/profiles.ts", () => ({ startViewing, endViewing }));
const { canResume, describePlayFailure, play } = await import("../src/playback.ts");

const file = {
  ...unpackFile(JSON.stringify(["root", "סרטים/It's 100% & more.mkv", 1, "t", 0])),
  id: "f",
  durationSeconds: 1000,
};
const local = localSettingsSchema.parse({
  deviceId: "pc",
  rootLocations: { root: "\\\\PC\\Media" },
});
const viewers = [{ db: {} as never, uid: "u", profileId: "p" }] as const;
const report = (openSeconds: number): PlaybackReport => ({
  openSeconds,
  handedOver: false,
  playedSeconds: null,
  furthestSeconds: null,
  stoppedSeconds: null,
  durationSeconds: null,
});

beforeEach(() => {
  vi.resetAllMocks();
  native.playVideo.mockResolvedValue(7);
  native.playbackSaved.mockResolvedValue(undefined);
  startViewing.mockReturnValue({ id: "h", saved: Promise.resolve() });
  endViewing.mockResolvedValue(undefined);
});

test("a video is found in this PC's own folder, and its viewing is saved", async () => {
  native.playbackReport.mockResolvedValue(report(900));
  const { ended } = await play({ viewers, file, local });
  expect(await ended).toBe("watched");
  expect(native.playVideo).toHaveBeenCalledWith(
    "\\\\PC\\Media",
    "\\\\PC\\Media\\סרטים\\It's 100% & more.mkv",
    local.player,
    null,
  );
  expect(endViewing).toHaveBeenCalledWith(viewers, "h", file, report(900), true, null, undefined);
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});

test("the shared threshold decides", async () => {
  native.playbackReport.mockResolvedValue(report(500));
  const shared = sharedSettingsSchema.parse({ watchedThreshold: 0.5 });
  expect(await (await play({ viewers, file, local, shared })).ended).toBe("watched");
  expect(await (await play({ viewers, file, local })).ended).toBe("partly");
});

test("the place where a long video was stopped is saved, but not of a disc or an extra", async () => {
  const stopped = { ...report(500), playedSeconds: 400, furthestSeconds: 500, stoppedSeconds: 432 };
  native.playbackReport.mockResolvedValue(stopped);
  const placeOf = async (more: object) => {
    await (
      await play({ viewers, file: { ...file, ...more }, local, start: 60 })
    ).ended;
    return endViewing.mock.lastCall![5] as unknown;
  };
  expect(await placeOf({})).toEqual({ seconds: 432, durationSeconds: 1000 });
  expect(native.playVideo.mock.lastCall![3]).toBe(60);
  expect(await placeOf({ path: "Up/BDMV" })).toBeNull();
  expect(await placeOf({ path: "Up.iso" })).toBeNull();
  expect(await placeOf({ role: "featurette" })).toBeNull();
});

test("only MPC and VLC can start in the middle", () => {
  const player = (preset: string, path = "") => ({ preset, path, arguments: [] }) as never;
  expect(canResume(player("mpc"))).toBe(true);
  expect(canResume(player("vlc"))).toBe(true);
  expect(canResume(player("custom"))).toBe(false);
  expect(canResume(player("custom", "D:\\Apps\\MPC-BE64.exe"))).toBe(true);
  expect(canResume(player("custom", "D:\\mpc-hc\\PotPlayer.exe"))).toBe(false);
});

test("a look at a video leaves no trace, and still lets the app close", async () => {
  native.playbackReport.mockResolvedValue(report(990));
  const { ended } = await play({ viewers: null, file, local });
  await ended;
  expect(startViewing).not.toHaveBeenCalled();
  expect(endViewing).not.toHaveBeenCalled();
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});

test("a video that did not start is not in the history", async () => {
  native.playVideo.mockRejectedValue({ code: "player-missing", detail: "x" });
  const error = await play({ viewers, file, local }).catch((failure: unknown) => failure);
  expect(describePlayFailure(error)).toContain("media player was not found");
  expect(startViewing).not.toHaveBeenCalled();

  const elsewhere = { ...file, rootId: "other" };
  await expect(play({ viewers, file: elsewhere, local })).rejects.toThrow("folder-unknown");
});

test("the app may close even when saving fails", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  native.playbackReport.mockResolvedValue(report(1));
  endViewing.mockRejectedValue(new Error("refused"));
  const { ended } = await play({ viewers, file, local });
  await expect(ended).rejects.toThrow("refused");
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});
