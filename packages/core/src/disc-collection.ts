/**
 * The DVDs and Blu-rays that a person owns, as DVD Profiler lists them, and the movies and series
 * they belong to. A disc that is a video in the library is something else; see discs.ts.
 */
import type { Facet } from "./browse.ts";
import { withoutArticle, type Catalog, type Item, type Physical } from "./catalog.ts";
import type { TitleEntry } from "./compact-index.ts";
import { normalizeName } from "./identify/names.ts";
import { hashOf, number, numbers, pack, text, texts, unpack } from "./packed.ts";

/** Changing this means repacking everything, so it needs a new format version. */
export const DISC_SHARDS = 8;
export const discShardOf = (id: string): string => String(hashOf(id) % DISC_SHARDS);

/** The best first. DVD Profiler also lets a person name others, such as "VHS". */
export const DISC_FORMATS = ["4K Blu-ray", "3D Blu-ray", "Blu-ray", "HD DVD", "DVD"];

/** Why a person should look at a disc. The records hold the position, so only append. */
export const DISC_DOUBTS = ["not-found", "several", "year", "length", "set"] as const;
export type DiscDoubt = (typeof DISC_DOUBTS)[number];

/** What DVD Profiler says about a disc, or about several in one box. */
export interface DiscFacts {
  title: string;
  originalTitle: string | null;
  /** "Director's Cut" */
  edition: string | null;
  year: number | null;
  minutes: number | null;
  /** How many there are in the box. */
  count: number;
  formats: string[];
  /** The person's own number for it. */
  number: string | null;
  /** The name of the box set that it is a part of. */
  boxSet: string | null;
  /** Of a series. Empty when no season is named. */
  seasons: number[];
  isSeries: boolean;
  /** A box set of which DVD Profiler does not describe the parts. */
  isSet: boolean;
}

/** What is on it, as far as the app could tell. */
export interface DiscMatch {
  /**
   * "m603" or "t1399" as in tmdbKeyOf, or "title:" and an ID for a title that TMDB does not have.
   * Null when nothing was found. With a doubt, it is only a suggestion.
   */
  title: string | null;
  /** In TMDB, for a disc of something that is not in the library. */
  posterPath: string | null;
  doubt: DiscDoubt | null;
  /** The day that TMDB was asked, counted from 1970. Null when it was not. */
  lookedOn: number | null;
}

export type Disc = DiscFacts & { match: DiscMatch };

export const packDisc = ({ match, ...disc }: Disc): string =>
  pack([
    disc.title,
    disc.year,
    disc.formats,
    disc.edition,
    disc.minutes,
    disc.count === 1 ? null : disc.count,
    disc.number,
    disc.originalTitle,
    disc.boxSet,
    disc.isSeries ? disc.seasons : null,
    disc.isSet ? 1 : null,
    match.title,
    match.posterPath,
    match.doubt && DISC_DOUBTS.indexOf(match.doubt),
    match.lookedOn,
  ]);

const withLookedOn = ({ match, ...disc }: Disc, lookedOn: number | null): Disc => ({
  ...disc,
  match: { ...match, lookedOn },
});

export function unpackDisc(packed: string): Disc {
  const at = unpack(packed);
  return {
    title: text(at(0)) ?? "",
    year: number(at(1)),
    formats: texts(at(2)) ?? [],
    edition: text(at(3)),
    minutes: number(at(4)),
    count: number(at(5)) ?? 1,
    number: text(at(6)),
    originalTitle: text(at(7)),
    boxSet: text(at(8)),
    seasons: numbers(at(9)) ?? [],
    isSeries: at(9) !== null,
    isSet: at(10) === 1,
    match: {
      title: text(at(11)),
      posterPath: text(at(12)),
      doubt: DISC_DOUBTS[number(at(13)) ?? -1] ?? null,
      lookedOn: number(at(14)),
    },
  };
}

/** One of the movies or series that a person said are on a disc. */
export interface DiscTitle {
  /** See DiscMatch. */
  title: string;
  name: string;
  year: number | null;
  posterPath: string | null;
}

/** An empty list says that it is none, such as a disc with extras. */
export const packAnswer = (titles: readonly DiscTitle[]): string =>
  JSON.stringify(
    titles.map(({ title, name, year, posterPath }) => [title, name, year, posterPath]),
  );

export function unpackAnswer(packed: string): DiscTitle[] {
  const entries = JSON.parse(packed) as unknown[];
  return entries.flatMap((entry): DiscTitle[] => {
    if (!Array.isArray(entry)) return [];
    const [title, name, year, posterPath] = entry as unknown[];
    if (typeof title !== "string" || typeof name !== "string") return [];
    return [
      {
        title,
        name,
        year: typeof year === "number" ? year : null,
        posterPath: typeof posterPath === "string" ? posterPath : null,
      },
    ];
  });
}

export interface DiscCollection {
  discs: ReadonlyMap<string, Disc>;
  /** What was bought on YouTube, in the same form; see purchases.ts. */
  purchases: ReadonlyMap<string, Disc>;
  /** What a person said about either, by the same ID. */
  answers: ReadonlyMap<string, DiscTitle[]>;
}

/** A movie, a series or something unknown, with every disc of it. */
export interface DiscGroup {
  /** That of its item in the library, or one that no item has. */
  key: string;
  name: string;
  year: number | null;
  posterPath: string | null;
  stillFrom: string | null;
  stillChangedAt: number;
  /** Its page in the library, also when only a trailer or a mark is there. */
  item: Item | null;
  /** The video itself is in the library too. */
  isVideo: boolean;
  /** The address in TMDB of something that has no page here. */
  tmdb: string | null;
  discs: (Disc & { id: string })[];
  /** Of all its discs, the best first. */
  formats: string[];
  /** Null when it is clear, or when a person said what it is. */
  doubt: DiscDoubt | null;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const formatRank = (format: string) => {
  const rank = DISC_FORMATS.indexOf(format);
  return rank === -1 ? DISC_FORMATS.length : rank;
};
export const sortFormats = (formats: Iterable<string>): string[] =>
  [...new Set(formats)].toSorted((a, b) => formatRank(a) - formatRank(b) || collator.compare(a, b));

/** Finds the title in the library that a disc is linked to. */
export function titleFinder(
  titles: ReadonlyMap<string, Pick<TitleEntry, "tmdb">>,
): (link: string) => string | null {
  const byTmdb = new Map<string, string>();
  for (const [id, { tmdb }] of titles) if (tmdb) byTmdb.set(tmdb, id);
  return (link) => {
    const own = link.startsWith("title:") ? link.slice("title:".length) : null;
    return own === null ? (byTmdb.get(link) ?? null) : titles.has(own) ? own : null;
  };
}

/** What is on a disc for certain: what a person said, or else what the app found without a doubt. */
export const settledTitles = (
  { match, ...disc }: Disc,
  answer: DiscTitle[] | undefined,
): DiscTitle[] =>
  answer ??
  (match.title && !match.doubt
    ? [{ title: match.title, name: disc.title, year: disc.year, posterPath: match.posterPath }]
    : []);

/** Everything that is on the discs or was bought, by the link of the title, with the first that has it. */
export function linkedTitles({
  discs,
  purchases,
  answers,
}: DiscCollection): Map<string, DiscTitle> {
  const found = new Map<string, DiscTitle>();
  for (const [id, disc] of [...discs, ...purchases])
    for (const title of settledTitles(disc, answers.get(id)))
      if (!found.has(title.title)) found.set(title.title, title);
  return found;
}

/** What is on a disc or was bought, and is in TMDB, but has no page in the library yet. */
export function titlesWithoutPage(
  collection: DiscCollection,
  titles: ReadonlyMap<string, Pick<TitleEntry, "tmdb">>,
): DiscTitle[] {
  const find = titleFinder(titles);
  return [...linkedTitles(collection).values()].filter(
    ({ title }) => /^[mt]\d+$/.test(title) && find(title) === null,
  );
}

/** What the catalog shows about the discs of each title, by its ID. */
export function physicalCopies(
  { discs, answers }: Pick<DiscCollection, "discs" | "answers">,
  titles: ReadonlyMap<string, Pick<TitleEntry, "tmdb">>,
): Map<string, Physical> {
  const find = titleFinder(titles);
  const found = new Map<string, Physical>();
  for (const [id, disc] of discs) {
    const settled = settledTitles(disc, answers.get(id));
    for (const { title } of settled) {
      const titleId = find(title);
      if (titleId === null) continue;
      const known = found.get(titleId);
      // The length of a disc with several movies is that of none of them.
      const minutes = settled.length === 1 ? disc.minutes : null;
      found.set(titleId, {
        formats: sortFormats([...(known?.formats ?? []), ...disc.formats]),
        seasons: [...new Set([...(known?.seasons ?? []), ...disc.seasons])].toSorted(
          (a, b) => a - b,
        ),
        minutes: Math.max(known?.minutes ?? 0, minutes ?? 0) || null,
      });
    }
  }
  return found;
}

/**
 * Puts the discs of each movie or series together, in alphabetical order. What is a video too is
 * worked out here and not stored, so a disc moves by itself when its movie is added to the library.
 */
export function groupDiscs(
  { discs, answers }: Pick<DiscCollection, "discs" | "answers">,
  /** All titles, also what the profile may not see. */
  titles: ReadonlyMap<string, Pick<TitleEntry, "tmdb">>,
  /** What the profile sees. */
  { byKey }: Pick<Catalog, "byKey">,
  /** Then only what has a page is shown, because nobody knows the age rating of the others. */
  isLimited: boolean,
): DiscGroup[] {
  const find = titleFinder(titles);
  const groups = new Map<string, DiscGroup>();
  for (const [id, disc] of discs) {
    const answer = answers.get(id);
    const { match } = disc;
    const settled = settledTitles(disc, answer);
    const own = { ...disc, id };
    if (settled.length === 0) {
      if (isLimited) continue;
      const doubt = answer ? null : match.doubt;
      // Two editions of something that nobody knows still belong together.
      const name = `disc_${normalizeName(disc.title) || disc.title} ${disc.year}`;
      const key = doubt ? `disc_${id}` : name;
      add(
        key,
        own,
        { ...disc, name: disc.title, posterPath: null, tmdb: null, doubt },
        null,
        false,
      );
      continue;
    }
    for (const { title, ...shown } of settled) {
      const titleId = find(title);
      const item = titleId === null ? null : (byKey.get(`title_${titleId}`) ?? null);
      if (!item && isLimited) continue;
      add(
        item?.key ?? `disc_${title}`,
        own,
        { ...shown, tmdb: title.startsWith("title:") ? null : title, doubt: null },
        item,
        // A title without an item is ignored, so its video is there.
        item ? item.hasVideo : titleId !== null,
      );
    }
  }

  function add(
    key: string,
    disc: Disc & { id: string },
    shown: Pick<DiscGroup, "name" | "year" | "posterPath" | "tmdb" | "doubt">,
    item: Item | null,
    isVideo: boolean,
  ) {
    const group = groups.get(key);
    if (group) {
      group.discs.push(disc);
      group.formats = sortFormats([...group.formats, ...disc.formats]);
      group.posterPath ??= shown.posterPath;
      return;
    }
    groups.set(key, {
      key,
      name: item?.name ?? shown.name,
      year: item ? item.year : shown.year,
      posterPath: item?.posterPath ?? shown.posterPath,
      stillFrom: item?.stillFrom ?? null,
      stillChangedAt: item?.stillChangedAt ?? 0,
      item,
      isVideo,
      tmdb: shown.tmdb,
      discs: [disc],
      formats: sortFormats(disc.formats),
      doubt: shown.doubt,
    });
  }

  for (const group of groups.values())
    group.discs.sort(
      (a, b) =>
        (a.seasons[0] ?? 0) - (b.seasons[0] ?? 0) ||
        formatRank(sortFormats(a.formats)[0] ?? "") - formatRank(sortFormats(b.formats)[0] ?? "") ||
        collator.compare(a.title, b.title),
    );
  return [...groups.values()]
    .map((group) => ({ group, name: withoutArticle(group.name) }))
    .toSorted(
      (a, b) => collator.compare(a.name, b.name) || (a.group.year ?? 0) - (b.group.year ?? 0),
    )
    .map(({ group }) => group);
}

export type DiscShow = "disc-only" | "video" | "check" | "all";

export const isShown: Record<DiscShow, (group: DiscGroup) => boolean> = {
  "disc-only": ({ isVideo, doubt }) => !isVideo && !doubt,
  video: ({ isVideo }) => isVideo,
  check: ({ doubt }) => doubt !== null,
  all: () => true,
};

/** The filter for titles with a DVD or Blu-ray. Null when there are none. */
export function discFacet(groups: readonly DiscGroup[]): Facet | null {
  const formatsOf = new Map(
    groups.flatMap(({ item, formats }) => (item ? [[item.key, formats]] : [])),
  );
  if (formatsOf.size === 0) return null;
  const [any, none] = ["Any physical copy", "No physical copy"];
  return {
    id: "physical",
    label: "Physical copy",
    values: ({ key }) => {
      const own = formatsOf.get(key);
      return own ? [any, ...own] : [none];
    },
    order: [any, ...sortFormats([...formatsOf.values()].flat()), none],
  };
}

/**
 * What saving would change, by ID. Null removes a disc. Every update looks at discs in doubt again,
 * and the day of that alone is no change.
 */
export function discChanges(
  saved: ReadonlyMap<string, Disc>,
  next: ReadonlyMap<string, Disc>,
): Map<string, string | null> {
  const changes = new Map<string, string | null>();
  for (const [id, disc] of next) {
    const packed = packDisc(disc);
    const old = saved.get(id);
    const isSame =
      old && packDisc(disc.match.doubt ? withLookedOn(old, disc.match.lookedOn) : old) === packed;
    if (!isSame) changes.set(id, packed);
  }
  for (const id of saved.keys()) if (!next.has(id)) changes.set(id, null);
  return changes;
}
