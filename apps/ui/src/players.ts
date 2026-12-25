/** The players that the app knows, and what they are asked to do by default. */
import type { LocalSettings } from "@vlm/core";

type Player = LocalSettings["player"];
export type KnownPlayer = Exclude<Player["preset"], "custom">;

/**
 * The options come from the documentation or the source of each player. `lacks` is what a player
 * has no option for, as far as is known. Where each one is installed is in locate.rs.
 */
export const PLAYERS: Record<
  KnownPlayer,
  { name: string; program: RegExp; options: readonly string[]; lacks?: string }
> = {
  mpc: {
    name: "MPC (MPC-HC or MPC-BE)",
    program: /^(mpc-hc|mpc-be|mplayerc)/i,
    options: ["/fullscreen", "/close"],
  },
  vlc: {
    name: "VLC",
    program: /^vlc(\.|$)/i,
    options: ["--fullscreen", "--play-and-exit"],
  },
  potplayer: {
    name: "PotPlayer",
    program: /^potplayer/i,
    // A window of its own, so that the app can tell when it closes.
    options: ["/new"],
    lacks: "starting in full screen or closing at the end",
  },
  mpv: {
    name: "mpv",
    program: /^mpv(\.|$)/i,
    options: ["--fullscreen", "--keep-open=no"],
  },
  smplayer: {
    name: "SMPlayer",
    program: /^smplayer(\.|$)/i,
    options: ["-fullscreen", "-close-at-end"],
  },
  kmplayer: {
    name: "KMPlayer",
    program: /^kmplayer/i,
    options: [],
    lacks: "starting in full screen or closing at the end",
  },
  gom: {
    name: "GOM Player",
    program: /^gom(64)?(\.|$)/i,
    options: [],
    lacks: "starting in full screen or closing at the end",
  },
  wmp: {
    name: "Windows Media Player Legacy",
    program: /^wmplayer(\.|$)/i,
    // It wants the video first.
    options: ["{file}", "/fullscreen"],
    lacks: "closing at the end",
  },
};
const NAMES = Object.keys(PLAYERS) as KnownPlayer[];

/** Goes by the program where one was chosen by hand, as Kind::of in player.rs does. */
export function knownPlayer({ preset, path }: Pick<Player, "preset" | "path">): KnownPlayer | null {
  const program = path.trim().split(/[\\/]/).at(-1)!;
  if (!program) return preset === "custom" ? null : preset;
  return NAMES.find((name) => PLAYERS[name].program.test(program)) ?? null;
}

const optionsOf = (player: Player): readonly string[] => {
  const known = knownPlayer(player);
  return known ? PLAYERS[known].options : [];
};

/**
 * Settings from before 0.9.20, and those of a new PC, get the options of the player once, unless
 * the person wrote some of their own. After that they stay as the person leaves them.
 */
export function withOptions(player: Player): Player {
  if (player.optionsAdded) return player;
  const isEmpty = player.arguments.length === 0;
  return {
    ...player,
    arguments: isEmpty ? [...optionsOf(player)] : player.arguments,
    optionsAdded: true,
  };
}

/** Another player from the list. A path or an option of one means nothing to another. */
export const choosePreset = (player: Player, preset: Player["preset"]): Player =>
  withOptions({ ...player, preset, path: "", arguments: [], optionsAdded: false });

/** Another program. If that is a different player, only the options of the app are exchanged. */
export function chooseProgram(player: Player, path: string): Player {
  const next = { ...player, path };
  if (knownPlayer(next) === knownPlayer(player)) return next;
  const [before, after] = [optionsOf(player), optionsOf(next)];
  const own = player.arguments.filter((each) => !before.includes(each) && !after.includes(each));
  return { ...next, arguments: [...own, ...after] };
}
