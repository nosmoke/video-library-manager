import { describe, expect, test } from "vitest";
import {
  INSTRUCTIONS,
  TitleFinder,
  placeItem,
  readWebSeries,
  withKnownWebSeries,
  type Answer,
  type Found,
  type KnownTitle,
  type TitleDetails,
} from "../../src/index.ts";

const NOTHING: Found = { details: null, doubt: "not-found", confirmed: false };
const web = (title: string, fields: Partial<Answer> = {}): Answer => ({
  kind: "series",
  web: true,
  role: "main",
  title,
  confidence: 0.9,
  ...fields,
});
const place = (path: string, answer: Answer, catalog = new TitleFinder(), found = NOTHING) =>
  placeItem(
    { files: [{ id: path, rootId: "r", rootName: "Clips", path }], isSeries: false },
    answer,
    found,
    catalog,
    1,
  );
const known = (fields: Partial<KnownTitle>): KnownTitle => ({
  kind: "series", name: "Lantern Reviews", originalName: null, englishName: null, year: null,
  performer: null, tmdb: null, tvmaze: null, ...fields,
}); // prettier-ignore

describe("placing the videos of a web series", () => {
  test("one that no source has gets one page, without a review", async () => {
    const catalog = new TitleFinder();
    const first = await place("a.mp4", web("Lantern Reviews", { year: 2012 }), catalog);
    expect(first.newTitle).toMatchObject({ kind: "series", isWeb: true, tmdb: null });
    expect(first.links[0]!.link).toMatchObject({
      type: "episode", season: null, needsReview: false, reviewReason: null,
    }); // prettier-ignore
    // The year is a guess, and may differ.
    const second = await place("b.mp4", web("lantern reviews", { year: 2014 }), catalog);
    expect(second).toMatchObject({ titleId: first.titleId, newTitle: null });
  });

  test("the choice of a person between TV and web makes no second page", async () => {
    const movedToTv = new TitleFinder();
    movedToTv.add("tv", known({ isWeb: false, year: 2012 }));
    expect((await place("a.mp4", web("Lantern Reviews"), movedToTv)).titleId).toBe("tv");
    const movedToWeb = new TitleFinder();
    movedToWeb.add("web", known({ isWeb: true }));
    const { web: _, ...tv } = web("Lantern Reviews", { year: 2012 });
    expect((await place("a.mp4", tv, movedToWeb)).titleId).toBe("web");
  });

  test("two television series with one name stay apart", async () => {
    const catalog = new TitleFinder();
    catalog.add("old", known({ year: 1980 }));
    const { web: _, ...tv } = web("Lantern Reviews", { year: 2015 });
    expect((await place("a.mp4", tv, catalog)).titleId).not.toBe("old");
  });

  const details = (doubt: Found["doubt"]): Found => ({
    details: {
      ref: null, tvmaze: { id: 5, posterPath: null }, name: "Lantern Reviews", names: ["Lantern Reviews"],
      originalName: null, englishName: null, language: "en", year: 2012, genres: [], overview: null,
      minimumAge: null, ratingLabel: null, posterPath: null, runtimeMinutes: null, seasons: [1],
      episodeCounts: new Map([[1, 3]]),
    } as unknown as TitleDetails,
    doubt,
    confirmed: false,
  }); // prettier-ignore

  test("a show with too few episodes is kept and reviewed, and a doubtful one is not used", async () => {
    const few = await place("a.mp4", web("Lantern Reviews"), undefined, details("episodes"));
    expect(few.newTitle).toMatchObject({ isWeb: true, tvmaze: { id: 5 } });
    expect(few.links[0]!.link.reviewReason).toBe("episodes");
    const other = await place("a.mp4", web("Lantern Reviews"), undefined, details("disagreed"));
    expect(other.newTitle).toMatchObject({ isWeb: true, tvmaze: null });
    expect(other.links[0]!.link.needsReview).toBe(false);
  });

  test("a series that a person grouped is found although a source has it too", async () => {
    const catalog = new TitleFinder();
    catalog.add("mine", known({ isWeb: true }));
    const found = await place("a.mp4", web("Lantern Reviews"), catalog, details(null));
    expect(found).toMatchObject({ titleId: "mine", newTitle: null });
  });
});

test("only a usable part of the answer about web series is read", () => {
  const group = (fields: object) => ({ title: "Lantern Reviews", videos: [0], confidence: 1, ...fields });
  expect(readWebSeries({ nothing: 1 }, 5)).toBeNull();
  expect(readWebSeries({ series: [] }, 5)).toEqual([]);
  expect(
    readWebSeries(
      {
        series: [
          group({ videos: [0, 0, 1, 9, -1], year: 3, confidence: 7 }),
          group({ title: " " }),
          group({ title: "Again", videos: [1] }),
          group({ title: "Told by Otters", videos: [1, 2], year: 2010, confidence: 0.4 }),
        ],
      },
      5,
    ),
  ).toEqual([
    { title: "Lantern Reviews", year: null, confidence: 1, entries: [0, 1] },
    { title: "Told by Otters", year: 2010, confidence: 0.4, entries: [2] },
  ]);
}); // prettier-ignore

test("Claude is told the names in the library, and only when there are some", () => {
  expect(withKnownWebSeries(INSTRUCTIONS, [])).toBe(INSTRUCTIONS);
  expect(withKnownWebSeries(INSTRUCTIONS, ['Say "Hi"'])).toContain(String.raw`["Say \"Hi\""]`);
  const many = Array.from({ length: 5000 }, () => "x".repeat(500));
  expect(withKnownWebSeries("", many).length).toBeLessThan(17_000);
});
