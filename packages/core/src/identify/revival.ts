/**
 * TVmaze lists a series that came back after years as a show of its own, which starts at season 1
 * again. Files mostly go on counting: season 10 of a series that had ended after 9.
 */
import type { EpisodeInfo } from "../format.ts";
import { episodesFit, type FileNumbers, type Sources } from "./check.ts";
import { isSplitSeason } from "../split-seasons.ts";
import { normalizeName } from "./names.ts";
import type { TitleDetails } from "./tmdb.ts";

const lastSeason = (episodes: readonly { season: number }[]): number =>
  Math.max(0, ...episodes.map(({ season }) => season));

/** The files of seasons after the last one that is known. */
export const afterLast = <T extends FileNumbers>(
  files: readonly T[],
  episodes: readonly { season: number }[],
): T[] => {
  const last = lastSeason(episodes);
  return last === 0
    ? []
    : files.filter(
        ({ season, episode }) => episode && season && !isSplitSeason(season) && season > last,
      );
};

/**
 * Adds the episodes of the revival, with seasons that go on counting, when there are files of them.
 * Without such files, or when it is not certain which show it is, the details stay as they are.
 */
export async function withRevival(
  { tvmaze }: Pick<Sources, "tvmaze">,
  details: TitleDetails,
  files: readonly FileNumbers[],
): Promise<TitleDetails> {
  const { tvmaze: link, episodes, isEnded } = details;
  if (!link || !episodes || !isEnded) return details;
  const later = afterLast(files, episodes);
  if (later.length === 0) return details;
  const own = await tvmaze.details(link.id);
  if (!own) return details;
  const lastYear = Math.max(...episodes.map(({ airDate }) => Number(airDate?.slice(0, 4) ?? 0)));
  const found = (await tvmaze.search(own.name)).filter(
    (show) =>
      show.id !== link.id &&
      normalizeName(show.name) === normalizeName(own.name) &&
      lastYear > 0 &&
      (show.year ?? 0) >= lastYear,
  );
  // Shows of one name are common, such as versions from several countries.
  const all = await Promise.all(found.map(({ id }) => tvmaze.details(id)));
  const last = lastSeason(episodes);
  const fitting = all.flatMap((show) => {
    if (!show || show.language !== own.language || show.country !== own.country) return [];
    const episodeCounts = new Map(
      [...show.episodeCounts].flatMap(([season, count]) =>
        season > 0 ? [[season + last, count] as const] : [],
      ),
    );
    const fits = episodeCounts.size > 0 && episodesFit(later, { episodeCounts }) !== "bad";
    return fits ? [{ show, episodeCounts }] : [];
  });
  const [only] = fitting;
  if (!only || fitting.length > 1) return details;
  const more = only.show.episodes.flatMap((one): EpisodeInfo[] =>
    one.season > 0 ? [{ ...one, season: one.season + last }] : [],
  );
  return {
    ...details,
    episodes: [...episodes, ...more],
    seasons: [...details.seasons, ...only.episodeCounts.keys()],
    episodeCounts: new Map([...details.episodeCounts, ...only.episodeCounts]),
    isEnded: only.show.isEnded ?? false,
  };
}
