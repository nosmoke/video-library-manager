/**
 * Wikipedia and Wikidata, the sources for songs. Wikipedia has the texts, which
 * are CC BY-SA 4.0 and need a link to the article. Wikidata says who performed
 * a song and when it came out, and may be used freely.
 */
import { z } from "zod";
import { coverSchema, type Cover, type Song, type Title } from "../format.ts";
import { normalizeName } from "./names.ts";
import { LookupError, list, remembering } from "./tmdb.ts";

export interface SongDetails {
  song: Song;
  /** From here on, what goes into the title's own fields. */
  overview: string | null;
  genres: string[];
  writers: string[];
  /** Where a cover may be, the best first. Whether there is a picture is not known here. */
  covers: Cover[];
}

export const noSong = (now: number): SongDetails => ({
  song: {
    released: null,
    page: null,
    album: null,
    artist: null,
    cover: null,
    isCover: false,
    lookedAt: now,
  },
  overview: null,
  genres: [],
  writers: [],
  covers: [],
});

/** What is known about a song before it is looked up. */
export type SongName = Pick<Title, "name" | "originalName" | "performer" | "language">;

/** Other Wikipedias than the English one, for songs that it lacks. An address of one that does not exist would look like being offline. */
const LANGUAGES = new Set(
  "ar bg ca cs da de el es et fa fi fr he hi hr hu id is it ja ko lt lv nl no pl pt ro ru sk sl sr sv tr uk vi zh".split(
    " ",
  ),
);

/** The numbers that Wikidata has for properties of an item. */
const P = {
  kind: "P31",
  performer: "P175",
  released: "P577",
  partOf: "P361",
  genre: "P136",
  composer: "P86",
  lyricist: "P676",
  /** Only musicians have a number in MusicBrainz' list of artists. */
  musicBrainzArtist: "P434",
  /** An album or a single, with all of its editions. */
  musicBrainzReleaseGroup: "P436",
} as const;

/** Things that often have the name of a song, and performers too. */
const NOT_A_SONG = new Set([
  "Q482994", // album
  "Q208569", // studio album
  "Q209939", // live album
  "Q222910", // compilation
  "Q169930", // EP
  "Q4176708", // soundtrack
  "Q11424", // film
  "Q193977", // music video
  "Q1573906", // concert tour
]);

const statementSchema = z.object({
  rank: z.string(),
  mainsnak: z.object({ datavalue: z.object({ value: z.unknown() }).nullish() }),
});
type Statement = z.infer<typeof statementSchema>;
const namesSchema = z.record(z.string(), z.object({ value: z.string() })).catch({});
const entitySchema = z.object({
  labels: namesSchema,
  aliases: z.record(z.string(), z.array(z.object({ value: z.string() }))).catch({}),
  sitelinks: z.record(z.string(), z.object({ title: z.string() })).catch({}),
  claims: z.record(z.string(), list(statementSchema)).catch({}),
});
type Entity = z.infer<typeof entitySchema>;
const pageSchema = z.object({
  title: z.string(),
  index: z.number().catch(0),
  extract: z.string().catch(""),
  canonicalurl: z.string().nullable().catch(null),
  pageprops: z
    .object({ wikibase_item: z.string().optional(), disambiguation: z.string().optional() })
    .catch({}),
  revisions: list(z.object({ slots: z.object({ main: z.object({ content: z.string() }) }) })),
});
type Page = z.infer<typeof pageSchema>;

/** Names in the forms that they are compared in: also without what is in brackets. */
function formsOf(names: (string | null | undefined)[]): Set<string> {
  const forms = names.flatMap((name) =>
    name ? [name, name.replace(/\s*[([][^)\]]*[)\]]\s*$/, ""), name.replace(/[([][^)\]]*[)\]]/g, "")] : [],
  ); // prettier-ignore
  return new Set(forms.map(normalizeName).filter(Boolean));
}
const agree = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));

const GUESTS = /[\s([]+(?:feat|ft|featuring|with|vs)\b\.?.*$/iu;
/** "The Lanterns feat. Ada Reed" is a video of The Lanterns. */
export const withoutGuests = (performer: string): string =>
  performer.replace(GUESTS, "").trim() || performer;

/** The performer without guests, and then each one of several. */
function performersOf(performer: string): string[] {
  const main = withoutGuests(performer);
  return [...new Set([main, performer, ...main.split(/\s*(?:[,;&+]|\band\b|\bx\b)\s*/i)])].filter(
    Boolean,
  );
}

const nameIn = ({ labels }: Entity) =>
  (labels.en ?? labels.mul ?? Object.values(labels)[0])?.value ?? null;
const namesIn = ({ labels, aliases }: Entity) =>
  formsOf([...Object.values(labels), ...Object.values(aliases).flat()].map(({ value }) => value));

/** Wikidata marks the statement to prefer, where there are several. */
function values(statements: Statement[] = []): unknown[] {
  const preferred = statements.filter(({ rank }) => rank === "preferred");
  const usable = preferred.length > 0 ? preferred : statements.filter((s) => s.rank === "normal");
  return usable.flatMap(({ mainsnak }) => mainsnak.datavalue?.value ?? []);
}
const items = (statements?: Statement[]): string[] => [
  ...new Set(
    values(statements).flatMap((value) => z.object({ id: z.string() }).safeParse(value).data?.id ?? []),
  ),
]; // prettier-ignore

/** The covers that an album or a single may have. */
const coversIn = (of: Cover["of"], claims?: Entity["claims"]): Cover[] =>
  values(claims?.[P.musicBrainzReleaseGroup]).flatMap(
    (releaseGroup) => coverSchema.safeParse({ of, releaseGroup }).data ?? [],
  );

const YEAR = 9;
/** The earliest date, as exact as it is known: "1985", "1985-04" or "1985-04-05". */
function dateIn(statements?: Statement[]): string | null {
  const dates = values(statements).flatMap((value) => {
    const date = z.object({ time: z.string(), precision: z.number() }).safeParse(value).data;
    const [, day] = /^\+(\d{4}-\d{2}-\d{2})T/.exec(date?.time ?? "") ?? [];
    if (!day || date!.precision < YEAR) return [];
    return [day.slice(0, { 9: 4, 10: 7 }[date!.precision] ?? 10)];
  });
  return dates.toSorted()[0] ?? null;
}

/** "{{Start date|1985|04|05|df=y}}" in the box at the top of an article. */
function datesInBox(text: string): string[] {
  return [...text.matchAll(/\{\{\s*start date[^|{}]*\|([^{}]*)\}\}/gi)].flatMap(([, given]) => {
    const [year, ...rest] = given!.split("|").map((part) => part.trim());
    if (!/^\d{4}$/.test(year!)) return [];
    const numbers = rest.filter((part) => /^\d{1,2}$/.test(part)).slice(0, 2);
    return [[year, ...numbers.map((number) => number.padStart(2, "0"))].join("-")];
  });
}

/** A date in the box of the same year may be more exact than the one in Wikidata. */
function betterDate(date: string | null, text: string): string | null {
  const boxed = datesInBox(text);
  if (date === null) return boxed[0] ?? null;
  return boxed.find((other) => other.startsWith(date) && other.length > date.length) ?? date;
}

/** The album in the box at the top of an article, and the article about it. */
function albumInBox(text: string): { name: string; article: string | null } | null {
  for (const [, field] of text.matchAll(/^\s*\|\s*(?:album|אלבום)\s*=[ \t]*(\S.*)$/gim)) {
    const [, article, shown] = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(field!) ?? [];
    const name = (shown ?? article ?? /''+(.+?)''+/.exec(field!)?.[1])
      ?.replace(/'{2,}/g, "")
      .replace(/\s*\([^)]*\)$/, "")
      .trim();
    if (name && !/[{}[\]<>]/.test(name)) return { name, article: article?.split("#")[0] ?? null };
  }
  return null;
}

const SHORT = 700;
/** Whole paragraphs up to a readable length, or else whole sentences. */
export function shorten(text: string): string | null {
  const paragraphs = text.split(/\n+/).map((part) => part.replace(/\s+/g, " ").trim());
  let result = "";
  for (const part of paragraphs.filter(Boolean)) {
    if (result && result.length + part.length > SHORT) break;
    result += (result && "\n") + part;
  }
  if (result.length <= 1.5 * SHORT) return result || null;
  const cut = result.slice(0, SHORT);
  const end = Math.max(...[". ", "! ", "? "].map((mark) => cut.lastIndexOf(mark)));
  return end > SHORT / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** Links are shown to people, so only those to Wikipedia itself are kept. */
const addressOf = ({ canonicalurl }: Page): string | null =>
  canonicalurl && /^https:\/\/[a-z-]+\.wikipedia\.org\/wiki\//.test(canonicalurl)
    ? canonicalurl
    : null;
const aboutFrom = (name: string, page?: Page) => ({
  name,
  text: page ? shorten(page.extract) : null,
  page: page ? addressOf(page) : null,
});

/** The answer about the items of several articles. */
const linkSchema = z.object({ from: z.string(), to: z.string() });
const linksSchema = z.object({
  query: z.object({
    normalized: list(linkSchema),
    redirects: list(linkSchema),
    pages: list(
      z.object({
        title: z.string(),
        pageprops: z.object({ wikibase_item: z.string().optional() }).optional(),
      }),
    ),
  }),
});

/** Wikipedia and Wikidata answer about 50 pages at a time. */
const inParts = <T>(all: T[]): T[][] =>
  Array.from({ length: Math.ceil(all.length / 50) }, (_, n) => all.slice(n * 50, (n + 1) * 50));

const capitalized = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** Words for a search, without the signs that would change its meaning. */
const words = (text: string) => text.replace(/["\\*?~:|!<>[\]{}()]+/g, " ").replace(/(^|\s)-+/g, "$1").trim(); // prettier-ignore

/** Wikimedia allows 200 requests a minute from one browser. The person may be reading there too. */
const MOST = 150;
const PERIOD = 60_000;
const latest: number[] = [];

export type Wikipedia = ReturnType<typeof createWikipedia>;

/** Remembers what it was asked, so use a new one for each piece of work. */
export function createWikipedia({
  fetch: get = (url: string, init: RequestInit) => fetch(url, init),
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
} = {}) {
  async function request(host: string, query: Record<string, string>): Promise<unknown> {
    const address = `https://${host}/w/api.php?${new URLSearchParams({
      origin: "*",
      format: "json",
      formatversion: "2",
      ...query,
    }).toString()}`;
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      const start = Math.max(now, (latest.at(-MOST) ?? 0) + PERIOD);
      latest.push(start);
      latest.splice(0, latest.length - MOST);
      if (start > now) await wait(start - now);
      let response: Response;
      try {
        response = await get(address, { signal: AbortSignal.timeout(20_000) });
      } catch {
        throw new LookupError("offline", "Wikipedia could not be reached.");
      }
      if (response.ok) return response.json();
      // Being refused says nothing about the song, so it must be asked for again another time.
      if (response.status !== 429 && response.status < 500)
        throw new LookupError("offline", `Wikipedia answered with error ${response.status}.`);
      if (attempt === 3) throw new LookupError("offline", "Wikipedia is too busy to answer.");
      const asked = Number(response.headers.get("Retry-After"));
      await wait(Math.min(asked > 0 ? asked * 1000 : 2 ** attempt * 5000, PERIOD));
    }
  }

  const once = remembering();

  async function pages(language: string, query: Record<string, string>): Promise<Page[]> {
    const found = await request(`${language}.wikipedia.org`, {
      action: "query",
      prop: "extracts|pageprops|info|revisions",
      inprop: "url",
      exintro: "1",
      explaintext: "1",
      exlimit: "max",
      ppprop: "wikibase_item|disambiguation",
      // The box with the album and the date is before the first heading.
      rvprop: "content",
      rvslots: "main",
      rvsection: "0",
      ...query,
    });
    const all = z.object({ query: z.object({ pages: list(z.unknown()) }) }).safeParse(found).data;
    return (all?.query.pages ?? [])
      .flatMap((raw) => pageSchema.safeParse(raw).data ?? [])
      .toSorted((a, b) => a.index - b.index);
  }

  const pageOf = (language: string, title: string): Promise<Page | undefined> =>
    once(`page ${language} ${title}`, async () => {
      const [page] = await pages(language, { titles: title, redirects: "1" });
      return page?.extract && page.pageprops.disambiguation === undefined ? page : undefined;
    });

  async function entities(ids: string[], props: string, language: string) {
    if (ids.length === 0) return new Map<string, Entity>();
    const found = await request("www.wikidata.org", {
      action: "wbgetentities",
      ids: ids.slice(0, 50).join("|"),
      props,
      languages: [...new Set(["en", "mul", language])].join("|"),
      sitefilter: [...new Set(["enwiki", `${language}wiki`])].join("|"),
    });
    const all = z.object({ entities: z.record(z.string(), z.unknown()) }).safeParse(found).data;
    return new Map(
      Object.entries(all?.entities ?? {}).flatMap(([id, raw]): [string, Entity][] => {
        const entity = entitySchema.safeParse(raw).data;
        return entity ? [[id, entity]] : [];
      }),
    );
  }

  /** The article about something in Wikidata, in English if there is one. */
  async function articleOf({ sitelinks }: Entity, language: string): Promise<Page | undefined> {
    for (const each of new Set(["en", language])) {
      const title = sitelinks[`${each}wiki`]?.title;
      const page = title && (await pageOf(each, title));
      if (page) return page;
    }
    return undefined;
  }

  /** When an album came out, and where its cover may be. */
  const aboutAlbum = (item: string | undefined) =>
    once(`album ${item}`, async () => {
      const claims = item && (await entities([item], "claims", "en")).get(item)?.claims;
      return claims
        ? { released: dateIn(claims[P.released]), covers: coversIn("album", claims) }
        : { released: null, covers: [] };
    });

  /** The number in Wikidata of each of these articles, by their addresses. */
  async function itemsOf(addresses: Iterable<string>): Promise<Map<string, string>> {
    const byLanguage = new Map<string, Map<string, string>>();
    for (const address of addresses) {
      const { hostname, pathname } = new URL(address);
      const language = hostname.split(".")[0]!;
      const title = decodeURIComponent(pathname.replace(/^\/wiki\//, "")).replaceAll("_", " ");
      byLanguage.set(language, (byLanguage.get(language) ?? new Map()).set(title, address));
    }
    const found = new Map<string, string>();
    for (const [language, titles] of byLanguage)
      for (const part of inParts([...titles])) {
        const raw = await request(`${language}.wikipedia.org`, {
          action: "query",
          prop: "pageprops",
          ppprop: "wikibase_item",
          redirects: "1",
          titles: part.map(([title]) => title).join("|"),
        });
        const { normalized, redirects, pages: all } = linksSchema.parse(raw).query;
        const next = new Map([...normalized, ...redirects].map(({ from, to }) => [from, to]));
        const itemOf = new Map(all.map((page) => [page.title, page.pageprops?.wikibase_item]));
        for (const [title, address] of part) {
          const normal = next.get(title) ?? title;
          const item = itemOf.get(next.get(normal) ?? normal);
          if (item) found.set(address, item);
        }
      }
    return found;
  }

  /** Where the covers of songs that were looked up before may be, with few questions for many. */
  async function coversOf(songs: ReadonlyMap<string, Song>): Promise<Map<string, Cover[]>> {
    // The article about a song that somebody else released says nothing about this version.
    const own = [...songs].filter(([, { isCover }]) => !isCover);
    const itemOf = await itemsOf(
      new Set(own.flatMap(([, { album, page }]) => [album?.page, page].flatMap((a) => a ?? []))),
    );
    const about = new Map<string, Entity>();
    for (const part of inParts([...new Set(itemOf.values())]))
      for (const [id, entity] of await entities(part, "claims", "en")) about.set(id, entity);
    const claimsOf = (address: string | null | undefined) =>
      address ? about.get(itemOf.get(address) ?? "")?.claims : undefined;
    return new Map(
      own.map(([id, { album, page }]) => [
        id,
        [...coversIn("album", claimsOf(album?.page)), ...coversIn("single", claimsOf(page))],
      ]),
    );
  }

  /** The article about a song, and what Wikidata says about it if this performer is one of its own. */
  async function findSong(names: SongName, performers: string[], language: string) {
    const title = words(names.name);
    if (!title) return null;
    // A title like "One" is in too many articles, so first only in their names.
    for (const query of [`intitle:"${title}"`, `"${title}"`]) {
      const found = await pages(language, {
        generator: "search",
        gsrsearch: `${query} ${words(performers[0]!)}`,
        gsrlimit: "8",
      });
      const chosen = await chooseSong(found, names, performers, language);
      if (chosen) return chosen;
    }
    return null;
  }

  async function chooseSong(
    found: Page[],
    names: SongName,
    performers: string[],
    language: string,
  ) {
    const wanted = formsOf([names.name, names.originalName]);
    const artists = formsOf(performers);
    const possible = found.filter(
      ({ title: name, pageprops }) =>
        pageprops.wikibase_item && pageprops.disambiguation === undefined &&
        // Wikidata has far too much about a famous performer.
        (agree(formsOf([name]), wanted) || !agree(formsOf([name]), artists)),
    ); // prettier-ignore
    const named = possible.filter((page) => agree(formsOf([page.title]), wanted));
    // Songs in another script are found by the other names that Wikidata has for them.
    const candidates = named.length > 0 ? named.slice(0, 5) : possible.slice(0, 3);
    const about = await entities(
      candidates.map(({ pageprops }) => pageprops.wikibase_item!),
      "labels|aliases|claims",
      language,
    );
    const songs = candidates.flatMap((page) => {
      const entity = about.get(page.pageprops.wikibase_item!);
      const claims = entity?.claims ?? {};
      const isSong =
        entity &&
        claims[P.performer] &&
        !items(claims[P.kind]).some((kind) => NOT_A_SONG.has(kind)) &&
        (named.includes(page) || agree(namesIn(entity), wanted));
      return isSong ? [{ page, claims }] : [];
    });
    const linked = await entities(
      [
        ...new Set(
          songs.flatMap(({ claims }) =>
            [P.performer, P.partOf, P.genre, P.lyricist, P.composer].flatMap((each) =>
              items(claims[each]),
            ),
          ),
        ),
      ],
      "labels|aliases|sitelinks",
      language,
    );
    for (const { page, claims } of songs) {
      const performer = items(claims[P.performer])
        .flatMap((id) => linked.get(id) ?? [])
        .find((entity) => agree(namesIn(entity), artists));
      if (performer) return { page, claims, performer, linked };
    }
    // Somebody else's song that this performer is known for too. Its dates and album are not theirs.
    const cover = songs.find(({ page }) => {
      const text = ` ${normalizeName(page.extract)} `;
      return [...artists].some((name) => name.length > 2 && text.includes(` ${name} `));
    });
    return cover ? { page: cover.page, claims: null, performer: null, linked } : null;
  }

  /** A musician by name alone. */
  const findPerformer = (performers: string[], language: string): Promise<Entity | null> =>
    once(`performer ${language} ${performers.join("|")}`, async () => {
      const wanted = formsOf(performers.slice(0, 2));
      const name = words(performers[0]!);
      if (!name) return null;
      const found = await request("www.wikidata.org", {
        action: "query",
        list: "search",
        srsearch: `${name} haswbstatement:${P.musicBrainzArtist}`,
        srlimit: "5",
      });
      const hits = z
        .object({ query: z.object({ search: list(z.object({ title: z.string() })) }) })
        .safeParse(found).data?.query.search;
      const ids = (hits ?? []).map(({ title }) => title);
      const all = await entities(ids, "labels|aliases|sitelinks", language);
      const same = ids.flatMap((id) => all.get(id) ?? []).filter((e) => agree(namesIn(e), wanted));
      // The best known one that has an article.
      return same.find(({ sitelinks }) => Object.keys(sitelinks).length > 0) ?? null;
    });

  async function albumOf({
    page,
    claims,
    linked,
    language,
  }: {
    page: Page;
    claims: Entity["claims"];
    linked: ReadonlyMap<string, Entity>;
    language: string;
  }): Promise<{ album: Song["album"]; covers: Cover[] }> {
    const boxed = albumInBox(page.revisions[0]?.slots.main.content ?? "");
    const itemId = items(claims[P.partOf]).find((id) => linked.has(id));
    const item = itemId === undefined ? undefined : linked.get(itemId);
    const name = boxed?.name ?? (item && nameIn(item));
    if (!name) return { album: null, covers: [] };
    const article = boxed?.article
      ? await pageOf(language, boxed.article)
      : item && (await articleOf(item, language));
    // Without an article, the item is still the album, unless the box names another one.
    const id = article?.pageprops.wikibase_item ?? (boxed ? undefined : itemId);
    const { released, covers } = await aboutAlbum(id);
    return { album: { ...aboutFrom(name, article), released }, covers };
  }

  /** Finds what there is about a song. What is not known is null or empty. */
  async function song(names: SongName, now = Date.now()): Promise<SongDetails> {
    const nothing = noSong(now);
    if (!names.performer) return nothing;
    const performers = performersOf(names.performer);
    const isHebrew = /\p{Script=Hebrew}/u.test(names.name + names.performer);
    const code = isHebrew ? "he" : (names.language?.split("-")[0]?.toLowerCase() ?? "en");
    const own = code === "nb" || code === "nn" ? "no" : LANGUAGES.has(code) ? code : "en";

    for (const language of new Set(["en", own])) {
      const found = await findSong(names, performers, language);
      if (!found) continue;
      const { page, claims, linked } = found;
      const performer = found.performer ?? (await findPerformer(performers, own));
      const named = (property: string) =>
        items(claims?.[property]).flatMap((id) => {
          const entity = linked.get(id);
          return (entity && nameIn(entity)) ?? [];
        });
      const { album, covers } = claims
        ? await albumOf({ page, claims, linked, language })
        : { album: null, covers: [] };
      const box = page.revisions[0]?.slots.main.content ?? "";
      return {
        song: {
          released: claims && betterDate(dateIn(claims[P.released]), box),
          page: addressOf(page),
          album,
          artist:
            performer &&
            aboutFrom(nameIn(performer) ?? names.performer, await articleOf(performer, own)),
          cover: null,
          isCover: claims === null,
          lookedAt: now,
        },
        overview: shorten(page.extract),
        genres: named(P.genre).map(capitalized).slice(0, 5),
        writers: [...new Set([...named(P.lyricist), ...named(P.composer)])].slice(0, 10),
        covers: [...covers, ...(claims ? coversIn("single", claims) : [])],
      };
    }
    const performer = await findPerformer(performers, own);
    if (!performer) return nothing;
    const artist = aboutFrom(nameIn(performer) ?? names.performer, await articleOf(performer, own));
    return { ...nothing, song: { ...nothing.song, artist } };
  }

  return { song, coversOf };
}

export const withCover = (details: SongDetails, cover: Cover | null): SongDetails => ({
  ...details,
  song: { ...details.song, cover },
});

/** Adds what was found to a title, and keeps whatever the person typed. */
export function withSong(title: Title, details: SongDetails, now: number): Title {
  const { song, overview, genres, writers } = details;
  const fresh: Partial<Title> = {
    overview,
    ...(genres.length > 0 ? { genres } : {}),
    ...(writers.length > 0 ? { people: { directors: [], actors: [], writers } } : {}),
    ...(song.released ? { year: Number(song.released.slice(0, 4)) } : {}),
  };
  const allowed = Object.entries(fresh).filter(([field]) => !title.userFields.includes(field));
  return { ...title, ...Object.fromEntries(allowed), song, updatedAt: now };
}
