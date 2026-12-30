/** What takes long in a large library: comparing the names of videos with those of episodes. */
import {
  episodeByTitle,
  hasTitleFrom,
  placesByName,
  placesOfExtras,
  sharedEndings,
} from "@vlm/core";

export const nameWork = {
  placesByName,
  placesOfExtras,
  hasTitleFrom,
  /** How many of these videos have the title of an episode in each of the lists. */
  countTitles(
    names: Parameters<typeof episodeByTitle>[1],
    lists: Parameters<typeof episodeByTitle>[2][],
    paths: string[],
  ): number[] {
    const endings = sharedEndings(paths, names);
    return lists.map(
      (list) => paths.filter((path) => episodeByTitle(path, names, list, {}, endings)).length,
    );
  },
};

export type NameWork = typeof nameWork;
export interface Question {
  id: number;
  work: keyof NameWork;
  input: unknown[];
}
export type Reply = { id: number; result: unknown } | { id: number; error: string };
