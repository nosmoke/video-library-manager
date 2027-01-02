import { expect, test } from "vitest";
import { buildCatalog } from "../src/catalog.ts";
import { packTitle, unpackTitle } from "../src/compact-index.ts";
import { profileItemSchema, titleSchema } from "../src/format.ts";
import { THUMB_RATINGS, recommend, thumbOf } from "../src/recommend.ts";

type Made = [name: string, genres: string[], more?: object];
function catalog(made: Made[]) {
  const titles = made.map(([name, genres, more]) => {
    const title = { kind: "movie", name, genres, source: "user", createdAt: 1, updatedAt: 1 };
    return [name, unpackTitle(packTitle(titleSchema.parse({ ...title, ...more })))] as const;
  });
  const { byKey } = buildCatalog(new Map(titles), new Map());
  return (name: string) => byKey.get(`title_${name}`)!;
}
const DAY = "2027-01-02";

test("a thumb is saved as a rating, and read back", () => {
  const rated = (rating: number | null) => profileItemSchema.parse({ rating, updatedAt: 1 });
  expect(thumbOf(undefined)).toBeNull();
  expect(thumbOf(rated(null))).toBeNull();
  expect(thumbOf(rated(THUMB_RATINGS.up))).toBe("up");
  expect(thumbOf(rated(THUMB_RATINGS.down))).toBe("down");
});

test("what is most like the titles that a person liked comes first, with the reason", () => {
  const of = catalog([
    ["Liked", ["Crime", "Drama"]],
    ["Seen", ["Comedy"]],
    ["Same", ["Crime", "Drama"]],
    ["Half", ["Crime", "Action", "Mystery"]],
    ["Funny", ["Comedy"]],
    ["Other", ["Western"]],
  ]);
  const pool = ["Other", "Funny", "Half", "Same"].map(of);
  const found = recommend(
    pool,
    [
      { item: of("Seen"), weight: 1 },
      { item: of("Liked"), weight: 1.5 },
    ],
    10,
    DAY,
  );
  expect(found.map(({ item, because }) => [item.name, because.name])).toEqual([
    ["Same", "Liked"],
    ["Funny", "Seen"],
    ["Half", "Liked"],
  ]);
  expect(recommend(pool, [{ item: of("Seen"), weight: 1 }], 10, DAY)).toHaveLength(1);
  expect(recommend(pool, [], 10, DAY)).toEqual([]);
});

test("a thumbs down pushes back what is like it, and leaves it out when nothing else speaks for it", () => {
  const of = catalog([
    ["Liked", ["Crime", "Drama"]],
    ["Disliked", ["Crime", "Horror"]],
    ["Crime and horror", ["Crime", "Horror"]],
    ["Crime and war", ["Crime", "War"]],
  ]);
  const pool = [of("Crime and horror"), of("Crime and war")];
  const names = (...tastes: [string, number][]) =>
    recommend(
      pool,
      tastes.map(([name, weight]) => ({ item: of(name), weight })),
      10,
      DAY,
    ).map(({ item }) => item.name);
  expect(names(["Liked", 1.5])).toHaveLength(2);
  expect(names(["Liked", 1.5], ["Disliked", -0.5])).toEqual(["Crime and war"]);
});

test("one title does not fill the row, and of a film series only the next one is there", () => {
  const series = (year: number) => ({ year, filmSeries: { tmdbId: 5, name: "Harbor" } });
  const of = catalog([
    ["A", ["Drama"]],
    ["B", ["Comedy"]],
    ...["1", "2", "3", "4"].map((n): Made => [`Drama ${n}`, ["Drama"]]),
    ["Comedy 1", ["Comedy"]],
    ["Harbor 3", ["Comedy"], series(2003)],
    ["Harbor 2", ["Comedy"], series(2002)],
  ]);
  const pool = ["Drama 1", "Drama 2", "Drama 3", "Drama 4", "Comedy 1", "Harbor 3", "Harbor 2"].map(of); // prettier-ignore
  const found = recommend(
    pool,
    [
      { item: of("A"), weight: 1 },
      { item: of("B"), weight: 0.9 },
    ],
    10,
    DAY,
  ).map(({ item }) => item.name);
  expect(found.slice(0, 2).some((name) => !name.startsWith("Drama"))).toBe(true);
  expect(found).toContain("Harbor 2");
  expect(found).not.toContain("Harbor 3");
  expect(found).toHaveLength(6);
});

test("a large library takes no noticeable time", () => {
  const genres = ["Drama", "Comedy", "Crime", "Action", "Horror", "Family"];
  const made = Array.from({ length: 5000 }, (_, i): Made => {
    const people = { directors: [`D${i % 900}`], writers: [], actors: [1, 2, 3, 4].map((n) => `A${(i * n) % 2000}`) }; // prettier-ignore
    return [`T${i}`, [genres[i % 6]!, genres[(i * 7 + 1) % 5]!], { people }];
  });
  const of = catalog(made);
  const all = made.map(([name]) => of(name));
  const tastes = all.slice(0, 80).map((item, i) => ({ item, weight: i % 5 ? 1 : -0.5 }));
  const start = performance.now();
  expect(recommend(all.slice(80), tastes, 30, DAY)).toHaveLength(30);
  expect(performance.now() - start).toBeLessThan(2000);
});
