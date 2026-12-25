/** The names of all episodes of a series in short, so that search finds them without reading more. */
import type { EpisodeInfo } from "./format.ts";
import { isTelling } from "./identify/episode-titles.ts";
import { normalizeName } from "./identify/names.ts";
import { episodeKey } from "./releases.ts";
import type { EpisodeNumber } from "./viewing.ts";

/** Enough for some 1,500 episodes. The index holds the names, and its records must stay small. */
const MOST_LETTERS = 40_000;

/**
 * "1x1 Pilot\nThe Mill" for two episodes in a row that have these names. Specials are included, and
 * names such as "Episode 3" are left out, because the number says the same.
 */
export function packEpisodeNames(
  episodes: readonly Pick<EpisodeInfo, "season" | "episode" | "name">[],
): string[] {
  const runs: { season: number; next: number; text: string }[] = [];
  let letters = 0;
  for (const { season, episode, name } of episodes.toSorted(
    (a, b) => a.season - b.season || a.episode - b.episode,
  )) {
    const plain = name?.replace(/\s+/g, " ").trim();
    if (!plain || !isTelling(normalizeName(plain).replaceAll(" ", ""))) continue;
    letters += plain.length;
    if (letters > MOST_LETTERS) break;
    const run = runs.at(-1);
    if (run?.season === season && run.next === episode + 1) continue; // listed twice
    if (run?.season === season && run.next === episode) {
      run.text += `\n${plain}`;
      run.next++;
    } else runs.push({ season, next: episode + 1, text: `${season}x${episode} ${plain}` });
  }
  return runs.map(({ text }) => text);
}

export interface NamedEpisode extends EpisodeNumber {
  name: string;
}

/** By episodeKey. */
export function readEpisodeNames(packed: readonly string[]): Map<string, NamedEpisode> {
  const found = new Map<string, NamedEpisode>();
  for (const run of packed) {
    const match = /^(\d+)x(\d+) (.+)$/s.exec(run);
    if (!match) continue;
    const [season, from] = [Number(match[1]), Number(match[2])];
    for (const [i, name] of match[3]!.split("\n").entries()) {
      const number = { season, episode: from + i };
      found.set(episodeKey(number), { ...number, name });
    }
  }
  return found;
}
