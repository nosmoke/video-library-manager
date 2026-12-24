import { expect, test } from "vitest";
import {
  buildCatalog,
  createWikipedia,
  posterAddress,
  songSchema,
  withCover,
  noSong,
  packTitle,
  searchCatalog,
  shorten,
  titleSchema,
  unpackTitle,
  withSong,
  type SongName,
} from "../../src/index.ts";

/** A small Wikipedia with made-up songs. Numbers of items start with Q. */
const item = (id: string) => ({ rank: "normal", mainsnak: { datavalue: { value: { id } } } });
const date = (time: string, precision: number) => ({
  rank: "normal",
  mainsnak: { datavalue: { value: { time: `+${time}T00:00:00Z`, precision } } },
});
const group = (id: string) => ({ rank: "normal", mainsnak: { datavalue: { value: id } } });
const HARBOR = "11111111-1111-4111-8111-111111111111";
const BOATS = "22222222-2222-4222-8222-222222222222";
const ENTITIES: Record<string, object> = {
  Q1: { labels: { en: { value: "Paper Boats" } }, claims: { P31: [item("Q134556")], P175: [item("Q10")], P577: [date("1985-00-00", 9)], P136: [item("Q20")], P676: [item("Q11")], P86: [item("Q11"), item("Q12")], P436: [group(BOATS)] } },
  Q2: { labels: { en: { value: "Paper Boats" } }, claims: { P31: [item("Q482994")], P175: [item("Q10")] } },
  Q3: { labels: { en: { value: "Glass Rain" } }, claims: { P31: [item("Q134556")], P175: [item("Q11")], P577: [date("1970-02-00", 10)], P436: [group(HARBOR)] } },
  Q4: { labels: { he: { value: "גשם" } }, claims: { P175: [item("Q13")], P361: [item("Q30")], P577: [date("2013-05-27", 11)] } },
  Q10: { labels: { mul: { value: "The Lanterns" } }, aliases: { en: [{ value: "Lanterns UK" }] }, sitelinks: { enwiki: { title: "The Lanterns (band)" } } },
  Q11: { labels: { en: { value: "Ada Reed" } }, sitelinks: { enwiki: { title: "Ada Reed" } } },
  Q12: { labels: { en: { value: "Tom Vale" } } },
  Q13: { labels: { en: { value: "Dana Finch" }, he: { value: "דנה פינץ׳" } }, sitelinks: { hewiki: { title: "דנה" } } },
  Q20: { labels: { en: { value: "synth-pop" } } },
  Q30: { labels: { he: { value: "חורף" } }, sitelinks: {} },
  Q40: { claims: { P577: [date("1985-05-31", 11), date("1984-01-01", 6)], P436: [group(HARBOR), group("not a number")] } },
}; // prettier-ignore
const page = (title: string, id: string, extract: string, content = "", language = "en") => ({
  title,
  index: 1,
  extract,
  canonicalurl: `https://${language}.wikipedia.org/wiki/${encodeURI(title)}`,
  pageprops: { wikibase_item: id },
  revisions: [{ slots: { main: { content } } }],
});
const BOX = `{{Infobox song
| name = Paper Boats
| album =
| released = {{Start date|1984|10|19|df=y}}
}}
{{Infobox song
| artist = [[The Lanterns (band)|The Lanterns]]
| album = ''[[Harbor (The Lanterns album)|Harbor]]''
| released = * {{start date|1985|4|5|df=y}} (UK)
}}`;
const PAGES: Record<string, ReturnType<typeof page>> = {
  "The Lanterns (band)": page("The Lanterns (band)", "Q10", "The Lanterns are a band."),
  "Ada Reed": page("Ada Reed", "Q11", "Ada Reed is a singer."),
  "Harbor (The Lanterns album)": page("Harbor (The Lanterns album)", "Q40", "Harbor is an album."),
  דנה: page("דנה", "Q13", "דנה היא זמרת.", "", "he"),
};
const SEARCH: Record<string, ReturnType<typeof page>[]> = {
  "en Paper Boats": [
    { ...page("Paper Boats (album)", "Q2", "An album by the Lanterns."), index: 1 },
    { ...page("Paper Boats", "Q1", "A song by the Lanterns.\nIt was a hit.", BOX), index: 2 },
  ],
  "en Glass Rain": [
    page("Glass Rain (Ada Reed song)", "Q3", "A song by Ada Reed. The Lanterns covered it."),
  ],
  "he גשם": [page("גשם (שיר)", "Q4", "שיר של דנה פינץ׳", "", "he")],
};

function fake(status: number[] = []) {
  const asked: URL[] = [];
  const waited: number[] = [];
  const wikipedia = createWikipedia({
    wait: (ms) => (waited.push(ms), Promise.resolve()),
    fetch: (address) => {
      const url = new URL(address);
      asked.push(url);
      const failure = status.shift();
      if (failure)
        return Promise.resolve(
          new Response("", { status: failure, headers: { "Retry-After": "7" } }),
        );
      const at = (name: string) => url.searchParams.get(name) ?? "";
      const language = url.hostname.split(".")[0]!;
      let answer: object = {};
      if (at("action") === "wbgetentities")
        answer = {
          entities: Object.fromEntries(at("ids").split("|").map((id) => [id, ENTITIES[id]])),
        }; // prettier-ignore
      else if (at("prop") === "pageprops")
        answer = {
          query: {
            normalized: [{ from: "boats", to: "Boats" }],
            redirects: [{ from: "Boats", to: "Paper Boats" }],
            pages: [
              { title: "Paper Boats", pageprops: { wikibase_item: "Q1" } },
              { title: "Harbor (The Lanterns album)", pageprops: { wikibase_item: "Q40" } },
              { title: "Gone", missing: true },
            ],
          },
        };
      else if (at("list") === "search")
        answer = {
          query: {
            search: [
              ...(at("srsearch").startsWith("The Lanterns") ? [{ title: "Q10" }] : []),
              { title: "Q12" },
            ],
          },
        };
      else if (at("titles")) answer = { query: { pages: [PAGES[at("titles")]] } };
      else {
        const name = /"(.+)"/.exec(at("gsrsearch"))![1]!;
        answer = { query: { pages: SEARCH[`${language} ${name}`] ?? [] } };
      }
      return Promise.resolve(Response.json(answer));
    },
  });
  const song = (name: string, performer: string | null, more: Partial<SongName> = {}) =>
    wikipedia.song({ name, performer, originalName: null, language: null, ...more }, 5);
  return { song, coversOf: wikipedia.coversOf, asked, waited };
}

test("a song is found with its performer, album, exact date, genres and writers", async () => {
  const { song, asked } = fake();
  expect(await song("Paper Boats", "Lanterns UK feat. Someone")).toEqual({
    song: {
      released: "1985-04-05",
      page: "https://en.wikipedia.org/wiki/Paper%20Boats",
      album: {
        name: "Harbor",
        text: "Harbor is an album.",
        page: "https://en.wikipedia.org/wiki/Harbor%20(The%20Lanterns%20album)",
        released: "1985-05-31",
      },
      artist: {
        name: "The Lanterns",
        text: "The Lanterns are a band.",
        page: "https://en.wikipedia.org/wiki/The%20Lanterns%20(band)",
      },
      cover: null,
      isCover: false,
      lookedAt: 5,
    },
    overview: "A song by the Lanterns.\nIt was a hit.",
    genres: ["Synth-pop"],
    writers: ["Ada Reed", "Tom Vale"],
    covers: [
      { of: "album", releaseGroup: HARBOR },
      { of: "single", releaseGroup: BOATS },
    ],
  });
  expect(asked.every(({ protocol }) => protocol === "https:")).toBe(true);
});

test("a cover gets the text about the song, but not the dates of the original", async () => {
  const { song } = fake();
  const found = await song("Glass Rain", "The Lanterns");
  expect(found.overview).toMatch(/covered/);
  expect(found.covers).toEqual([]);
  expect(found.song).toMatchObject({
    isCover: true,
    released: null,
    album: null,
    artist: { name: "The Lanterns" },
  });
  // Nobody of that name has anything to do with it.
  expect((await song("Glass Rain", "Zed")).song).toMatchObject({ page: null, artist: null });
});

test("a Hebrew song comes from the Hebrew Wikipedia", async () => {
  const { song } = fake();
  expect((await song("גשם", "דנה פינץ׳")).song).toMatchObject({
    released: "2013-05-27",
    album: { name: "חורף", text: null },
    artist: { name: "Dana Finch", text: "דנה היא זמרת." },
  });
});

test("a song without an article still gets its performer, and one without a performer nothing", async () => {
  const { song, asked } = fake();
  expect(await song("Never Written About", "The Lanterns")).toMatchObject({
    song: { page: null, album: null, artist: { text: "The Lanterns are a band." } },
    overview: null,
  });
  const before = asked.length;
  expect(await song("Paper Boats", null)).toEqual(noSong(5));
  expect(asked).toHaveLength(before);
});

test("it waits as long as Wikipedia asks, and gives up without an answer about the song", async () => {
  const busy = fake([429]);
  expect((await busy.song("Paper Boats", "The Lanterns")).song.page).not.toBeNull();
  expect(busy.waited).toContain(7000);
  await expect(fake([403]).song("Paper Boats", "The Lanterns")).rejects.toMatchObject({
    reason: "offline",
  });
});

test("long texts end with a whole sentence", () => {
  expect(shorten("")).toBeNull();
  expect(shorten("One.\n\nTwo.")).toBe("One.\nTwo.");
  expect(shorten(`${"a".repeat(300)}.\n${"b".repeat(600)}.`)).toBe(`${"a".repeat(300)}.`);
  const long = shorten("This is a sentence. ".repeat(100))!;
  expect(long.length).toBeLessThanOrEqual(700);
  expect(long.endsWith("sentence.")).toBe(true);
});

test("what a person typed stays, and the album is in the index and in search", async () => {
  const typed = titleSchema.parse({
    kind: "music-video", name: "Paper Boats", performer: "The Lanterns", year: 1999, userFields: ["year"],
    source: "user", createdAt: 1, updatedAt: 1,
  }); // prettier-ignore
  expect(unpackTitle(packTitle(typed)).album).toBeNull();
  expect(unpackTitle(packTitle(withSong(typed, noSong(5), 5))).album).toBe("");
  const details = await fake().song("Paper Boats", "The Lanterns");
  const title = withSong(typed, details, 5);
  expect(title).toMatchObject({ year: 1999, genres: ["Synth-pop"], updatedAt: 5 });
  expect(withSong({ ...typed, userFields: [] }, details, 5).year).toBe(1985);
  const catalog = buildCatalog(new Map([["t", unpackTitle(packTitle(title))]]), new Map());
  expect(searchCatalog(catalog, "harbor")).toHaveLength(1);
  expect(catalog.items[0]).toMatchObject({ album: "Harbor", writers: ["Ada Reed", "Tom Vale"] });
});

test("the covers of songs that were looked up before are found with few questions", async () => {
  const { coversOf, asked } = fake();
  const song = (article: string | null, album: string | null, more = {}) =>
    songSchema.parse({
      page: article && `https://en.wikipedia.org/wiki/${article}`,
      album: album && { name: "An album", page: `https://en.wikipedia.org/wiki/${album}` },
      lookedAt: 1,
      ...more,
    });
  const album = { of: "album", releaseGroup: HARBOR };
  const single = { of: "single", releaseGroup: BOATS };
  const found = await coversOf(
    new Map([
      ["both", song("Paper_Boats", "Harbor_(The%20Lanterns%20album)")],
      ["redirected", song("boats", null)],
      ["gone", song("Gone", null)],
      ["nothing", song(null, null)],
      ["cover", song("Paper_Boats", null, { isCover: true })],
    ]),
  );
  expect(Object.fromEntries(found)).toEqual({
    both: [album, single],
    redirected: [single],
    gone: [],
    nothing: [],
  });
  expect(asked).toHaveLength(2);
});

test("a cover is the poster, from the album or the single", async () => {
  const video = titleSchema.parse({
    kind: "music-video", name: "Paper Boats", source: "claude", createdAt: 1, updatedAt: 1,
  }); // prettier-ignore
  const details = await fake().song("Paper Boats", "The Lanterns");
  const [album, single] = details.covers;
  const entry = unpackTitle(packTitle(withSong(video, withCover(details, album!), 5)));
  expect(entry).toMatchObject({ posterPath: `album:${HARBOR}`, albumYear: 1985 });
  expect(posterAddress(entry.posterPath, "large")).toBe(
    `https://coverartarchive.org/release-group/${HARBOR}/front-500`,
  );
  const other = unpackTitle(packTitle(withSong(video, withCover(details, single!), 5)));
  expect(posterAddress(other.posterPath, "colors")).toBe(
    `https://coverartarchive.org/release-group/${BOATS}/front-250`,
  );
});
