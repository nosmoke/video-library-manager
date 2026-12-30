/**
 * Finds episodes that were taken for extras. The name of an episode can sound like one, such as
 * "Meet the Animal Hospital", and nobody knew then that the list has it.
 */
import type { FileEntry } from "../compact-index.ts";
import { isExtra, type EpisodeInfo } from "../format.ts";
import { episodeKey } from "../releases.ts";
import { episodesOf } from "../viewing.ts";
import { LEADING_NUMBER, RELEASE, SEASON_FOLDER, isTelling, showsFrom, titleKeys } from "./episode-titles.ts"; // prettier-ignore
import type { NamedPlace } from "./episodes-by-name.ts";
import { saysExtra, splitPath } from "./names.ts";

/** Whether the list of episodes may know better. Not when the name or a folder says that it is an extra. */
export function mayBeEpisode({ path, role }: Pick<FileEntry, "path" | "role">): boolean {
  if (!isExtra(role) || role === "trailer") return false;
  const { folders, stem } = splitPath(path);
  return ![...folders, stem].some(saysExtra);
}

/**
 * The places of extras whose whole name is that of one episode, by ID. Nothing else in the name may
 * differ, no video of the series may be that episode already, and a folder of another season
 * speaks against it. Specials are left out, because lists have real extras among them.
 */
export function placesOfExtras(
  names: readonly (string | null | undefined)[],
  episodes: readonly EpisodeInfo[],
  extras: readonly { id: string; path: string }[],
  /** The other videos of the series. */
  videos: readonly Pick<FileEntry, "role" | "season" | "episode" | "episodeEnd">[],
): Map<string, NamedPlace> {
  const shows = showsFrom(names);
  const keyOf = (name: string) => titleKeys(name, shows).exact;
  const byName = new Map<string, EpisodeInfo[]>();
  for (const one of episodes) {
    const key = keyOf(one.name ?? "");
    if (isTelling(key)) byName.set(key, [...(byName.get(key) ?? []), one]);
  }
  const taken = new Set(videos.flatMap(episodesOf).map(episodeKey));
  const places = new Map<string, NamedPlace>();
  for (const { id, path } of extras) {
    const { folders, stem } = splitPath(path);
    const title = stem.replace(RELEASE, "");
    const same =
      byName.get(keyOf(title)) ?? byName.get(keyOf(title.replace(LEADING_NUMBER, ""))) ?? [];
    const [one] = same;
    if (!one || same.length > 1 || one.season === 0 || taken.has(episodeKey(one))) continue;
    const inFolder = SEASON_FOLDER.exec(folders.at(-1)?.trim() ?? "")?.[1];
    if (inFolder !== undefined && Number(inFolder) !== one.season) continue;
    places.set(id, { season: one.season, episode: one.episode, episodeEnd: null, reason: null });
  }
  return places;
}
