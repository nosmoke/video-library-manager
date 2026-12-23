/** Puts the files of one series in order, and shows what is missing. */
import { range, type CatalogFile } from "./catalog.ts";
import { isExtra, type EpisodeInfo } from "./format.ts";

export interface SeriesEpisode {
  season: number;
  episode: number;
  /** Null when the episode list does not know it, or was not loaded. */
  info: EpisodeInfo | null;
  /** Every copy. Empty when it is not in the library. */
  files: CatalogFile[];
  extras: CatalogFile[];
}

export interface SeriesSeason {
  season: number;
  episodes: SeriesEpisode[];
  /** Extras about the season as a whole. */
  extras: CatalogFile[];
}

export interface SeriesView {
  /** In order, with the specials (season 0) last. */
  seasons: SeriesSeason[];
  /** Extras about the whole series. */
  extras: CatalogFile[];
  /** Videos of the series whose season or episode is not known. */
  unplaced: CatalogFile[];
}

export function seriesView(files: CatalogFile[], known: EpisodeInfo[] = []): SeriesView {
  const seasons = new Map<
    number,
    { episodes: Map<number, SeriesEpisode>; extras: CatalogFile[] }
  >();
  const view: SeriesView = { seasons: [], extras: [], unplaced: [] };

  const seasonAt = (season: number) => {
    let found = seasons.get(season);
    if (!found) seasons.set(season, (found = { episodes: new Map(), extras: [] }));
    return found;
  };
  const episodeAt = (season: number, episode: number) => {
    const { episodes } = seasonAt(season);
    let found = episodes.get(episode);
    if (!found)
      episodes.set(episode, (found = { season, episode, info: null, files: [], extras: [] }));
    return found;
  };

  for (const info of known) episodeAt(info.season, info.episode).info = info;
  for (const file of files) {
    const { season, episode, episodeEnd } = file;
    if (isExtra(file.role)) {
      if (season === null) view.extras.push(file);
      else if (episode === null) seasonAt(season).extras.push(file);
      else episodeAt(season, episode).extras.push(file);
    } else if (season === null || episode === null) view.unplaced.push(file);
    else
      for (const number of range(episode, episodeEnd ?? episode))
        episodeAt(season, number).files.push(file);
  }

  const place = (season: number) => (season === 0 ? Infinity : season);
  view.seasons = [...seasons]
    .toSorted(([a], [b]) => place(a) - place(b))
    .map(([season, { episodes, extras }]) => ({
      season,
      extras,
      episodes: [...episodes.values()].toSorted((a, b) => a.episode - b.episode),
    }));
  return view;
}
