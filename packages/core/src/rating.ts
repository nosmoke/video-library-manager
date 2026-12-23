/** Age ratings that a person gives, which TMDB then leaves alone. */
import type { Title } from "./format.ts";

/** The ages to choose from, close to the steps of most countries. */
export const RATING_AGES = [0, 7, 10, 13, 15, 17, 18] as const;

/** Countries whose ratings TMDB has for many titles, and that `ageOf` reads correctly. */
export const RATING_COUNTRIES = [
  "AU", "BR", "CA", "DE", "DK", "ES", "FI", "FR", "GB", "HU", "IE", "IL", "IT", "JP", "KR", "NL", "NO",
  "NZ", "PL", "PT", "RU", "SE", "US",
] as const; // prettier-ignore

export type Rating = Pick<Title, "minimumAge" | "ratingLabel" | "userFields">;

const FIELDS = ["minimumAge", "ratingLabel"];
const others = (title: Rating) => title.userFields.filter((field) => !FIELDS.includes(field));

export const isRatedByHand = (title: Rating): boolean => title.userFields.includes("minimumAge");

/** Null means that the title has no rating, whatever TMDB says. */
export const ratedByHand = (title: Rating, age: number | null): Rating => ({
  minimumAge: age,
  ratingLabel: null,
  userFields: [...others(title), ...FIELDS],
});

/** Leaves the rating to TMDB again. Until it is fetched, the last one stays. */
export const ratedByTmdb = (title: Rating & Pick<Title, "tmdb">): Rating => ({
  minimumAge: title.tmdb ? title.minimumAge : null,
  ratingLabel: title.tmdb ? title.ratingLabel : null,
  userFields: others(title),
});

export const describeAge = (age: number | null): string =>
  age === null ? "No rating" : age === 0 ? "All ages" : `${age}+`;
