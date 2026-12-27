import { expect, test } from "vitest";
import {
  buildCatalog,
  CONCERT_CHANGED_AT,
  discography,
  isInMusicView,
  kindLabel,
  limitLibrary,
  mustFindConcerts,
  musicOf,
  packTitle,
  performerInName,
  placeItem,
  profileLimitsSchema,
  readConcerts,
  readPerformers,
  SECTIONS,
  TitleFinder,
  titleSchema,
  unpackFile,
  unpackTitle,
  type Answer,
} from "../src/index.ts";

const title = (kind: string, name: string, fields: object = {}) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({ kind, name, source: "claude", createdAt: 1, updatedAt: 1, ...fields }),
    ),
  );
const titles = new Map([
  ["film", title("movie", "Harbor", { filmSeries: { name: "Harbor" } })],
  ["film2", title("movie", "Harbor 2", { filmSeries: { name: "Harbor" } })],
  ["live", title("movie", "Live", { isConcert: true, performer: "The Lanterns", filmSeries: { name: "Harbor" } })],
  ["song", title("music-video", "Glass Rain", { performer: "The Lanterns" })],
  // It was a concert before, and still has the performer of then.
  ["stage", title("movie", "Harbor the Musical", { isMusical: true, performer: "Ada Reed", filmSeries: { name: "Harbor" } })],
  // Damaged: only a movie can be a concert or a staged musical.
  ["show", title("series", "Show", { isConcert: true, isMusical: true })],
]); // prettier-ignore
const files = new Map(
  [...titles.keys()].map((id) => [id, unpackFile(JSON.stringify(["r", `${id}.mkv`, 1, id]))]),
);
const catalog = buildCatalog(titles, files);
const names = (items: Iterable<{ name: string }>) => [...items].map(({ name }) => name);

test("a concert is in Music videos and with its performer, and not in Movies", () => {
  expect(names(catalog.items.filter(SECTIONS.movies))).toEqual(["Harbor", "Harbor 2"]);
  const music = catalog.items.filter(SECTIONS.music);
  expect(names(music)).toEqual(["Glass Rain", "Live"]);
  expect(names(music.filter((item) => isInMusicView(item, "concerts")))).toEqual(["Live"]);
  expect(names(music.filter((item) => isInMusicView(item, "albums")))).toEqual(["Glass Rain"]);
  expect(music.map(kindLabel)).toEqual(["Music video", "Concert"]);
  const found = musicOf(catalog);
  const { others, concerts } = discography(found, found.performerOf.get("title_live")!);
  expect([names(others), names(concerts)]).toEqual([["Glass Rain"], ["Live"]]);
  expect([...catalog.filmSeries.values()].map(({ movies }) => names(movies))).toEqual([
    ["Harbor", "Harbor 2"],
  ]);
  expect(SECTIONS.series(catalog.byKey.get("title_show")!)).toBe(true);
});

test("a staged musical has its own section, and is in no other", () => {
  const item = catalog.byKey.get("title_stage")!;
  const sections = Object.entries(SECTIONS).flatMap(([id, has]) => (has(item) ? [id] : []));
  expect(sections).toEqual(["musicals"]);
  expect(kindLabel(item)).toBe("Staged musical");
  expect(item.performer).toBeNull();
  expect(musicOf(catalog).performerOf.has(item.key)).toBe(false);
});

test("the limits of a profile count a concert as a music video, and a staged musical as a movie", () => {
  const seen = (type: string) => {
    const limits = profileLimitsSchema.parse({ filter: { types: [type] } });
    return [...limitLibrary({ titles, files }, limits).titles.keys()];
  };
  expect(seen("music-video")).toEqual(["live", "song"]);
  expect(seen("movie")).toEqual(["film", "film2", "stage"]);
});

test("a new concert keeps its performer, and its trailer finds it", async () => {
  const finder = new TitleFinder();
  const place = (answer: Partial<Answer>) =>
    placeItem(
      { isSeries: false, files: [{ id: "f", rootId: "r", rootName: "Movies", path: "Live.mkv" }] },
      { kind: "movie", role: "main", title: "Live", year: 1999, confidence: 0.9, ...answer },
      { details: null, doubt: null, confirmed: false },
      finder,
      1,
    );
  const { titleId, newTitle } = await place({ concert: true, performer: "The Lanterns" });
  expect(newTitle).toMatchObject({ kind: "movie", isConcert: true, performer: "The Lanterns" });
  expect(await place({ role: "trailer" })).toMatchObject({ titleId, newTitle: null });
  const musical = await place({ title: "Stage", musical: true, concert: true, performer: "X" });
  expect(musical.newTitle).toMatchObject({ isMusical: true, isConcert: false, performer: null });
  const film = await place({ title: "Harbor", performer: "The Lanterns" });
  expect(film.newTitle).toMatchObject({ isConcert: false, performer: null });
  const song = await place({ kind: "music-video", concert: true, performer: "The Lanterns" });
  expect(song.newTitle).toMatchObject({ kind: "music-video", isConcert: false });
});

test("answers about concerts and staged musicals are checked", () => {
  expect(readConcerts({ nothing: 1 }, 5)).toBeNull();
  expect(
    readConcerts(
      {
        concerts: [
          { n: 1, performer: " The Lanterns ", confidence: 0.9 },
          { n: 1, confidence: 1 },
          { n: 4, musical: true, performer: "Ada Reed", confidence: 0.9 },
          { n: 7, confidence: 1 },
          { n: 2, performer: "", confidence: 0.8 },
          { n: "3" },
        ],
      },
      5,
    ),
  ).toEqual([
    { n: 1, isMusical: false, performer: "The Lanterns", confidence: 0.9 },
    { n: 4, isMusical: true, performer: null, confidence: 0.9 },
    { n: 2, isMusical: false, performer: null, confidence: 0.8 },
  ]);
});

test("answers about performers are checked", () => {
  expect(readPerformers({ nothing: 1 }, 2)).toBeNull();
  const performers = [
    { n: 2, performer: " Ada Reed " },
    { n: 2, performer: "Someone" },
    { n: 0, performer: " " },
    { n: 3, performer: "Too far" },
    { n: "1" },
  ];
  expect(readPerformers({ performers }, 3)).toEqual([null, null, "Ada Reed"]);
});

test.each([
  ["Lanterns: Harbor Nights", "The Lanterns"],
  ["An Evening with Ada Reed", "Ada Reed"],
  ["Snow on Rain", null],
  ["Rain in Oslo", "Rain"],
  ["The Otters: Live at the Pier", "The Otters"],
  ["The Otters - The Winter Tour", "The Otters"],
  ["The Otters Live in Oslo", "The Otters"],
  ["The Otters in Concert", "The Otters"],
  ["MTV Unplugged", null],
  ["Harbor Festival: Live 2003", null],
  ["Live at the Pier", null],
  ["Harbor Nights", null],
])("the performer in the name %s is %s", (name, performer) => {
  const people = { directors: [], writers: [], actors: ["Ada Reed"] };
  expect(performerInName({ name, people }, ["The Lanterns", "Rain"])).toBe(performer);
});

test("the movies are looked through again when what counts as a concert has changed", () => {
  expect(mustFindConcerts(null)).toBe(true);
  expect(mustFindConcerts(CONCERT_CHANGED_AT - 1)).toBe(true);
  expect(mustFindConcerts(CONCERT_CHANGED_AT)).toBe(false);
});
