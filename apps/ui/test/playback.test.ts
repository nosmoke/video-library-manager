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
const { describePlayFailure, play } = await import("../src/playback.ts");

const file = {
  ...unpackFile(JSON.stringify(["root", "סרטים/It's 100% & more.mkv", 1, "t", 0])),
  id: "f",
  durationSeconds: 1000,
};
const local = localSettingsSchema.parse({
  deviceId: "pc",
  rootLocations: { root: "\\\\PC\\Media" },
});
const profile = { db: {} as never, uid: "u", profileId: "p" };
const report = (openSeconds: number): PlaybackReport => ({
  openSeconds,
  handedOver: false,
  playedSeconds: null,
  furthestSeconds: null,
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
  const { ended } = await play({ profile, file, local });
  expect(await ended).toBe("watched");
  expect(native.playVideo).toHaveBeenCalledWith(
    "\\\\PC\\Media",
    "\\\\PC\\Media\\סרטים\\It's 100% & more.mkv",
    local.player,
  );
  expect(endViewing).toHaveBeenCalledWith(profile, "h", file, report(900), true);
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});

test("the shared threshold decides", async () => {
  native.playbackReport.mockResolvedValue(report(500));
  const shared = sharedSettingsSchema.parse({ watchedThreshold: 0.5 });
  expect(await (await play({ profile, file, local, shared })).ended).toBe("watched");
  expect(await (await play({ profile, file, local })).ended).toBe("partly");
});

test("a look at a video leaves no trace, and still lets the app close", async () => {
  native.playbackReport.mockResolvedValue(report(990));
  const { ended } = await play({ profile: null, file, local });
  await ended;
  expect(startViewing).not.toHaveBeenCalled();
  expect(endViewing).not.toHaveBeenCalled();
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});

test("a video that did not start is not in the history", async () => {
  native.playVideo.mockRejectedValue({ code: "player-missing", detail: "x" });
  const error = await play({ profile, file, local }).catch((failure: unknown) => failure);
  expect(describePlayFailure(error)).toContain("media player was not found");
  expect(startViewing).not.toHaveBeenCalled();

  const elsewhere = { ...file, rootId: "other" };
  await expect(play({ profile, file: elsewhere, local })).rejects.toThrow("folder-unknown");
});

test("the app may close even when saving fails", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  native.playbackReport.mockResolvedValue(report(1));
  endViewing.mockRejectedValue(new Error("refused"));
  const { ended } = await play({ profile, file, local });
  await expect(ended).rejects.toThrow("refused");
  expect(native.playbackSaved).toHaveBeenCalledWith(7);
});
