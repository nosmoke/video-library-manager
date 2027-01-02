/** Chooses an episode to watch again. */

export interface Seen {
  /** When it was last watched. */
  at: number;
  isFavorite: boolean;
}

/** How much likelier a favorite is than the episode that was watched longest ago. */
const FAVORITE = 1;

/**
 * Any of them can come up, but rather one that was not watched for long, or a favorite. `random` is
 * from 0 up to 1.
 */
export function surpriseFrom<T extends Seen>(seen: readonly T[], random: number): T | null {
  const ranked = seen
    .toSorted((a, b) => b.at - a.at)
    .map((one, rank) => ({
      one,
      weight: (rank + 1) / seen.length + (one.isFavorite ? FAVORITE : 0),
    }));
  let left = random * ranked.reduce((sum, { weight }) => sum + weight, 0);
  for (const { one, weight } of ranked) {
    left -= weight;
    if (left < 0) return one;
  }
  return ranked.at(-1)?.one ?? null;
}
