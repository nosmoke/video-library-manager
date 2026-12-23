/** Where a poster is, by the short path that the library keeps. */
const TMDB_SIZES = { small: "w92", medium: "w342", large: "w500" };
const TVMAZE_SIZES = {
  small: "medium_portrait",
  medium: "medium_portrait",
  large: "original_untouched",
};

/** TMDB's paths start with a slash, and those of TVmaze with a number. */
export function posterAddress(
  path: string | null,
  size: "small" | "medium" | "large",
): string | null {
  if (path?.startsWith("/")) return `https://image.tmdb.org/t/p/${TMDB_SIZES[size]}${path}`;
  return path && /^\d+\/\d+\.\w+$/.test(path)
    ? `https://static.tvmaze.com/uploads/images/${TVMAZE_SIZES[size]}/${path}`
    : null;
}
