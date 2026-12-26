import { describe, expect, test } from "vitest";
import {
  bestPicture,
  buildCatalog,
  chooseMoments,
  chooseMore,
  fileSchema,
  maySearch,
  packFile,
  partsToLookAt,
  packTitle,
  pagesQuestion,
  readPages,
  readWikipediaPicture,
  showsName,
  titleSchema,
  unpackFile,
  unpackTitle,
  wikipediaPicture,
  withoutRepeated,
  type NewPicture,
  type PictureFacts,
  type TextLine,
  type VideoMoment,
} from "../src/index.ts";

const line = (text: string, more: Partial<TextLine> = {}): TextLine => ({
  text, top: 0.45, height: 0.1, width: 0.5, ...more,
}); // prettier-ignore
const named = (name: string, more: object = {}) => ({
  name, originalName: null, englishName: null, listedName: null, ...more,
}); // prettier-ignore

describe("the name of a title in a picture", () => {
  test("is found over several lines, and with a letter that was read wrong", () => {
    const harbor = named("The Silent Harbor");
    expect(showsName([line("THE"), line("SILENT"), line("HARBOR")], harbor)).toBe(true);
    expect(showsName([line("A film by Dana Quint"), line("SlLENT HARB0R")], harbor)).toBe(true);
    expect(showsName([line("הנמל השקט")], named("Harbor", { originalName: "הנמל השקט" }))).toBe(true);
  }); // prettier-ignore

  test("is not found in other or small words", () => {
    const harbor = named("The Silent Harbor");
    expect(showsName([line("Dana Quint")], harbor)).toBe(false);
    expect(showsName([line("The Silent Harbor", { height: 0.02 })], harbor)).toBe(false);
    expect(showsName([line("Up in the attic")], named("Up"))).toBe(false);
    expect(showsName([], harbor)).toBe(false);
  });
});

const moment = (seconds: number, lines: TextLine[], more: object = {}): VideoMoment => ({
  seconds, lines, brightness: 0.5, contrast: 0.2, ...more,
}); // prettier-ignore

test("moments with the name come first, then other titles, and then the video itself", () => {
  const found = chooseMoments(
    [
      moment(0, [], { brightness: 0.02 }),
      moment(20, [line("Where were you last night?", { top: 0.85, height: 0.07 })]),
      moment(40, [line("CHAPTER ONE", { height: 0.12 })]),
      moment(60, [line("Silent Harbor")], { contrast: 0.1 }),
      moment(64, [line("Silent Harbor")], { contrast: 0.3 }),
      moment(900, []),
    ],
    named("Silent Harbor"),
  );
  expect(found).toEqual([
    { seconds: 64, from: "title", showsName: true },
    { seconds: 40, from: "title", showsName: false },
    { seconds: 900, from: "video", showsName: false },
  ]);
});

test("more pictures are of other moments each time, clear ones, and none that is shown", () => {
  const rounds = [0, 1, 2].map((round) => partsToLookAt(round, 0.4));
  const all = rounds.flat();
  expect(new Set(all.map((part) => part.toFixed(3))).size).toBe(all.length);
  for (const parts of rounds) {
    expect(parts).toEqual(parts.toSorted((a, b) => a - b));
    expect(parts[0]).toBeGreaterThanOrEqual(0.02);
    expect(parts.at(-1)).toBeLessThan(0.93);
    // Every part of the video is looked at in each round.
    for (const [i, part] of parts.slice(1).entries()) expect(part - parts[i]!).toBeLessThan(0.15);
  }

  const moments = [
    moment(100, []),
    moment(300, [], { brightness: 0.02 }),
    moment(400, [], { contrast: 0.01 }),
    moment(500, [line("Where were you last night?", { top: 0.85 })], { contrast: 0.4 }),
    moment(600, []),
    moment(604, [], { contrast: 0.1 }),
    moment(700, [line("Silent Harbor")]),
  ];
  expect(chooseMore(moments, named("Silent Harbor"), [104])).toEqual([
    { seconds: 500, from: "video" },
    { seconds: 600, from: "video" },
    { seconds: 700, from: "title" },
  ]);
  // With enough others, those with words are left out.
  const many = [...moments, ...[800, 900, 1000, 1100].map((at) => moment(at, []))];
  expect(chooseMore(many, named("Silent Harbor"), []).map(({ seconds }) => seconds)).toEqual([
    100, 600, 800, 900, 1000, 1100,
  ]);
  // All moments of a short clip are close to each other.
  const clip = [2, 6, 10].map((at) => moment(at, []));
  expect(chooseMore(clip, named("Silent Harbor"), [2])).toHaveLength(2);
});

const picture = (
  from: PictureFacts["from"],
  width: number,
  height: number,
  isNamed = false,
): PictureFacts => ({ from, width, height, showsName: isNamed });

test("a poster wins, then a moment with the name, and any other moment is the last choice", () => {
  const still = picture("video", 400, 225);
  const title = picture("title", 400, 225, true);
  const banner = picture("web", 600, 315);
  const poster = picture("web", 400, 600);
  const namedPoster = picture("web", 400, 600, true);
  const best = (...all: PictureFacts[]) => all[bestPicture(all, "movie")!];
  expect(best(still, title, banner, poster, namedPoster)).toBe(namedPoster);
  expect(best(still, title, banner, poster)).toBe(poster);
  expect(best(still, banner, title)).toBe(title);
  // It may be the logo of the site.
  expect(best(banner, still)).toBe(still);
  expect(bestPicture([], "movie")).toBeNull();
  // The cover of a single is square.
  const cover = picture("web", 600, 600);
  expect(bestPicture([title, cover], "music-video")).toBe(1);
  expect(bestPicture([title, cover], "movie")).toBe(0);
});

test("the logo of a site is left out, and the same poster is there once", () => {
  const web = (jpegBase64: string): NewPicture => ({
    ...picture("web", 400, 600), page: "https://example.com", seconds: null, jpegBase64,
  }); // prettier-ignore
  const images = withoutRepeated([
    [web("logo"), web("a"), web("a")],
    [web("b"), web("logo")],
  ]).map((some) => some.map(({ jpegBase64 }) => jpegBase64));
  expect(images).toEqual([["a"], ["b"]]);
});

describe("the search of the web", () => {
  const title = (fields: object) =>
    unpackTitle(
      packTitle(
        titleSchema.parse({
          kind: "short", name: "Silent Harbor", source: "claude", createdAt: 1, updatedAt: 1, ...fields,
        }),
      ),
    ); // prettier-ignore

  test("asks with names and years only", () => {
    expect(
      JSON.parse(pagesQuestion([title({ year: 2007 }), title({ kind: "series", isWeb: true })])),
    ).toEqual([
      { n: 0, kind: "short", name: "Silent Harbor", year: 2007 },
      { n: 1, kind: "web series", name: "Silent Harbor" },
    ]);
  });

  test("leaves out private names, and those of TMDB when a person does not want that", () => {
    const tmdb = { type: "movie", id: 1, fetchedAt: 1 };
    expect(maySearch(title({ kind: "home-video" }), true)).toBe(false);
    expect(maySearch(title({ tmdb }), true)).toBe(true);
    expect(maySearch(title({ tmdb }), false)).toBe(false);
    expect(maySearch(title({}), false)).toBe(true);
  });

  test("keeps only addresses of web pages that may be read", () => {
    const output = {
      items: [
        { n: 1, pages: ["https://example.com/a", "https://example.com/a", "http://example.com/b"] },
        { n: 0, pages: ["file:///C:/x", "nonsense", "https://www.youtube.com/watch?v=1"] },
        { n: 7, pages: ["https://example.com/c"] },
        "nonsense",
      ],
    };
    expect(readPages(output, 3)).toEqual([[], ["https://example.com/a"], []]);
    expect(readPages("nonsense", 3)).toBeNull();
  });

  test("asks Wikipedia for the poster of an article", () => {
    const address = new URL(wikipediaPicture("https://en.wikipedia.org/wiki/Silent_Harbor_%282007%29")!); // prettier-ignore
    expect(address.hostname).toBe("en.wikipedia.org");
    expect(address.searchParams.get("titles")).toBe("Silent_Harbor_(2007)");
    expect(wikipediaPicture("https://example.com/wiki/Silent_Harbor")).toBeNull();
    const source = "https://upload.wikimedia.org/a.jpg";
    expect(readWikipediaPicture({ query: { pages: [{ original: { source } }] } })).toBe(source);
    expect(readWikipediaPicture({ query: { pages: [{ title: "x" }] } })).toBeNull();
  });

  test("the index says what became of it, and the catalog shows no picture that nobody wants", () => {
    const state = (saved: object | null) => title({ picture: saved }).picture;
    expect(state(null)).toBeNull();
    for (const each of ["review", "settled", "none"])
      expect(state({ state: each, changedAt: 5000 })).toEqual({ state: each, changedAt: 5000 });
    const file = unpackFile(
      packFile(
        fileSchema.parse({
          rootId: "r", path: "a.mkv", size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
          titleId: "t", hasThumbnail: true,
        }),
      ),
    ); // prettier-ignore
    const itemWith = (kind: string) =>
      buildCatalog(
        new Map([["t", title({ picture: { state: kind, changedAt: 5000 } })]]),
        new Map([["f", file]]),
      ).items[0];
    expect(itemWith("settled")).toMatchObject({ stillFrom: "f", stillChangedAt: 5000 });
    expect(itemWith("none")).toMatchObject({ stillFrom: null });
  });
});
