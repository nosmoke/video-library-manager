import { expect, test } from "vitest";
import {
  buildCatalog,
  discChanges,
  isDiscOnly,
  isPurchaseOnly,
  linkedTitles,
  matchDiscs,
  onlyPurchases,
  packTitle,
  purchaseFacet,
  purchasedTitles,
  readPurchases,
  readStoreName,
  titleSchema,
  titlesWithoutPage,
  unpackTitle,
  withPurchases,
  type Disc,
  type DiscCollection,
  type PurchasesRead,
} from "../src/index.ts";
import { pageOf } from "./purchases-page.ts";

const movies = [
  { id: "lantern0001", name: "Lantern (1976)", more: "Drama • 1976", length: "1:40:10" },
  { id: "lantern0002", name: "LANTERN Director's Cut", more: "Drama • 1976", length: "2:05:00" },
  { id: "compass_-01", name: 'The "Compass" <1>', more: "Komödie • 1990", length: "59:31" },
  { id: "nothing0001", name: "Nothing", more: "Drama", length: "" },
];
const read = (source: string) => readPurchases(source) as PurchasesRead;

test("the movies are read from the source of the page", () => {
  const { purchases, isComplete } = read(pageOf(movies));
  expect(isComplete).toBe(true);
  expect([...purchases].map(([id, one]) => [id, one.title, one.edition, one.year, one.minutes]))
    .toEqual([
      ["yt:lantern0001", "Lantern", null, 1976, 100],
      ["yt:lantern0002", "LANTERN", "Director's Cut", 1976, 125],
      ["yt:compass_-01", 'The "Compass" <1>', null, 1990, 60],
      ["yt:nothing0001", "Nothing", null, null, null],
    ]); // prettier-ignore
  expect(read(pageOf(movies, { hasMore: true })).isComplete).toBe(false);
});

test("nothing is read from another page, because the store lists what was not bought", () => {
  expect(readPurchases(pageOf(movies, { params: "store" }))).toBe("other-page");
  expect(readPurchases("<html><script>var other = {};</script></html>")).toBe("not-youtube");
  expect(readPurchases(pageOf(movies).slice(0, 600))).toBe("not-youtube");
  expect(readPurchases("")).toBe("not-youtube");
});

test("names lose what only the store adds", () => {
  const name = (text: string, year = 1976) => Object.values(readStoreName(text, year));
  expect(name("Lantern 1976")).toEqual(["Lantern", null]);
  expect(name("Lantern 2049")).toEqual(["Lantern 2049", null]);
  expect(name("1976")).toEqual(["1976", null]);
  expect(name("Unrated")).toEqual(["Unrated", null]);
  expect(name("Lantern - Unrated")).toEqual(["Lantern", "Unrated"]);
  expect(name("Lantern (Extended Edition) (1976)")).toEqual(["Lantern", "Extended Edition"]);
  expect(name("Lantern: The Final Cut")).toEqual(["Lantern", "The Final Cut"]);
  expect(name("The Clean Cut")).toEqual(["The Clean Cut", null]);
  expect(name("Lantern, The: The Return")).toEqual(["The Lantern: The Return", null]);
  expect(name("LANTERN, THE")).toEqual(["THE LANTERN", null]);
});

const titles = new Map(
  (
    [
      ["lantern", "Lantern", 1976, 1],
      ["compass", "The Compass 1", 1990, 2],
      ["harbor", "Harbor", 1980, 3],
    ] as const
  ).map(([id, name, year, tmdb]) => [
    id,
    unpackTitle(
      packTitle(
        titleSchema.parse({
          kind: "movie", source: "tmdb", createdAt: 1, updatedAt: 1, name, year,
          tmdb: { type: "movie", id: tmdb, fetchedAt: 1 },
        }), // prettier-ignore
      ),
    ),
  ]),
);

async function collectionOf(source: string): Promise<DiscCollection> {
  const { discs } = await matchDiscs({
    discs: read(source).purchases,
    known: new Map(),
    titles,
    sources: null,
    country: "US",
    now: 1,
  });
  const nothing = [{ title: "m99", name: "Nothing", year: 1990, posterPath: null }];
  return { discs: new Map(), purchases: discs, answers: new Map([["yt:nothing0001", nothing]]) };
}

test("a purchase is in the library, plays on YouTube, and is neither a disc nor missing", async () => {
  const collection = await collectionOf(pageOf(movies));
  const purchased = purchasedTitles(collection, titles);
  expect(purchased.get("lantern")).toEqual({
    videos: [
      { id: "lantern0001", name: "Lantern" },
      { id: "lantern0002", name: "LANTERN" },
    ],
    minutes: 100,
  });
  const { items, byKey } = buildCatalog(
    titles, new Map(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, purchased,
  ); // prettier-ignore
  const lantern = byKey.get("title_lantern")!;
  expect(lantern).toMatchObject({ owned: true, hasVideo: false, durationSeconds: 6000 });
  expect([isPurchaseOnly(lantern), isDiscOnly(lantern)]).toEqual([true, false]);
  expect(byKey.get("title_harbor")).toMatchObject({ owned: false, purchased: null });
  const facet = purchaseFacet(items)!;
  expect(items.map((item) => facet.values(item)[0])).toEqual([
    "On YouTube",
    "Not purchased",
    "On YouTube",
  ]);
  expect(purchaseFacet([byKey.get("title_harbor")!])).toBeNull();
  // What a person chose gets a page too, and an update from DVD Profiler does not remove it.
  expect(titlesWithoutPage(collection, titles).map(({ title }) => title)).toEqual(["m99"]);
  expect([...linkedTitles(collection).keys()]).toContain("m1");
  expect(onlyPurchases(collection).discs).toBe(collection.purchases);
});

test("a new list keeps what it lacks, unless the person wants it gone", async () => {
  const { purchases: saved } = await collectionOf(pageOf(movies));
  const { purchases: found } = await collectionOf(pageOf(movies.slice(1)));
  const changes = (removes: boolean) => [
    ...discChanges(saved, withPurchases(saved, found as ReadonlyMap<string, Disc>, removes)),
  ];
  expect(changes(false)).toEqual([]);
  expect(changes(true)).toEqual([["yt:lantern0001", null]]);
});
