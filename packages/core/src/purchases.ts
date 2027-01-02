/**
 * The movies that a person bought on YouTube. YouTube tells apps nothing about purchases, so the person
 * pastes the source of the page that lists them. Each is kept like a disc, and finds its movie the
 * same way; see disc-collection.ts.
 */
import type { Facet } from "./browse.ts";
import type { Item, Purchased } from "./catalog.ts";
import type { TitleEntry } from "./compact-index.ts";
import {
  settledTitles,
  titleFinder,
  type Disc,
  type DiscCollection,
  type DiscFacts,
} from "./disc-collection.ts";

/** The page that lists them, which has to be opened by the person who bought them. */
export const PURCHASES_ADDRESS = "https://www.youtube.com/feed/storefront?bp=kgEDCMkEogUCKAQ%3D";
/** What the address of that page has, and that of no other page of the store. */
const PURCHASES_MARK = "ogUCKAQ";

/** Of a purchase. No ID in DVD Profiler looks like it, so both can share the answers of a person. */
const PREFIX = "yt:";
export const purchaseIdOf = (video: string): string => PREFIX + video;
export const isPurchaseId = (id: string): boolean => id.startsWith(PREFIX);
export const videoOfPurchase = (id: string): string => id.slice(PREFIX.length);

export type PurchasesProblem =
  /** It is not the source of a page of YouTube. */
  | "not-youtube"
  /** It is, but of another page, or of this one for somebody who is not signed in. */
  | "other-page";

export interface PurchasesRead {
  /** By purchaseIdOf. */
  purchases: Map<string, DiscFacts>;
  /** False when YouTube would load more of them while scrolling. */
  isComplete: boolean;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The data of the page, which it holds as JSON in a script. */
function dataOf(source: string): Json | null {
  const start = /\bytInitialData(?:["']\])?\s*=\s*(?=\{)/.exec(source);
  if (!start) return null;
  const from = start.index + start[0].length;
  // YouTube writes every "<" in the data as \u003c, so this is the end of the script.
  const end = source.indexOf("</script", from);
  const text = source.slice(from, end === -1 ? undefined : end).trim();
  try {
    const data: unknown = JSON.parse(text.replace(/;$/, ""));
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** Every object under this name, in the order of the page. */
function allOf(data: unknown, name: string): Json[] {
  const found: Json[] = [];
  const look = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(look);
    else if (isObject(value))
      for (const [key, inner] of Object.entries(value)) {
        if (key === name && isObject(inner)) found.push(inner);
        look(inner);
      }
  };
  look(data);
  return found;
}

function textOf(value: unknown): string {
  if (!isObject(value)) return "";
  if (typeof value.simpleText === "string") return value.simpleText;
  const runs: unknown[] = Array.isArray(value.runs) ? value.runs : [];
  return runs
    .map((run) => (isObject(run) && typeof run.text === "string" ? run.text : ""))
    .join("");
}

/** "2:25:01" */
function minutesOf(length: string): number | null {
  if (!/^\d+(?::\d\d){1,2}$/.test(length)) return null;
  const seconds = length.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  return Math.round(seconds / 60) || null;
}

const CUT = String.raw`(?:un(?:rated|cut)|theatrical|(?:\S+\s+){0,3}(?:edition|cut|version))`;
const EDITIONS = [
  new RegExp(String.raw`\s*[([](${CUT})[)\]]$`, "i"),
  new RegExp(String.raw`(?:\s*:\s*|\s+[–-]\s+)(${CUT})$`, "i"),
  /\s+(unrated|uncut|(?:extended|final|special|theatrical|deluxe|anniversary|director['’]s)\s+(?:edition|cut|version))$/i,
];

/** The name as a database of movies has it, and what the store adds to it. */
export function readStoreName(
  name: string,
  year: number | null,
): { title: string; edition: string | null } {
  let title = name.replace(/\s+/g, " ").trim();
  let edition: string | null = null;
  const withoutYear = () => {
    const plain = title.replace(/\s+\(feature\)$/i, "");
    // "Harbor 1960" and "Harbor (1960)", but not "1960" or a later year that is a part of the name.
    title = plain.replace(/\s+\(?((?:19|20)\d\d)\)?$/, (all, own) =>
      Number(own) === year || all.endsWith(")") ? "" : all,
    );
  };
  withoutYear();
  for (const pattern of EDITIONS) {
    const found = pattern.exec(title);
    if (!found || found.index === 0) continue;
    edition = found[1]!;
    title = title.slice(0, found.index);
    break;
  }
  withoutYear();
  title = title
    .replace(/^Marvel Studios['’]\s+/i, "")
    // "Lantern, The: The Return"
    .replace(/^([^:]+), (the|an?)(?=:|$)/i, "$2 $1");
  return { title, edition };
}

/** Reads the source of the page that lists the purchases. */
export function readPurchases(source: string): PurchasesRead | PurchasesProblem {
  const data = dataOf(source);
  if (!data) return "not-youtube";
  const isPurchases = allOf(data, "tabRenderer").some(
    ({ selected, endpoint }) =>
      selected === true && JSON.stringify(endpoint ?? null).includes(PURCHASES_MARK),
  );
  if (!isPurchases) return "other-page";
  const purchases = new Map<string, DiscFacts>();
  for (const movie of allOf(data, "gridMovieRenderer")) {
    const { videoId } = movie;
    const name = textOf(movie.title);
    if (typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId) || !name) continue;
    // "Drama • 1976", in the language of the person.
    const [year] = /(?:19|20)\d\d$/.exec(textOf(movie.metadata).trim()) ?? [];
    const released = year ? Number(year) : null;
    purchases.set(purchaseIdOf(videoId), {
      ...readStoreName(name, released),
      originalTitle: null,
      year: released,
      minutes: minutesOf(textOf(movie.lengthText)),
      count: 1,
      formats: [],
      number: null,
      boxSet: null,
      seasons: [],
      isSeries: false,
      isSet: false,
    });
  }
  return { purchases, isComplete: allOf(data, "continuationItemRenderer").length === 0 };
}

/** The purchases alone, for what works with discs. */
export const onlyPurchases = ({ purchases, answers }: DiscCollection): DiscCollection => ({
  discs: purchases,
  purchases: new Map(),
  answers,
});

/** What the catalog shows about the purchases of each title, by its ID. */
export function purchasedTitles(
  { purchases, answers }: DiscCollection,
  titles: ReadonlyMap<string, Pick<TitleEntry, "tmdb">>,
): Map<string, Purchased> {
  const find = titleFinder(titles);
  const found = new Map<string, Purchased>();
  // The usual version first, and then the others.
  const sorted = [...purchases].toSorted(
    ([a, one], [b, other]) =>
      Number(one.edition !== null) - Number(other.edition !== null) || (a < b ? -1 : 1),
  );
  for (const [id, purchase] of sorted) {
    const settled = settledTitles(purchase, answers.get(id));
    for (const { title } of settled) {
      const titleId = find(title);
      if (titleId === null) continue;
      const known = found.get(titleId);
      const minutes = settled.length === 1 ? purchase.minutes : null;
      found.set(titleId, {
        videos: [...(known?.videos ?? []), { id: videoOfPurchase(id), name: purchase.title }],
        minutes: known?.minutes ?? minutes,
      });
    }
  }
  return found;
}

/** What is saved after a new list. What the list lacks stays, unless the person wants it gone. */
export const withPurchases = (
  saved: ReadonlyMap<string, Disc>,
  found: ReadonlyMap<string, Disc>,
  removesOthers: boolean,
): Map<string, Disc> => new Map([...(removesOthers ? [] : saved), ...found]);

/** The filter for what was bought. Null when nothing was. */
export function purchaseFacet(items: readonly Item[]): Facet | null {
  if (!items.some(({ purchased }) => purchased)) return null;
  const order = ["On YouTube", "Not purchased"];
  return {
    id: "purchased",
    label: "Purchased",
    values: ({ purchased }) => [order[purchased ? 0 : 1]!],
    order,
  };
}
