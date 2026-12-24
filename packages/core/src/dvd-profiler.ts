/**
 * Reads the XML that DVD Profiler exports. Only what the app shows is taken out of it: prices,
 * loans, notes and reviews are never kept.
 */
import { sortFormats, type DiscFacts } from "./disc-collection.ts";

export interface DvdProfilerExport {
  /** By their ID in DVD Profiler. */
  discs: Map<string, DiscFacts>;
  /** Box sets that are not listed themselves, because the movies in them are. */
  boxSets: number;
  /** Parts of box sets that have no profile of their own, so nothing is known about them. */
  withoutProfile: number;
  /** On the wish list, ordered, or in another list that is not owned. */
  notOwned: number;
}

const FORMATS = [
  ["UltraHD", "4K Blu-ray"],
  ["BluRay", "Blu-ray"],
  ["HDDVD", "HD DVD"],
  ["DVD", "DVD"],
] as const;

/** The file says its encoding itself, which is that of older Windows programs. */
export function decodeExport(bytes: Uint8Array): string {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const encoding = /encoding="([\w-]+)"/.exec(start)?.[1] ?? "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/**
 * On a PC with Hebrew as its language for older programs, the export still says "windows-1252", so
 * its letters arrive as accented ones: "\u00f9\u00ec\u00e5\u00ed" for "שלום". No real word has only those.
 */
export function repairHebrew(text: string): string {
  if (!/(?<!\p{L})[\u00e0-\u00fa]{3,}(?!\p{L})/u.test(text)) return text;
  return text.replace(/(?<![\p{L}])[\u00e0-\u00fa]+(?!\p{L})/gu, (word) =>
    word.replace(/./g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0xe0 + 0x5d0)),
  );
}

const child = (parent: Element | undefined, name: string): Element | undefined =>
  parent && [...parent.children].find((element) => element.tagName === name);
const textOf = (parent: Element | undefined, name: string): string | null =>
  repairHebrew(child(parent, name)?.textContent?.trim() ?? "") || null;
/** "True", "true" and "1" are all in use. */
const isTrue = (value: string | null | undefined) => /^(true|1)$/i.test(value?.trim() ?? "");
const countOf = (value: string | null) => {
  const count = Number(value);
  return Number.isInteger(count) && count > 0 ? count : null;
};

/** Throws when it is not a collection from DVD Profiler. */
export function readExport(xml: string): DvdProfilerExport {
  // Texts that were pasted into DVD Profiler can hold signs that XML does not allow.
  const clean = xml.replace(
    // oxlint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]|&#(?:0*(?:[0-8]|1[124-9]|2\d|3[01])|x0*(?:[0-8bcef]|1[0-9a-f]));/gi,
    "",
  );
  const root = new DOMParser().parseFromString(clean, "text/xml").documentElement;
  if (root.tagName !== "Collection" || root.querySelector("parsererror"))
    throw new Error("This is not a complete XML export of a collection from DVD Profiler.");

  const profiles = new Map<string, Element>();
  let notOwned = 0;
  for (const profile of root.children) {
    const id = textOf(profile, "ID");
    if (profile.tagName !== "DVD" || !id || !textOf(profile, "Title")) continue;
    const list = child(profile, "CollectionType");
    // A list that the person made says itself whether it counts as owned.
    const isOwned =
      isTrue(list?.getAttribute("IsPartOfOwnedCollection")) ||
      (list?.textContent?.trim() ?? "Owned") === "Owned";
    if (isOwned) profiles.set(id, profile);
    else notOwned++;
  }

  const partsOf = (profile: Element) =>
    [...(child(child(profile, "BoxSet"), "Contents")?.children ?? [])].flatMap(
      ({ textContent }) => textContent?.trim() || [],
    );
  const discs = new Map<string, DiscFacts>();
  let boxSets = 0;
  let withoutProfile = 0;
  for (const [id, profile] of profiles) {
    const parts = partsOf(profile);
    const known = parts.filter((part) => part !== id && profiles.has(part)).length;
    if (known > 0) {
      boxSets++;
      withoutProfile += parts.length - known;
      continue;
    }
    const parent = profiles.get(textOf(child(profile, "BoxSet"), "Parent") ?? "");
    discs.set(id, factsOf(profile, parts.length > 0, parent ? textOf(parent, "Title") : null));
  }
  return { discs, boxSets, withoutProfile, notOwned };
}

function factsOf(profile: Element, isSet: boolean, boxSet: string | null): DiscFacts {
  const title = textOf(profile, "Title")!;
  const original = textOf(profile, "OriginalTitle");
  const types = child(profile, "MediaTypes");
  const other = textOf(types, "CustomMediaType");
  const dimensions = child(child(profile, "Format"), "Dimensions");
  const formats: string[] = FORMATS.flatMap(([name, format]) =>
    isTrue(textOf(types, name)) ? [format] : [],
  );
  // DVD Profiler has no kind of disc for this. The others stay, as most of these play in 2D too.
  if (isTrue(textOf(dimensions, "Dim3DBluRay"))) formats.push("3D Blu-ray");
  const genres = [...(child(profile, "Genres")?.children ?? [])].map((genre) =>
    genre.textContent?.trim(),
  );
  const series = seriesIn(title);
  const isSeries = series !== null || genres.includes("Television");
  const year = Number(textOf(profile, "ProductionYear"));
  return {
    title,
    originalTitle: original === title ? null : original,
    edition: textOf(profile, "DistTrait"),
    year: Number.isInteger(year) && year >= 1870 && year <= 2200 ? year : null,
    minutes: countOf(textOf(profile, "RunningTime")),
    count: Math.max(1, child(profile, "Discs")?.childElementCount ?? 1),
    formats: sortFormats(other ? [...formats, other] : formats),
    // Zero means that the person gave it none.
    number: textOf(profile, "CollectionNumber")?.replace(/^0+$/, "") || null,
    boxSet,
    seasons: series?.seasons ?? [],
    isSeries,
    // All seasons in one box are still one series.
    isSet: isSet && !isSeries,
  };
}

const COUNTS =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty".split(
    "|",
  );
const ORDINALS =
  "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth".split(
    "|",
  );
const NTH = `${ORDINALS.join("|")}|\\d{1,2}(?:st|nd|rd|th)`;
const NUMBER = `\\d{1,2}|${COUNTS.join("|")}`;
const BEFORE = String.raw`^(.+?)(?:\s*[:,–-]\s*|\s+)(?:the\s+)?(?:complete\s+)?`;
const SEASONS = new RegExp(
  String.raw`${BEFORE}(?:season|series)s?\s+(${NUMBER})(?:\s*(?:-|–|&|to|and)\s*(${NUMBER}))?(?!\w)`,
  "i",
);
const NTH_SEASON = new RegExp(
  String.raw`${BEFORE}(${NTH})(?:\s+(?:and|&)\s+(?:final|(${NTH})))?\s+(?:season|series)s?(?!\w)`,
  "i",
);
/** "Harbor: Book 2: Storm" */
const BOOK = new RegExp(String.raw`^(.+?):\s*(?:book)\s+(${NUMBER}):`, "i");
const AFTER_WHOLE = new RegExp(String.raw`^\W*(?:season|series)\s+(${NUMBER})(?!\w)`, "i");
const HEBREW_SEASON = /^(.+?)\s*[:,–-]\s*עונה(?!\p{L})/u;
const WHOLE = /^(.+?)(?:\s*[:,–-]\s*|\s+)(?:the\s+)?(?:complete|entire)\s+(?:tv\s+)?series(?!\w)/i;

function numberIn(text: string): number {
  const word = text.toLowerCase();
  const named = Math.max(COUNTS.indexOf(word), ORDINALS.indexOf(word));
  return named >= 0 ? named + 1 : Number.parseInt(word, 10);
}

/** "Harbor" and season 1 for "Harbor: The Complete First Season". Null when no season is named. */
export function seriesIn(title: string): { name: string; seasons: number[] } | null {
  const whole = WHOLE.exec(title);
  if (whole) {
    const season = AFTER_WHOLE.exec(title.slice(whole[0].length));
    return { name: whole[1]!, seasons: season ? [numberIn(season[1]!)] : [] };
  }
  const match = NTH_SEASON.exec(title) ?? SEASONS.exec(title) ?? BOOK.exec(title);
  if (!match) {
    const hebrew = HEBREW_SEASON.exec(title);
    return hebrew && { name: hebrew[1]!, seasons: [] };
  }
  const from = numberIn(match[2]!);
  const to = match[3] ? numberIn(match[3]) : from;
  const length = to >= from && to - from < 40 ? to - from + 1 : 1;
  return { name: match[1]!, seasons: Array.from({ length }, (_, i) => from + i) };
}

const EDITION =
  /(?:\s*[:,]\s*|\s+[–-]\s+)(?:\S+\s+){0,4}(?:edition|cut|version|steelbook|remastered)$/i;

/** What to look for: the whole title first, and then without what only the package says. */
export function namesOnDisc({ title, originalTitle }: DiscFacts): string[] {
  const names = [title, seriesIn(title)?.name, originalTitle];
  const plain = title.replace(/\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/, "").trim();
  names.push(plain, plain.replace(EDITION, ""), title.replace(/:?\s+3-?D$/i, ""));
  return [...new Set(names.filter((name): name is string => Boolean(name)))];
}

const VOLUME = new RegExp(
  String.raw`(?:\s*[:,–-]\s*|\s+)(?:dis[ck]|vol(?:ume|\.)?)\s*(?:${NUMBER})(?!\w).*$`,
  "i",
);
const PACKAGE =
  /(?:\s*[:,–-]\s*|\s+)(?:(?:the|an?)\s+)?(?:(?:complete|entire|original|limited|animated|event|tv)\s+)*(?:mini[ -]?series|series|collection)\W*$/i;

/**
 * What the series on a disc may be called. Those that are not `sure` leave out so much that the year
 * must fit too: "Harbor" and "Storm" for "Harbor: Storm".
 */
export function seriesNamesOnDisc(disc: DiscFacts): { name: string; isSure: boolean }[] {
  const named = seriesIn(disc.title)?.name;
  const plain = (named ?? disc.title).replace(VOLUME, "");
  const sure = [named, ...namesOnDisc(disc), plain];
  const short = plain.replace(PACKAGE, "");
  const [, head, tail] = /^(.+):\s+(.+)$/.exec(short) ?? [];
  const names = new Map<string, boolean>();
  for (const name of sure) if (name) names.set(name, true);
  for (const name of [short, head, tail]) if (name && !names.has(name)) names.set(name, false);
  return [...names].map(([name, isSure]) => ({ name, isSure }));
}

/** A disc with only extras, which is neither a movie nor a series. */
export const isBonus = ({ title }: DiscFacts): boolean =>
  /\bbonus (?:dis[ck]|features?|materials?)\b|\bspecial features\b|:\s*extras$/i.test(title);

/** The package says that there is more than one movie in it. */
export const saysSeveral = ({ title, edition }: DiscFacts): boolean =>
  /\s\/|\/\s|\b(?:double|triple) feature\b|\btrilogy\b|\d[ -](?:film|movie)s?\b/i.test(
    `${title} ${edition ?? ""}`,
  );
