/**
 * Replaces the list of episodes of a series by that of another source, which may number them in
 * another way. Every video and every watched mark must stay with its episode. When that is not
 * certain for one of them, the series keeps its list.
 */
import { isExtra, type EpisodeInfo, type VideoFile } from "../format.ts";
import { episodeKey } from "../releases.ts";
import { episodesOf, type EpisodeNumber } from "../viewing.ts";
import { watchKey } from "../ids.ts";
import { isSplitSeason } from "../split-seasons.ts";
import {
  episodeByTitle,
  isTelling,
  sharedEndings,
  showsFrom,
  titleKeys,
} from "./episode-titles.ts";
import { placesByName } from "./episodes-by-name.ts";
import { parseEpisode } from "./names.ts";

export type SeriesFile = { id: string } & Pick<
  VideoFile,
  "path" | "role" | "season" | "episode" | "episodeEnd" | "identifiedBy" | "status"
>;
export type Place = Pick<VideoFile, "season" | "episode" | "episodeEnd">;

export interface ListSwitch {
  /** Only the videos whose place changes. */
  places: ReadonlyMap<string, Place>;
  /** The new key of a mark in `watched` or `stopped`. */
  keyOf: (key: string) => string;
  /** The keys of the new episodes of each video whose place changes, if it was watched. */
  marksFor: ReadonlyMap<string, readonly string[]>;
}

/** Which episode of the new list each one of the old list is. Those that are not certain are left out. */
function translation(
  old: readonly EpisodeInfo[],
  fresh: readonly EpisodeInfo[],
  shows: string[],
): Map<string, EpisodeNumber> {
  const found = new Map<string, EpisodeNumber>();
  const taken = new Set<string>();
  const nameOf = (form: "exact" | "loose") => (one: EpisodeInfo) => {
    const key = one.name && titleKeys(one.name, shows)[form];
    return key && isTelling(key) ? key : null;
  };
  // The date alone is enough only where nothing else came out on that day.
  for (const keyOf of [nameOf("exact"), nameOf("loose"), (one: EpisodeInfo) => one.airDate]) {
    const [before, after] = [old, fresh].map((episodes) => {
      const byKey = new Map<string, EpisodeInfo[]>();
      for (const one of episodes) {
        const key = keyOf(one);
        if (key) byKey.set(key, [...(byKey.get(key) ?? []), one]);
      }
      return byKey;
    }) as [Map<string, EpisodeInfo[]>, Map<string, EpisodeInfo[]>];
    for (const [key, [one, ...more]] of before) {
      const [other, ...others] = after.get(key) ?? [];
      if (!one || !other || more.length + others.length > 0) continue;
      if (found.has(episodeKey(one)) || taken.has(episodeKey(other))) continue;
      found.set(episodeKey(one), { season: other.season, episode: other.episode });
      taken.add(episodeKey(other));
    }
  }
  // Without a title in one of the lists, the same number is the same episode unless the dates differ.
  const byNumber = new Map(fresh.map((one) => [episodeKey(one), one]));
  for (const one of old) {
    const key = episodeKey(one);
    const same = byNumber.get(key);
    if (!same || found.has(key) || taken.has(key)) continue;
    if (nameOf("exact")(one) && nameOf("exact")(same)) continue;
    if (one.airDate && same.airDate && one.airDate !== same.airDate) continue;
    found.set(key, { season: one.season, episode: one.episode });
    taken.add(key);
  }
  return found;
}

const EPISODE_KEY = /^s(\d+)e(\d+)$/;

/** Null when a video or a mark has no certain place in the new list. */
export function switchList({
  names,
  files,
  marks,
  old,
  fresh,
}: {
  names: (string | null | undefined)[];
  /** All videos of the series, also its extras and those that are missing. */
  files: readonly SeriesFile[];
  /** The keys of everything that is marked on the series, in all profiles. */
  marks: Iterable<string>;
  old: readonly EpisodeInfo[];
  fresh: EpisodeInfo[];
}): ListSwitch | null {
  const known = new Set(old.map(episodeKey));
  const translated = translation(old, fresh, showsFrom(names));
  /** What neither list explains, such as a number from a file name, stays as it is. */
  const move = (number: EpisodeNumber): EpisodeNumber | null =>
    translated.get(episodeKey(number)) ?? (known.has(episodeKey(number)) ? null : number);

  const moved = new Map<string, string>();
  /** False when the episode has no place, or when another one has taken it. */
  const use = (number: EpisodeNumber): boolean => {
    const next = move(number);
    if (!next) return false;
    moved.set(episodeKey(number), episodeKey(next));
    return true;
  };
  const keys = new Map<string, string>();
  for (const key of marks) {
    const match = EPISODE_KEY.exec(key);
    if (!match) continue;
    const number = { season: Number(match[1]), episode: Number(match[2]) };
    if (!use(number)) return null;
    keys.set(key, watchKey({ type: "episode", ...move(number)! }));
  }

  const endings = sharedEndings(
    files.map(({ path }) => path),
    names,
  );
  const seasonOf = (season: number): number | null => {
    const seasons = new Set(
      old.flatMap((one) =>
        one.season === season ? (translated.get(episodeKey(one))?.season ?? []) : [],
      ),
    );
    if (seasons.size > 1) return null;
    return [...seasons][0] ?? season;
  };

  const named = placesByName(
    names,
    fresh,
    files.filter((file) => !isExtra(file.role)),
  );
  const places = new Map<string, Place>();
  const marksFor = new Map<string, readonly string[]>();
  for (const file of files) {
    const { season, episode, episodeEnd } = file;
    const isMain = !isExtra(file.role);
    const inName = parseEpisode(file.path);
    let next: Place;
    if (season === null || episode === null) {
      const byTitle =
        isMain && !inName && file.identifiedBy !== "user"
          ? episodeByTitle(file.path, names, fresh, file, endings)
          : null;
      const kept = season === null ? null : seasonOf(season);
      if (!byTitle && season !== null && kept === null) return null;
      next = byTitle ? { ...byTitle, episodeEnd: null } : { season: kept, episode, episodeEnd };
    } else {
      const numbers = isMain ? episodesOf(file) : [{ season, episode }];
      if (!numbers.every(use)) return null;
      const [first, ...rest] = numbers.map((number) => move(number)!);
      const isRun = rest.every(
        (one, i) => one.season === first!.season && one.episode === first!.episode + i + 1,
      );
      if (!isRun) return null;
      next = {
        ...first!,
        episodeEnd: episodeEnd === null ? null : first!.episode + Math.max(0, episodeEnd - episode),
      };
      // The number in the file name follows the old list, unless the name of the episode agrees.
      const isNamed = inName?.season === season && inName.episode === episode;
      const byName = named.get(file.id);
      const isRight = byName?.season === next.season && byName.episode === next.episode;
      if (isNamed && !isRight && (next.season !== season || next.episode !== episode)) return null;
    }
    if (next.season === season && next.episode === episode && next.episodeEnd === episodeEnd)
      continue;
    places.set(file.id, next);
    if (isMain)
      marksFor.set(
        file.id,
        episodesOf({ ...file, ...next }).map((number) => watchKey({ type: "episode", ...number })),
      );
  }
  // Two episodes must not become one.
  if (new Set(moved.values()).size < moved.size) return null;
  return { places, keyOf: (key) => keys.get(key) ?? key, marksFor };
}

/** The videos that a list of episodes does not explain. */
export function notInList<T extends Pick<VideoFile, "role" | "season" | "episode" | "episodeEnd">>(
  files: readonly T[],
  episodes: Iterable<EpisodeNumber>,
): T[] {
  const known = new Set([...episodes].map(episodeKey));
  return files.filter((file) => {
    if (isExtra(file.role)) return false;
    // The list in short has no specials, and every source numbers them differently.
    if (file.season !== null && file.episode !== null)
      if (file.season === 0 || isSplitSeason(file.season)) return false;
    const numbers = episodesOf(file);
    return numbers.length === 0 || !numbers.every((number) => known.has(episodeKey(number)));
  });
}
