/** Puts the files of one series in order, and shows what is missing. */
import { range, type CatalogFile } from "./catalog.ts";
import { isExtra, type EpisodeInfo, type YoutubeVideo } from "./format.ts";
import { seasonNumber, setLabel } from "./split-seasons.ts";

export interface SeriesEpisode {
  season: number;
  episode: number;
  /** Null when the episode list does not know it, or was not loaded. */
  info: EpisodeInfo | null;
  /** Every copy. Empty when it is not in the library. */
  files: CatalogFile[];
  extras: CatalogFile[];
  /** In YouTube, when the list is from there. */
  videoId?: string;
}

export interface SeriesSeason {
  season: number;
  /** What the folder calls it, such as "Shorts", when it is no regular season. */
  label: string | null;
  episodes: SeriesEpisode[];
  /** Extras about the season as a whole. */
  extras: CatalogFile[];
}

export interface SeriesView {
  /** In viewing order. Specials (season 0) are last, but a set with a name of its own is first. */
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

  const labelOf = (season: number, episodes: Iterable<SeriesEpisode>): string | null => {
    const labels = new Set(
      [...episodes].flatMap((one) => one.files.map(({ path }) => setLabel(path, season))),
    );
    const [label = null] = labels;
    // Among other specials, it is only a part of them.
    return labels.size === 1 ? label : null;
  };
  const place = ({ season, label }: SeriesSeason) =>
    season === 0 && label === null ? Infinity : seasonNumber(season);
  view.seasons = [...seasons]
    .map(([season, { episodes, extras }]) => ({
      season,
      label: labelOf(season, episodes.values()),
      extras,
      episodes: [...episodes.values()].toSorted((a, b) => a.episode - b.episode),
    }))
    .toSorted((a, b) => place(a) - place(b));
  return view;
}

/**
 * The videos of a web series by the year in which YouTube published them. YouTube has no episode
 * numbers, so `episode` is only a place in this list. Never save it.
 */
export function videosByYear(
  files: CatalogFile[],
  videos: readonly YoutubeVideo[],
  find: (path: string) => YoutubeVideo | null,
): SeriesView & { placeOf: (path: string) => SeriesEpisode | undefined } {
  const view: SeriesView = { seasons: [], extras: [], unplaced: [] };
  const byId = new Map<string, SeriesEpisode>();
  for (const video of videos.toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const season = Number(video.date.slice(0, 4));
    let year = view.seasons.at(-1);
    if (year?.season !== season)
      view.seasons.push((year = { season, label: null, episodes: [], extras: [] }));
    const episode = year.episodes.length + 1;
    const place: SeriesEpisode = {
      season,
      episode,
      info: {
        season, episode, name: video.name, airDate: video.date, overview: null, runtimeMinutes: null,
      },
      files: [],
      extras: [],
      videoId: video.id,
    }; // prettier-ignore
    year.episodes.push(place);
    byId.set(video.id, place);
  }
  const placeOf = (path: string) => byId.get(find(path)?.id ?? "");
  for (const file of files)
    if (isExtra(file.role)) view.extras.push(file);
    else (placeOf(file.path)?.files ?? view.unplaced).push(file);
  return { ...view, placeOf };
}
