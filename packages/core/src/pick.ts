/** "Pick for me": the moods and lengths to choose from, and the draw. */
import { SECTIONS } from "./browse.ts";
import type { Item } from "./catalog.ts";

interface Choice {
  id: string;
  label: string;
  has: (item: Item) => boolean;
}

/** TMDB and TVmaze name some genres differently, and TMDB joins some for series. */
const genre = (names: RegExp) => (item: Item) => item.genres.some((name) => names.test(name));

export const MOODS: readonly Choice[] = [
  { id: "funny", label: "Funny", has: genre(/comedy/i) },
  { id: "exciting", label: "Exciting", has: genre(/action|adventure|western|^war\b/i) },
  { id: "tense", label: "Tense", has: genre(/thriller|crime|mystery/i) },
  { id: "scary", label: "Scary", has: genre(/horror/i) },
  { id: "moving", label: "Moving", has: genre(/drama/i) },
  { id: "romantic", label: "Romantic", has: genre(/romance/i) },
  {
    id: "otherworldly",
    label: "Out of this world",
    has: genre(/science.fiction|sci-?fi|fantasy|supernatural/i),
  },
  { id: "animated", label: "Animated", has: genre(/animation|anime/i) },
  { id: "true", label: "True stories", has: genre(/documentary|history/i) },
];

/** A series has no length of its own, and an unknown length is in none of these. */
const lasts = (from: number, to: number) => (item: Item) =>
  item.kind !== "series" &&
  item.durationSeconds !== null &&
  item.durationSeconds >= from * 60 &&
  item.durationSeconds < to * 60;

export const LENGTHS: readonly Choice[] = [
  { id: "episode", label: "Just an episode", has: (item) => item.kind === "series" },
  { id: "short", label: "Under 1½ hours", has: lasts(1, 90) },
  { id: "medium", label: "1½ to 2 hours", has: lasts(90, 120) },
  { id: "long", label: "Over 2 hours", has: lasts(120, Infinity) },
];

/** What an evening can be spent on: no songs, clips, or titles that are not here. */
export const isPickable = (item: Item): boolean =>
  item.owned &&
  (SECTIONS.movies(item) ||
    SECTIONS.series(item) ||
    SECTIONS["web-series"](item) ||
    SECTIONS["stand-up"](item) ||
    SECTIONS.musicals(item));

export interface PickChoices {
  /** The ID of a mood or a length. Null, or an unknown one, allows everything. */
  mood: string | null;
  length: string | null;
}

export function fitting(items: readonly Item[], { mood, length }: PickChoices): Item[] {
  const chosen = [
    MOODS.find(({ id }) => id === mood),
    LENGTHS.find(({ id }) => id === length),
  ].filter((choice) => choice !== undefined);
  return items.filter((item) => chosen.every(({ has }) => has(item)));
}

/**
 * Takes some at random, each once. Those drawn lately, the last one at the end, come only
 * when there are no others, and then the oldest first.
 */
export function draw(
  pool: readonly Item[],
  count: number,
  recent: readonly string[] = [],
  random: () => number = Math.random,
): Item[] {
  const lately = new Map(recent.map((key, at) => [key, at]));
  return pool
    .map((item) => ({ item, order: lately.get(item.key) ?? -1, chance: random() }))
    .toSorted((a, b) => a.order - b.order || a.chance - b.chance)
    .slice(0, count)
    .map(({ item }) => item);
}
