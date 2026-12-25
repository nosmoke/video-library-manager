/** The players that the app knows by their program, and how each starts in full screen. */
import type { LocalSettings } from "@vlm/core";

type Player = LocalSettings["player"];

/** Taken from the documentation or the source of each player. */
const KNOWN = {
  mpc: { program: /^(mpc-hc|mpc-be|mplayerc)/i, fullScreen: "/fullscreen" },
  vlc: { program: /^vlc(\.|$)/i, fullScreen: "--fullscreen" },
  mpv: { program: /^mpv(\.|$)/i, fullScreen: "--fullscreen" },
  smplayer: { program: /^smplayer(\.|$)/i, fullScreen: "-fullscreen" },
} as const;
type KnownPlayer = keyof typeof KNOWN;

/** Goes by the program where one was chosen by hand, as Kind::of in player.rs does. */
export function knownPlayer({ preset, path }: Pick<Player, "preset" | "path">): KnownPlayer | null {
  const program = path.trim().split(/[\\/]/).at(-1)!;
  if (!program) return preset === "custom" ? null : preset;
  const names = Object.keys(KNOWN) as KnownPlayer[];
  return names.find((name) => KNOWN[name].program.test(program)) ?? null;
}

const fullScreenOf = (player: Player) => {
  const known = knownPlayer(player);
  return known && KNOWN[known].fullScreen;
};

/**
 * Settings from before 0.9.19, and those of a new PC, get the full screen option once, unless
 * the person wrote options of their own. After that the options stay as the person leaves them.
 */
export function withFullScreen(player: Player): Player {
  if (player.fullScreenAdded) return player;
  const option = fullScreenOf(player);
  const isEmpty = player.arguments.length === 0;
  return {
    ...player,
    arguments: option && isEmpty ? [option] : player.arguments,
    fullScreenAdded: true,
  };
}

/** Another player from the list. A path or an option of one means nothing to another. */
export const choosePreset = (player: Player, preset: Player["preset"]): Player =>
  withFullScreen({ ...player, preset, path: "", arguments: [], fullScreenAdded: false });

/** Another program. If that is a different player, only the full screen option is exchanged. */
export function chooseProgram(player: Player, path: string): Player {
  const next = { ...player, path };
  if (knownPlayer(next) === knownPlayer(player)) return next;
  const [before, after] = [fullScreenOf(player), fullScreenOf(next)];
  const others = player.arguments.filter((each) => each !== before && each !== after);
  return { ...next, arguments: after ? [...others, after] : others };
}
