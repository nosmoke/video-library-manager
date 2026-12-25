import { expect, test } from "vitest";
import { choosePreset, chooseProgram, knownPlayer, withOptions } from "../src/players.ts";

type Player = Parameters<typeof withOptions>[0];
const player = (more: Partial<Player> = {}): Player => ({
  preset: "mpc",
  path: "",
  arguments: [],
  ...more,
});

test("the options are filled in once, and stay away when deleted", () => {
  const filled = withOptions(player());
  expect(filled.arguments).toEqual(["/fullscreen", "/close"]);
  expect(withOptions({ ...filled, arguments: ["/close"] }).arguments).toEqual(["/close"]);
  expect(withOptions({ ...filled, arguments: [] }).arguments).toEqual([]);
  expect(withOptions(player({ arguments: ["/mute"] })).arguments).toEqual(["/mute"]);
  expect(withOptions(player({ preset: "custom" })).arguments).toEqual([]);
});

test("each player from the list gets its own options", () => {
  const options = (preset: Player["preset"]) =>
    choosePreset(player({ path: "D:\\x.exe", arguments: ["/fullscreen", "/mute"] }), preset);
  expect(options("vlc")).toMatchObject({
    preset: "vlc",
    path: "",
    arguments: ["--fullscreen", "--play-and-exit"],
  });
  expect(options("mpc").arguments).toEqual(["/fullscreen", "/close"]);
  expect(options("mpv").arguments).toEqual(["--fullscreen", "--keep-open=no"]);
  expect(options("smplayer").arguments).toEqual(["-fullscreen", "-close-at-end"]);
  expect(options("potplayer").arguments).toEqual(["/new"]);
  expect(options("wmp").arguments).toEqual(["{file}", "/fullscreen"]);
  for (const none of ["kmplayer", "gom", "custom"] as const)
    expect(options(none).arguments).toEqual([]);
});

test("a program chosen by hand is known by its name", () => {
  const known = (program: string) => knownPlayer({ preset: "custom", path: `D:\\vlc\\${program}` });
  expect(known("mpc-be64.exe")).toBe("mpc");
  expect(known("VLC.exe")).toBe("vlc");
  expect(known("PotPlayerMini64.exe")).toBe("potplayer");
  expect(known("mpv.exe")).toBe("mpv");
  expect(known("smplayer.exe")).toBe("smplayer");
  expect(known("KMPlayer64.exe")).toBe("kmplayer");
  expect(known("GOM64.exe")).toBe("gom");
  expect(known("wmplayer.exe")).toBe("wmp");
  for (const other of ["gomaudio.exe", "mpvnet.exe", "other.exe"]) expect(known(other)).toBeNull();
});

test("another program keeps the options that a person wrote", () => {
  const mine = player({ arguments: ["/fullscreen", "mine", "/close"], optionsAdded: true });
  const vlc = chooseProgram(mine, "D:\\vlc.exe");
  expect(vlc.arguments).toEqual(["mine", "--fullscreen", "--play-and-exit"]);
  expect(chooseProgram(vlc, "D:\\other.exe").arguments).toEqual(["mine"]);
  // The same player in another place: deleted options do not come back.
  const deleted = { ...mine, arguments: [] };
  expect(chooseProgram(deleted, "D:\\mpc-hc64.exe").arguments).toEqual([]);
});
