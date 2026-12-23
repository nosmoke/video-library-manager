/** Where a poster is, by the short path that the library keeps. */

/**
 * `colors` is only for reading the colors. TMDB allows that when asked, and a browser would reuse a
 * picture that it got without asking, so nothing else may show this size.
 */
const TMDB_SIZES = { small: "w92", medium: "w342", large: "w500", colors: "w154" };
const TVMAZE_SIZES = {
  small: "medium_portrait",
  medium: "medium_portrait",
  large: "original_untouched",
  colors: "medium_portrait",
};

/** TMDB's paths start with a slash, and those of TVmaze with a number. */
export function posterAddress(path: string | null, size: keyof typeof TMDB_SIZES): string | null {
  if (path?.startsWith("/")) return `https://image.tmdb.org/t/p/${TMDB_SIZES[size]}${path}`;
  return path && /^\d+\/\d+\.\w+$/.test(path)
    ? `https://static.tvmaze.com/uploads/images/${TVMAZE_SIZES[size]}/${path}`
    : null;
}
