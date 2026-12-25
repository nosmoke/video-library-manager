import { expect, test } from "vitest";
import { choosePreset, chooseProgram, withFullScreen } from "../src/players.ts";

type Player = Parameters<typeof withFullScreen>[0];
const player = (more: Partial<Player> = {}): Player => ({
  preset: "mpc",
  path: "",
  arguments: [],
  ...more,
});

test("the full screen option is filled in once, and stays away when deleted", () => {
  const filled = withFullScreen(player());
  expect(filled.arguments).toEqual(["/fullscreen"]);
  expect(withFullScreen({ ...filled, arguments: [] }).arguments).toEqual([]);
  expect(withFullScreen(player({ arguments: ["/close"] })).arguments).toEqual(["/close"]);
  expect(withFullScreen(player({ preset: "custom" })).arguments).toEqual([]);
});

test("each player from the list gets its own option", () => {
  const vlc = choosePreset(player({ arguments: ["/fullscreen", "/close"] }), "vlc");
  expect(vlc).toMatchObject({ preset: "vlc", path: "", arguments: ["--fullscreen"] });
  expect(choosePreset(vlc, "mpc").arguments).toEqual(["/fullscreen"]);
  expect(choosePreset(vlc, "custom").arguments).toEqual([]);
});

test("a program chosen by hand is known by its name", () => {
  const custom = choosePreset(player(), "custom");
  const option = (program: string) => chooseProgram(custom, `D:\\vlc\\${program}`).arguments;
  expect(option("mpc-be64.exe")).toEqual(["/fullscreen"]);
  expect(option("VLC.exe")).toEqual(["--fullscreen"]);
  expect(option("mpv.exe")).toEqual(["--fullscreen"]);
  expect(option("smplayer.exe")).toEqual(["-fullscreen"]);
  expect(option("other.exe")).toEqual([]);
});

test("another program keeps the options that a person wrote", () => {
  const mine = player({ arguments: ["/fullscreen", "mine"], fullScreenAdded: true });
  const vlc = chooseProgram(mine, "D:\\vlc.exe");
  expect(vlc.arguments).toEqual(["mine", "--fullscreen"]);
  expect(chooseProgram(vlc, "D:\\other.exe").arguments).toEqual(["mine"]);
  // The same player in another place: a deleted option does not come back.
  const deleted = { ...mine, arguments: [] };
  expect(chooseProgram(deleted, "D:\\mpc-hc64.exe").arguments).toEqual([]);
});
