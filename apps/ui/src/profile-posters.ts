/** Which posters are behind "Who is watching?": those of the profile that is about to be chosen. */
import {
  SECTIONS,
  isInShownCategory,
  limitLibrary,
  markCopies,
  parseTargetKey,
  readCategories,
  targetKey,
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

/** Looks random, and is the same for the same text. */
function shuffled(text: string): number {
  let hash = 2_166_136_261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16_777_619);
  return (hash ^ (hash >>> 15)) >>> 0;
}

/** For each of the seeds in turn, the title that shares most of its genres. */
function similarTo(seeds: readonly Item[], pool: readonly Item[], count: number, day: string) {
  const found = new Set<Item>();
  const known = new Set(seeds);
  // Among equals, others each day, and the same ones when something changes meanwhile.
  const rest = pool
    .filter((item) => item.owned && item.genres.length > 0 && !known.has(item))
    .map((item) => ({ item, order: shuffled(day + item.key) }))
    .toSorted((a, b) => a.order - b.order)
    .map(({ item }) => item);
  const lists = seeds.map(({ genres }) =>
    rest
      .map((item) => {
        const shared = item.genres.filter((genre) => genres.includes(genre)).length;
        return { item, likeness: shared / (item.genres.length + genres.length - shared) };
      })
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
 * Titles that the profile is in the middle of, those it watched last, and others of the same genres,
 * mixed. Nothing that its limits or its categories hide. Empty for a profile that has watched nothing.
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
  const seeds = inTurn([unfinished, recent]).slice(0, MOST_SEEDS);
  const similar = similarTo(seeds, pool, count, day).filter(
    (item) => !known.has(item) && !recent.includes(item),
  );
  return inTurn([unfinished, recent, similar]).slice(0, count);
}
