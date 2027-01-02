/** What Home suggests to a profile: what to watch again, and what else it may like. */
import {
  isDiscOnly,
  isExtra,
  isPickable,
  parseTargetKey,
  recommend,
  targetKey,
  thumbOf,
  videoWatchedAt,
  type Catalog,
  type Item,
  type ItemTarget,
  type ProfileItems,
  type Taste,
} from "@vlm/core";
import type { LibraryIndex } from "./library-index.ts";
import {
  filesOf,
  isStarted,
  isWatched,
  localDay,
  nextFile,
  nextOf,
  offeredLate,
  stoppedIn,
  type DiscsOf,
} from "./watching.ts";
import { formatDay } from "./text.ts";

const MOST_AGAIN = 40;
const MOST_RECOMMENDED = 30;
/** So many of the latest titles say what a person likes. Older ones say less about today. */
const MOST_WATCHED = 40;
/** The same for thumbs and favorites. */
const MOST_THUMBS = 40;

/** A thumb up says more than a star, and both say more than having watched something. */
const WEIGHT = { thumbUp: 1.5, favorite: 1.3, watched: 1, watchedLongAgo: 0.5, thumbDown: -0.5 };

interface Suggestion {
  item: Item;
  note: string;
}

/** All titles that the profile has marked in any way, each once. */
function markedTitles(library: LibraryIndex, marks: ProfileItems): Map<string, ItemTarget> {
  const found = new Map<string, ItemTarget>();
  for (const key of marks.keys()) {
    let target = parseTargetKey(key);
    // It may have been identified since.
    const titleId = target?.type === "file" ? library.files.get(target.id)?.titleId : null;
    if (titleId) target = { type: "title", id: titleId };
    if (target?.type === "title") found.set(targetKey(target), target);
  }
  return found;
}

/** When a movie, or anything of a series, was last watched. Extras do not count. */
function lastWatchedAt(
  library: LibraryIndex,
  marks: ProfileItems,
  target: ItemTarget,
): number | null {
  const own = Object.entries(marks.get(targetKey(target))?.watched ?? {}).flatMap(([part, at]) =>
    part === "main" || /^s\d/.test(part) ? [at] : [],
  );
  const files = filesOf(library, target).flatMap((file) =>
    isExtra(file.role) ? [] : (videoWatchedAt(marks, file) ?? []),
  );
  const times = [...own, ...files];
  return times.length > 0 ? times.reduce((a, b) => Math.max(a, b)) : null;
}

/** Nothing to go on with. A series with a next episode or one that came late is in Continue watching. */
function isDone(library: LibraryIndex, marks: ProfileItems, target: ItemTarget, discs: DiscsOf) {
  if (stoppedIn(library, marks, target)) return false;
  if (library.titles.get(target.id)?.kind !== "series") return isWatched(library, marks, target);
  if (offeredLate(library, marks, target).length > 0) return false;
  const next = nextOf(library, marks, target, discs);
  return next.state !== "on-disc" && nextFile(library, marks, target, next) === null;
}

/** What is suggested at all. Without discs, only what the app can play. */
const isSuggested = (item: Item, withDiscs: boolean) =>
  isPickable(item) && (withDiscs || !isDiscOnly(item));

/** What was watched to the end: what the person liked first, and then the rest, the latest first. */
export function watchAgain(
  library: LibraryIndex,
  marks: ProfileItems,
  /** What the profile sees. */
  shown: Pick<Catalog, "byKey">,
  /** The whole catalog. */
  discs: DiscsOf,
  withDiscs = true,
): Suggestion[] {
  return [...markedTitles(library, marks)]
    .flatMap(([key, target]) => {
      const item = shown.byKey.get(key);
      const mark = marks.get(key);
      const thumb = thumbOf(mark);
      if (!item || thumb === "down" || !isSuggested(item, withDiscs)) return [];
      const at = lastWatchedAt(library, marks, target);
      if (at === null || !isDone(library, marks, target, discs)) return [];
      return [{ item, at, isLiked: thumb === "up" || mark?.favoriteAt != null }];
    })
    .toSorted((a, b) => Number(b.isLiked) - Number(a.isLiked) || b.at - a.at)
    .slice(0, MOST_AGAIN)
    .map(({ item, at }) => ({
      item,
      note:
        item.kind !== "series"
          ? `Watched on ${formatDay(localDay(new Date(at)))}`
          : isWatched(library, marks, item.target)
            ? "All watched"
            : "Watched to the last episode",
    }));
}

/** What the profile has not watched yet, and is like what it liked or watched. */
export function recommended(
  library: LibraryIndex,
  marks: ProfileItems,
  shown: Pick<Catalog, "byKey" | "items">,
  withDiscs = true,
  day = localDay(),
): Suggestion[] {
  const judged: (Taste & { at: number })[] = [];
  const watched: { item: Item; at: number }[] = [];
  /** What the person knows, or has judged already. */
  const known = new Set<string>();
  for (const [key, target] of markedTitles(library, marks)) {
    const mark = marks.get(key);
    const thumb = thumbOf(mark);
    if (thumb || isStarted(library, marks, target)) known.add(key);
    const item = shown.byKey.get(key);
    // A song or a clip says little about movies.
    if (!item || !(isPickable(item) || !item.owned)) continue;
    const at = lastWatchedAt(library, marks, target);
    const weight =
      thumb === "up"
        ? WEIGHT.thumbUp
        : thumb === "down"
          ? WEIGHT.thumbDown
          : mark?.favoriteAt != null
            ? WEIGHT.favorite
            : null;
    if (weight !== null) judged.push({ item, weight, at: mark!.updatedAt });
    else if (at !== null) watched.push({ item, at });
  }
  const latest = watched.toSorted((a, b) => b.at - a.at).slice(0, MOST_WATCHED);
  const thumbs = judged.toSorted((a, b) => b.at - a.at).slice(0, MOST_THUMBS);
  const tastes: Taste[] = [
    ...thumbs,
    ...latest.map(({ item }, i) => ({
      item,
      weight: WEIGHT.watched - ((WEIGHT.watched - WEIGHT.watchedLongAgo) * i) / MOST_WATCHED,
    })),
  ];
  const liked = new Set(thumbs.filter(({ weight }) => weight > 0).map(({ item }) => item));
  const pool = shown.items.filter((item) => isSuggested(item, withDiscs) && !known.has(item.key));
  return recommend(pool, tastes, MOST_RECOMMENDED, day).map(({ item, because }) => ({
    item,
    note: `Because you ${liked.has(because) ? "like" : "watched"} ${because.name}`,
  }));
}
