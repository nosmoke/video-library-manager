/** Where a poster or a wide picture is, by the short path that the library keeps. */
import type { Cover } from "./format.ts";

/**
 * `colors` is only for reading the colors. TMDB allows that when asked, and a browser would reuse a
 * picture that it got without asking, so nothing else may show this size.
 */
const TMDB_SIZES = {
  small: "w92",
  medium: "w342",
  large: "w500",
  full: "original",
  colors: "w154",
};
const TVMAZE_SIZES = {
  small: "medium_portrait",
  medium: "medium_portrait",
  large: "original_untouched",
  full: "original_untouched",
  colors: "medium_portrait",
};

/** The Cover Art Archive leads to a server that may not allow reading the colors. */
const COVER_SIZES = { small: 500, medium: 500, large: 500, full: 1200, colors: 250 };

/** The short path of an album cover. Versions before 0.8.13 ignore it. */
export const coverPath = ({ of, releaseGroup }: Cover): string => `${of}:${releaseGroup}`;

/** The album whose cover this is, by its number in MusicBrainz. */
export const albumOfCover = (path: string | null): string | null =>
  path?.startsWith("album:") ? path.slice("album:".length) : null;

/** The number in MusicBrainz of the album or single whose cover this is. */
export const releaseGroupOfCover = (path: string | null): string | null =>
  /^(?:album|single):([0-9a-f-]{36})$/.exec(path ?? "")?.[1] ?? null;

const IMDB_POSTERS = "https://m.media-amazon.com/images/M/";

/** The short path of a poster that OMDb names. Null for one from anywhere else. */
export const imdbPosterPath = (address: string | null): string | null =>
  address?.startsWith(IMDB_POSTERS) && /^[\w@.,-]+\.jpg$/.test(address.slice(IMDB_POSTERS.length))
    ? `imdb:${address.slice(IMDB_POSTERS.length)}`
    : null;

/**
 * TMDB's paths start with a slash, those of TVmaze with a number, and others with what they are of.
 * Those from OMDb have one size.
 */
export function posterAddress(path: string | null, size: keyof typeof TMDB_SIZES): string | null {
  if (path?.startsWith("/")) return `https://image.tmdb.org/t/p/${TMDB_SIZES[size]}${path}`;
  if (path?.startsWith("imdb:")) return `${IMDB_POSTERS}${path.slice("imdb:".length)}`;
  const releaseGroup = releaseGroupOfCover(path);
  if (releaseGroup)
    return `https://coverartarchive.org/release-group/${releaseGroup}/front-${COVER_SIZES[size]}`;
  return path && /^\d+\/\d+\.\w+$/.test(path)
    ? `https://static.tvmaze.com/uploads/images/${TVMAZE_SIZES[size]}/${path}`
    : null;
}

const TMDB_ART = { small: "w300", medium: "w780", large: "w1280", original: "original" };

/** Where a wide picture is. TVmaze has these in one size only. */
export function artAddress(path: string | null, size: keyof typeof TMDB_ART): string | null {
  return path?.startsWith("/")
    ? `https://image.tmdb.org/t/p/${TMDB_ART[size]}${path}`
    : posterAddress(path, "large");
}
