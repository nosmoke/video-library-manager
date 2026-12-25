/** The places on a wall of posters to jump to: letters, years or colors, after its order. */
import {
  isFilmSeries,
  isMusicGroup,
  withoutArticle,
  type Item,
  type Shown,
  type SortId,
} from "@vlm/core";
import { colorName, isGray } from "./colors.ts";

export interface Jump {
  label: string;
  /** Where it begins in the list. */
  index: number;
  /** The hue of a color, or null for black and white. */
  hue?: number | null;
}

const firstLetter = (name: string | null): string | null => {
  if (name === null) return null;
  // As the list is sorted, which puts signs and numbers first.
  const [first = "#"] = withoutArticle(name).normalize("NFD");
  return /\p{L}/u.test(first) ? first.toUpperCase() : "#";
};

/** The items that stand for a stack too, the one that decided its place first. */
function oneOf(
  shown: Shown,
  value: (item: Item) => number | null,
  descending: boolean,
): Item | null {
  if (isMusicGroup(shown)) return null;
  if (!isFilmSeries(shown)) return shown;
  const known = shown.movies.filter((movie) => value(movie) !== null);
  const order = known.toSorted((a, b) => value(a)! - value(b)!);
  return (descending ? order.at(-1) : order[0]) ?? null;
}

const tens = (score: number | null) => (score === null ? null : `${Math.floor(score / 10) * 10}`);

function labelOf(
  shown: Shown,
  sort: SortId,
  descending: boolean,
  colors: ReadonlyMap<string, number> | undefined,
): string | null {
  const valued = (value: (item: Item) => number | null) => {
    const item = oneOf(shown, value, descending);
    return item && value(item);
  };
  switch (sort) {
    case "name":
      return firstLetter(shown.name);
    case "performer":
      return firstLetter("performer" in shown ? shown.performer : shown.name);
    case "year": {
      const year = isMusicGroup(shown)
        ? shown.type === "album"
          ? shown.year
          : null
        : valued((item) => item.year);
      return year === null ? null : `${Math.floor(year / 10)}0s`;
    }
    case "imdb": {
      const score = valued(({ omdb }) => omdb?.imdb ?? null);
      return score === null ? null : String(Math.floor(score));
    }
    case "rotten-tomatoes":
      return tens(valued(({ omdb }) => omdb?.rottenTomatoes ?? null));
    case "metacritic":
      return tens(valued(({ omdb }) => omdb?.metacritic ?? null));
    case "added": {
      const at = valued((item) => item.addedAt);
      return at === null ? null : String(new Date(at).getFullYear());
    }
    case "length": {
      const seconds = valued((item) => item.durationSeconds);
      if (seconds === null) return null;
      return seconds < 1800 ? "Short" : seconds < 3600 ? "½ h" : `${Math.floor(seconds / 3600)} h`;
    }
    case "color": {
      const color = colors?.get(shown.key);
      return color === undefined ? null : colorName(color);
    }
  }
}

/** Empty when there is nothing to choose from. */
export function jumpsFor(
  shown: readonly Shown[],
  sort: SortId | null,
  descending: boolean,
  colors?: ReadonlyMap<string, number>,
): Jump[] {
  if (sort === null) return [];
  const jumps = new Map<string, Jump>();
  shown.forEach((each, index) => {
    const label = labelOf(each, sort, descending, colors) ?? "?";
    if (jumps.has(label)) return;
    const color = sort === "color" ? colors?.get(each.key) : undefined;
    jumps.set(label, { label, index, ...(sort === "color" && { hue: hueOf(color) }) });
  });
  return jumps.size > 1 ? [...jumps.values()] : [];
}

const hueOf = (color: number | undefined) => (color === undefined || isGray(color) ? null : color);
