/** Finds episodes by their name, so that a search can lead straight to one. */
import { alphabetical, type Catalog, type Item } from "./catalog.ts";
import { readEpisodeNames } from "./episode-names.ts";
import { isExtra } from "./format.ts";
import { RELEASE, isTelling } from "./identify/episode-titles.ts";
import {
  episodeNumbersIn,
  nameFromPath,
  normalizeName,
  splitPath,
  textAfterNumbers,
} from "./identify/names.ts";
import { episodeKey } from "./releases.ts";
import { searchable } from "./search.ts";
import { seasonNumber, seasonOfFolder } from "./split-seasons.ts";
import { videoName } from "./video-names.ts";
import { episodesOf } from "./viewing.ts";

export interface FoundEpisode {
  /** Different for each. */
  key: string;
  /** Its series. */
  item: Item;
  /** Null when its number is not known, and then there is a file. */
  season: number | null;
  episode: number | null;
  /** The first of its files. Null when it is only on a disc. */
  fileId: string | null;
  name: string;
}

interface EpisodeText extends FoundEpisode {
  /** The name as `searchable` writes it, with a space in front, so every word starts with one. */
  names: string;
  /** The names of its files in the same way. */
  files: string;
}

interface SeriesText {
  /** The names of the series. */
  about: string;
  episodes: EpisodeText[];
}

const texts = new WeakMap<Item, SeriesText>();

/** "0x1", which is too short to be read as an episode without the folder. */
const SHORT_NUMBER = /(?<![a-z0-9.])(\d{1,2})x(\d)(?![a-z0-9])/i;

/** "Show.S01E02.The.Mill.1080p.mkv" is "The Mill". "" when there is only a number. */
function nameInFile(path: string, episode: number, seriesNames: readonly string[]): string {
  const whole = nameFromPath(path).replace(RELEASE, "");
  const short = SHORT_NUMBER.exec(whole);
  // The folder and the episode agree, so it is no name such as "2x4".
  const isNumber =
    short !== null &&
    Number(short[2]) === episode &&
    seasonOfFolder(splitPath(path).folders.at(-1) ?? "")?.season === Number(short[1]);
  const match = episodeNumbersIn(path, whole) ?? (isNumber ? short : null);
  if (!match) return videoName(path, seriesNames).replace(RELEASE, "");
  const rest = textAfterNumbers(whole, match);
  return rest.replace(/^[\s\-–—:._]+/u, "").trim();
}

/** The name to show for an episode: from its list, or else from its file, or else its number. */
export function episodeName(
  listed: string | null | undefined,
  episode: number,
  path: string | undefined,
  seriesNames: readonly string[],
): string {
  const says = (name: string) => {
    const key = normalizeName(name).replaceAll(" ", "");
    // "e1.mkv" and "Ep. 1.mkv" have only a number too.
    return isTelling(key) && !/^(?:e|ep)\d+$/.test(key);
  };
  if (listed && says(listed)) return listed;
  const inFile = path === undefined ? "" : nameInFile(path, episode, seriesNames);
  return says(inFile) ? inFile : (listed ?? `Episode ${episode}`);
}

/** Only what is in the library: as a file, or on a disc. */
function textOf(item: Item, catalog: Catalog): SeriesText {
  const known = texts.get(item);
  if (known) return known;
  const seriesNames = [item.name, ...item.otherNames];
  const listed = readEpisodeNames(item.episodeNames);
  const episodes = new Map<string, EpisodeText>();
  const add = (
    key: string,
    place: Pick<FoundEpisode, "season" | "episode" | "fileId">,
    name: string,
  ) => {
    const names = ` ${searchable(name)}`;
    const made = { ...place, key: `${item.key} ${key}`, item, name, names, files: "" };
    episodes.set(key, made);
    return made;
  };
  for (const file of catalog.filesOf.get(item.target.id) ?? []) {
    if (isExtra(file.role)) continue;
    const fileText = ` ${searchable(nameFromPath(file.path).replace(RELEASE, ""))}`;
    const numbers = episodesOf(file);
    if (numbers.length === 0) {
      const place = { season: null, episode: null, fileId: file.id };
      add(file.id, place, videoName(file.path, seriesNames)).files = fileText;
    }
    for (const number of numbers) {
      const key = episodeKey(number);
      const one =
        episodes.get(key) ??
        add(
          key,
          { ...number, fileId: file.id },
          episodeName(listed.get(key)?.name, number.episode, file.path, seriesNames),
        );
      one.files += fileText;
    }
  }
  for (const [key, { season, episode, name }] of listed)
    if (item.physical?.seasons.includes(season) && !episodes.has(key))
      add(key, { season, episode, fileId: null }, name);
  // Specials come last, as on the page of the series.
  const place = ({ season }: EpisodeText) =>
    season ? seasonNumber(season) : season === 0 ? 1e6 : 1e7;
  const text = {
    about: ` ${seriesNames.map(searchable).join(" ")}`,
    episodes: [...episodes.values()].toSorted(
      (a, b) =>
        place(a) - place(b) ||
        (a.episode ?? 0) - (b.episode ?? 0) ||
        alphabetical.compare(a.name, b.name),
    ),
  };
  texts.set(item, text);
  return text;
}

/** Higher is better, and 0 is no match. */
function score(
  { names, files }: EpisodeText,
  whole: string,
  words: readonly string[],
  /** The words that are not in the name of the series. */
  own: readonly string[],
): number {
  if (names === ` ${whole}`) return 7;
  if (names.startsWith(` ${whole}`)) return 6;
  if (names.includes(` ${whole}`)) return 5;
  if (words.every((word) => names.includes(` ${word}`))) return 4;
  // "lantern mill" is a series and its episode. The series alone does not find all its episodes.
  if (own.length > 0) {
    if (own.every((word) => names.includes(` ${word}`))) return 3;
    if (own.every((word) => names.includes(` ${word}`) || files.includes(` ${word}`))) return 2;
  }
  // The middle of a word, and "sunflower" for "Sun Flower".
  const joined = whole.replaceAll(" ", "");
  return joined.length > 3 && names.replaceAll(" ", "").includes(joined) ? 1 : 0;
}

/** A single letter would find almost everything. */
const LEAST_LETTERS = 2;

/** Those of one series, in order. `whole` is as `searchable` writes it, and `words` are its parts. */
export function episodesIn(
  item: Item,
  catalog: Catalog,
  whole: string,
  words: readonly string[],
): { episode: EpisodeText; score: number }[] {
  if (item.kind !== "series" || whole.length < LEAST_LETTERS) return [];
  const { about, episodes } = textOf(item, catalog);
  const own = words.filter((word) => !about.includes(` ${word}`));
  return episodes.flatMap((episode) => {
    const points = score(episode, whole, words, own);
    return points > 0 ? [{ episode, score: points }] : [];
  });
}

/** The episodes of these series that a search finds, the best matches first. */
export function searchEpisodes(
  catalog: Catalog,
  query: string,
  among: readonly Item[] = catalog.items,
): FoundEpisode[] {
  const whole = searchable(query);
  const words = whole.split(" ");
  return among
    .flatMap((item) => episodesIn(item, catalog, whole, words))
    .toSorted((a, b) => b.score - a.score)
    .map(({ episode: { names: _names, files: _files, ...episode } }) => episode);
}
