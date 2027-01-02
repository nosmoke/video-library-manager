/**
 * Sources sometimes have the text of one episode at another: "The Mill" at "Harbor", years later.
 * Such a text is replaced by that of another source, or else left out.
 */
import type { EpisodeInfo } from "../format.ts";
import { episodeKey } from "../releases.ts";
import { normalizeName } from "./names.ts";
import { LATER } from "./repeats.ts";

/** Shorter texts can be alike by chance. */
const FEWEST_WORDS = 12;
/** The share of the shorter text that the other one has too. */
const COPY_FROM = 0.9;
/** Words in a row that a copy has in common with its original. */
const ROW = 6;
/** What more episodes than this have in common is a phrase of the show. */
const MOST_ALIKE = 5;
/** Shorter words of a name are mostly small ones, and say nothing about the episode. */
const SHORTEST = 4;
const USUAL = new Set(
  "part episode chapter with from into that this what when where your".split(" "),
);

const wordsOf = (text: string | null) =>
  normalizeName(text ?? "")
    .split(" ")
    .filter(Boolean);
const nameOf = ({ name }: EpisodeInfo) =>
  new Set(
    wordsOf((name ?? "").replace(new RegExp(LATER, "giu"), " ")).filter(
      (word) => word.length >= SHORTEST && /\p{L}/u.test(word) && !USUAL.has(word),
    ),
  );
const meets = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((one) => b.has(one));

function isCopy(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const [short, long] = a.size < b.size ? [a, b] : [b, a];
  if (short.size < FEWEST_WORDS) return false;
  return [...short].filter((word) => long.has(word)).length >= short.size * COPY_FROM;
}

/**
 * The episodes with the text of another one, by that other one. Their names have nothing in common,
 * and the text has a word of the other name and none of their own.
 */
export function misplacedOverviews(
  episodes: readonly EpisodeInfo[],
): Map<EpisodeInfo, EpisodeInfo> {
  const rows = new Map<string, Set<EpisodeInfo>>();
  const texts = new Map<EpisodeInfo, ReadonlySet<string>>();
  for (const one of episodes) {
    const words = wordsOf(one.overview);
    texts.set(one, new Set(words));
    for (let i = 0; i + ROW <= words.length; i++) {
      const row = words.slice(i, i + ROW).join(" ");
      rows.set(row, (rows.get(row) ?? new Set()).add(one));
    }
  }
  const near = new Map<EpisodeInfo, Set<EpisodeInfo>>();
  for (const alike of rows.values()) {
    if (alike.size < 2 || alike.size > MOST_ALIKE) continue;
    for (const one of alike) {
      const others = near.get(one) ?? new Set();
      for (const other of alike) if (other !== one) others.add(other);
      near.set(one, others);
    }
  }
  const found = new Map<EpisodeInfo, EpisodeInfo>();
  for (const [one, others] of near) {
    const [text, name] = [texts.get(one)!, nameOf(one)];
    if (name.size === 0 || meets(name, text)) continue;
    for (const other of others) {
      // Two episodes that were shown together often share a text.
      if (one.season === other.season && Math.abs(one.episode - other.episode) === 1) continue;
      const otherName = nameOf(other);
      if (meets(name, otherName) || !meets(otherName, text)) continue;
      if (isCopy(text, texts.get(other)!)) found.set(one, other);
    }
  }
  return found;
}

/** The same list with the texts that other lists have for those episodes, by their names. */
export async function withOwnOverviews(
  episodes: EpisodeInfo[],
  /** Asked one after another, and only while a text is missing. */
  lists: ((seasons: number[]) => Promise<readonly EpisodeInfo[] | null>)[],
): Promise<EpisodeInfo[]> {
  const wrong = misplacedOverviews(episodes);
  if (wrong.size === 0) return episodes;
  const right = new Map<EpisodeInfo, EpisodeInfo>();
  const days = new Map<string, number>();
  for (const { airDate } of episodes) if (airDate) days.set(airDate, (days.get(airDate) ?? 0) + 1);
  for (const ask of lists) {
    const open = [...wrong].filter(([one]) => !right.has(one));
    if (open.length === 0) break;
    const list = (await ask([...new Set(open.map(([{ season }]) => season))])) ?? [];
    for (const [one, other] of open) {
      const name = normalizeName(one.name ?? "");
      const [same, ...more] = list.filter((each) => normalizeName(each.name ?? "") === name);
      if (!same?.overview || more.length > 0) continue;
      if (isCopy(new Set(wordsOf(same.overview)), new Set(wordsOf(other.overview)))) continue;
      // The day can have been copied with the text.
      const isShared = (days.get(one.airDate ?? "") ?? 0) > 1;
      const airDate = (isShared && same.airDate) || one.airDate;
      right.set(one, { ...one, airDate, overview: same.overview });
    }
  }
  const keys = new Set([...wrong.keys()].map(episodeKey));
  return episodes.map(
    (one) => right.get(one) ?? (keys.has(episodeKey(one)) ? { ...one, overview: null } : one),
  );
}
