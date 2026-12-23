import { expect, test } from "vitest";
import {
  RATING_COUNTRIES,
  isRatedByHand,
  ratedByHand,
  ratedByTmdb,
  refreshTitle,
  sharedSettingsSchema,
  titleSchema,
  type TmdbDetails,
} from "../src/index.ts";

const tmdb = { type: "movie", id: 1, posterPath: null, fetchedAt: 1, refreshAt: 1 } as const;
const title = titleSchema.parse({
  kind: "movie", name: "Paper Boats", minimumAge: 13, ratingLabel: "PG-13", tmdb,
  userFields: ["name"], source: "tmdb", createdAt: 1, updatedAt: 1,
}); // prettier-ignore
const details = {
  ref: { type: "movie", id: 1 }, name: "Other", originalName: null, englishName: null, language: "en",
  year: 2001, genres: [], overview: null, posterPath: null, minimumAge: 17, ratingLabel: "R",
} as unknown as TmdbDetails; // prettier-ignore

test("a rating by hand survives a refresh, also when it says there is none", () => {
  for (const age of [7, null]) {
    const rated = { ...title, ...ratedByHand(title, age) };
    expect(isRatedByHand(rated)).toBe(true);
    const fresh = refreshTitle(rated, details, 9);
    expect([fresh.name, fresh.minimumAge, fresh.ratingLabel]).toEqual(["Paper Boats", age, null]);
  }
});

test("a title can go back to the rating of TMDB, and keeps other fields typed by hand", () => {
  const rated = { ...title, ...ratedByHand(title, 7) };
  const back = { ...rated, ...ratedByTmdb(rated) };
  expect(back.userFields).toEqual(["name"]);
  expect(back.minimumAge).toBe(7);
  expect(refreshTitle(back, details, 9).minimumAge).toBe(17);
  expect(ratedByTmdb({ ...rated, tmdb: null }).minimumAge).toBeNull();
});

test("every country can be saved", () => {
  for (const ratingCountry of RATING_COUNTRIES)
    expect(sharedSettingsSchema.parse({ ratingCountry }).ratingCountry).toBe(ratingCountry);
});
