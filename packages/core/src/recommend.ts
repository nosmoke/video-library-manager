/** What a person may like, by what they watched and by their thumbs up and down. */
import type { Item } from "./catalog.ts";
import type { ProfileItem } from "./format.ts";

export type Thumb = "up" | "down";

/** What each thumb is saved as, in `rating`. That field has room for finer ratings. */
export const THUMB_RATINGS: Readonly<Record<Thumb, number>> = { up: 10, down: 1 };

export function thumbOf(item: Pick<ProfileItem, "rating"> | undefined): Thumb | null {
  if (item?.rating == null) return null;
  return item.rating > 5 ? "up" : "down";
}

function countInBoth(some: readonly string[], others: readonly string[]): number {
  let count = 0;
  for (const one of some) if (others.includes(one)) count++;
  return count;
}

/** By genres above all, and also by film series and people. 0 for nothing in common. */
export function likenessOf(a: Item, b: Item): number {
  const shared = countInBoth(a.genres, b.genres);
  const all = a.genres.length + b.genres.length - shared;
  const isSameSeries = a.filmSeries !== null && a.filmSeries.id === b.filmSeries?.id;
  return (
    (all === 0 ? 0 : shared / all) +
    (isSameSeries ? 1 : 0) +
    (countInBoth(a.directors, b.directors) > 0 ? 0.5 : 0) +
    0.2 * Math.min(3, countInBoth(a.actors, b.actors))
  );
}

/** Looks random, and is the same for the same text. */
function shuffled(text: string): number {
  let hash = 2_166_136_261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16_777_619);
  return (hash ^ (hash >>> 15)) >>> 0;
}

/** Others each day, and the same ones when something changes meanwhile. */
export const mixed = (items: readonly Item[], day: string): Item[] =>
  items
    .map((item) => ({ item, order: shuffled(day + item.key) }))
    .toSorted((a, b) => a.order - b.order)
    .map(({ item }) => item);

/** A title that says something about a person's taste. */
export interface Taste {
  item: Item;
  /** How much it counts. Below 0 for what they did not like. */
  weight: number;
}

export interface Recommendation {
  item: Item;
  /** The title that it is most like, of those the person liked or watched. */
  because: Item;
}

/** So many of the closest titles count, so that one odd match does not decide alone. */
const CLOSEST = 3;
/** Below this, the two have next to nothing in common. */
const LEAST = 0.2;
/** How much less a title counts for each one before it with the same reason, so that the row varies. */
const REPEATED = 0.15;

/** Of each film series only the first one that is left, because the others go on from there. */
function firstOfSeries(pool: readonly Item[]): Item[] {
  const first = new Map<string, Item>();
  for (const item of pool) {
    const id = item.filmSeries?.id;
    if (id === undefined) continue;
    const known = first.get(id);
    if (!known || (item.year ?? Infinity) < (known.year ?? Infinity)) first.set(id, item);
  }
  return pool.filter((item) => !item.filmSeries || first.get(item.filmSeries.id) === item);
}

/**
 * The titles of `pool` that fit this taste, the best first. A title that is more like what the person
 * did not like than like the rest is left out. Equals come in another order each day.
 */
export function recommend(
  pool: readonly Item[],
  tastes: readonly Taste[],
  count: number,
  day: string,
): Recommendation[] {
  const liked = tastes.filter(({ weight }) => weight > 0);
  const disliked = tastes.filter(({ weight }) => weight < 0);
  let rest = mixed(firstOfSeries(pool), day).flatMap((item) => {
    const likes = liked
      .map((taste) => ({ because: taste.item, score: taste.weight * likenessOf(taste.item, item) }))
      .toSorted((a, b) => b.score - a.score)
      .slice(0, CLOSEST);
    const best = likes[0];
    if (!best || best.score < LEAST) return [];
    const against = Math.max(
      0,
      ...disliked.map((taste) => -taste.weight * likenessOf(taste.item, item)),
    );
    const score = likes.reduce((sum, one) => sum + one.score, 0) / CLOSEST - against;
    return against >= best.score ? [] : [{ item, because: best.because, score }];
  });
  rest = rest.toSorted((a, b) => b.score - a.score);

  const found: Recommendation[] = [];
  const times = new Map<Item, number>();
  while (found.length < count && rest.length > 0) {
    let best = 0;
    let most = -Infinity;
    for (const [i, { because, score }] of rest.entries()) {
      if (score <= most) break; // The others have less, even before anything is taken off.
      const own = score - REPEATED * (times.get(because) ?? 0);
      if (own > most) [best, most] = [i, own];
    }
    const [{ item, because }] = rest.splice(best, 1) as [(typeof rest)[number]];
    times.set(because, (times.get(because) ?? 0) + 1);
    found.push({ item, because });
  }
  return found;
}
