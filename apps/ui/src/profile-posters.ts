/** Which posters are behind "Who is watching?": those of the profile that is about to be chosen. */
import {
  SECTIONS,
  isInShownCategory,
  likenessOf,
  limitLibrary,
  markCopies,
  mixed,
  parseTargetKey,
  readCategories,
  targetKey,
  thumbOf,
  type Catalog,
  type Item,
  type ItemTarget,
  type ProfileItems,
} from "@vlm/core";
import type { LibraryIndex } from "./library-index.ts";
import type { NamedProfile } from "./profiles.ts";
import { continueWatching, filesOf, resumeWatching } from "./watching.ts";

/** Only so many of the latest titles say what else a person may like. */
const MOST_SEEDS = 16;

/** Movies and series with a poster from the web. A still from a video, or an album cover, is none. */
const hasPoster = (item: Item): boolean =>
  item.posterPath !== null &&
  (SECTIONS.movies(item) || SECTIONS.series(item) || SECTIONS["web-series"](item));

/** The titles of which a movie or an episode was watched, the latest first. */
function lastWatched(library: LibraryIndex, marks: ProfileItems): ItemTarget[] {
  const latest = new Map<string, { target: ItemTarget; at: number }>();
  for (const [key, { watched }] of marks) {
    let target = parseTargetKey(key);
    // It may have been identified since.
    const titleId = target?.type === "file" ? library.files.get(target.id)?.titleId : null;
    if (titleId) target = { type: "title", id: titleId };
    // Not the trailers and other extras.
    const times = Object.entries(watched).flatMap(([part, at]) =>
      part === "main" || /^s\d/.test(part) ? [at] : [],
    );
    if (!target || times.length === 0) continue;
    const at = Math.max(...times);
    const id = targetKey(target);
    if (at > (latest.get(id)?.at ?? -Infinity)) latest.set(id, { target, at });
  }
  return [...latest.values()].toSorted((a, b) => b.at - a.at).map(({ target }) => target);
}

/** One from each list in turn, each title once. */
function inTurn(lists: readonly (readonly Item[])[]): Item[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const turns = Array.from({ length: longest }, (_, i) => lists.flatMap((list) => list[i] ?? []));
  return [...new Set(turns.flat())];
}

/** For each of the seeds in turn, the title that is most like it. */
function similarTo(seeds: readonly Item[], pool: readonly Item[], count: number, day: string) {
  const found = new Set<Item>();
  // So that equals come in this order.
  const rest = mixed(
    pool.filter((item) => item.owned),
    day,
  );
  const lists = seeds.map((seed) =>
    rest
      .map((item) => ({ item, likeness: likenessOf(seed, item) }))
      .filter(({ likeness }) => likeness > 0)
      .toSorted((a, b) => b.likeness - a.likeness)
      .map(({ item }) => item),
  );
  const next = lists.map(() => 0);
  while (found.size < count) {
    const before = found.size;
    for (const [i, list] of lists.entries()) {
      while (next[i]! < list.length && found.has(list[next[i]!]!)) next[i]!++;
      const item = list[next[i]!];
      if (item && found.size < count) found.add(item);
    }
    if (found.size === before) break;
  }
  return [...found];
}

/**
 * Titles that the profile is in the middle of, those it watched last, its favorites and wishlist, and
 * others that are like these, mixed. Any others fill the rest, and all of the wall of a profile that has watched nothing. Nothing
 * that its limits or its categories hide, or that got a thumbs down.
 */
export function profilePosters(
  /** All of the library, whatever the limits. */
  library: LibraryIndex,
  whole: Catalog,
  { limits, hiddenCategories }: Pick<NamedProfile, "limits" | "hiddenCategories">,
  items: ProfileItems,
  count: number,
  day: string,
): Item[] {
  const visible = limitLibrary(library, limits);
  const hidden = readCategories(hiddenCategories);
  const pool = whole.items.filter(
    (item) =>
      hasPoster(item) &&
      thumbOf(items.get(item.key)) !== "down" &&
      item.target.type === "title" &&
      visible.titles.has(item.target.id) &&
      isInShownCategory(item, hidden),
  );
  const byKey = new Map(pool.map((item) => [item.key, item]));
  const shown = (targets: readonly ItemTarget[]) =>
    targets.flatMap((target) => byKey.get(targetKey(target)) ?? []);

  const marks = markCopies(items, (id) => filesOf(visible, { type: "title", id })).items;
  const started = [...resumeWatching(visible, marks), ...continueWatching(visible, marks, whole)];
  const unfinished = [...new Set(shown(started.map(({ target }) => target)))];
  const known = new Set(unfinished);
  const recent = shown(lastWatched(visible, marks)).filter((item) => !known.has(item));
  recent.forEach((item) => known.add(item));
  /** The titles with this mark, the latest first. */
  const marked = (kind: "favoriteAt" | "wishlistAt") =>
    [...marks]
      .flatMap(([key, { [kind]: at }]) => {
        const item = byKey.get(key);
        return item && at != null && !known.has(item) ? [{ item, at }] : [];
      })
      .toSorted((a, b) => b.at - a.at)
      .map(({ item }) => item);
  const chosen = inTurn([marked("favoriteAt"), marked("wishlistAt")]);
  chosen.forEach((item) => known.add(item));
  const seeds = inTurn([unfinished, recent, chosen]).slice(0, MOST_SEEDS);
  const similar = similarTo(
    seeds,
    pool.filter((item) => !known.has(item)),
    count,
    day,
  );
  const own = inTurn([unfinished, recent, chosen, similar]).slice(0, count);
  if (own.length === count) return own;
  const others = mixed(
    pool.filter((item) => item.owned && !own.includes(item)),
    day,
  );
  return [...own, ...others].slice(0, count);
}
