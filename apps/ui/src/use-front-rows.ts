/** The rows of the profile that is watching. */
import { targetKey, type Item, type ItemTarget } from "@vlm/core";
import { useMemo } from "react";
import { useCatalog } from "./catalog.ts";
import type { FrontRowOf } from "./front-rows.ts";
import { useLibrary } from "./library-index.ts";
import { useJustOut } from "./releases.tsx";
import { continueWatching, episodeLabel, useWatching } from "./watching.ts";

export function usePersonalRows(): FrontRowOf[] {
  const library = useLibrary();
  const { byKey } = useCatalog();
  const { items: marks } = useWatching();
  const releases = useJustOut();
  return useMemo(() => {
    const row = (id: string, name: string, found: { target: ItemTarget; notes?: string[] }[]) => {
      const notes = new Map<string, string[]>();
      const items = found.flatMap(({ target, notes: own }): Item[] => {
        const item = byKey.get(targetKey(target));
        if (item && own) notes.set(item.key, own);
        return item ? [item] : [];
      });
      return { id, name, items, notes };
    };
    const favorites = [...marks]
      .filter(([, { favoriteAt }]) => favoriteAt != null)
      .toSorted(([, a], [, b]) => b.favoriteAt! - a.favoriteAt!)
      .flatMap(([key]) => byKey.get(key) ?? []);
    return [
      row(
        "continue",
        "Continue watching",
        continueWatching(library, marks).map(({ target, next }) => ({
          target,
          notes: [`Next: ${episodeLabel(next.episode)}`],
        })),
      ),
      row("releases", "Just out and coming up", releases),
      row("favorites", "Favorites", favorites),
    ];
  }, [library, byKey, marks, releases]);
}
