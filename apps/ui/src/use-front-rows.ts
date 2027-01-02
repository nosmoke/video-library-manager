/** The rows of the profile that is watching. */
import { targetKey, type Item, type ItemTarget } from "@vlm/core";
import { useMemo } from "react";
import { useShownCatalog } from "./catalog.ts";
import { CONTINUE_ROW, type FrontRowOf } from "./front-rows.ts";
import { useLibrary } from "./library-index.ts";
import { useJustOut } from "./releases.tsx";
import { recommended, watchAgain } from "./suggestions.ts";
import {
  continueWatching,
  describeStop,
  episodeLabel,
  isNextStopped,
  lateLabel,
  partLabel,
  resumeWatching,
  useWatching,
  type Stopped,
} from "./watching.ts";

export function usePersonalRows(): FrontRowOf[] {
  const library = useLibrary();
  const shown = useShownCatalog();
  const { items: marks, whole, hidden, ready } = useWatching();
  const releases = useJustOut();
  const withDiscs = !hidden.has("discs");
  const suggested = useMemo(() => {
    const row = (id: string, name: string, found: ReturnType<typeof watchAgain>): FrontRowOf => ({
      id,
      name,
      items: found.map(({ item }) => item),
      notes: new Map(found.map(({ item, note }) => [item.key, [note]])),
    });
    // Until all marks are there, it would suggest what was watched.
    if (!ready) return [];
    return [
      row("recommended", "Recommendations", recommended(library, marks, shown, withDiscs)),
      row("again", "Watch again", watchAgain(library, marks, shown, whole, withDiscs)),
    ];
  }, [library, marks, shown, whole, withDiscs, ready]);
  return useMemo(() => {
    const { byKey } = shown;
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
    const stopped = resumeWatching(library, marks);
    const stoppedBy = new Map(stopped.map((one) => [targetKey(one.target), one]));
    const isSeries = ({ file }: Stopped) => file.type === "episode";
    return [
      row(
        "resume",
        "Resume watching",
        stopped.map((one) => ({
          target: one.target,
          notes: [
            ...(isSeries(one) ? [partLabel(library, one.file)] : []),
            `Stopped at ${describeStop(one.stop)}`,
          ],
        })),
      ),
      row(
        CONTINUE_ROW,
        "Continue watching",
        continueWatching(library, marks, whole)
          .filter(
            ({ target, next }) =>
              (next !== null || !hidden.has("discs")) &&
              !isNextStopped(next && { file: next }, stoppedBy.get(targetKey(target)) ?? null),
          )
          .map(({ target, next, onDisc, why, late }) => {
            const part = next ? partLabel(library, next) : `${episodeLabel(onDisc)} on disc`;
            return {
              target,
              notes: [
                ...(why === "late" ? [] : [`${why === "new" ? "New episode" : "Next"}: ${part}`]),
                ...(late.length > 0 ? [`Now in your library: ${lateLabel(late)}`] : []),
              ],
            };
          }),
      ),
      row(
        "releases",
        "Just out and coming up",
        (hidden.has("missing") ? [] : releases).filter(
          ({ target }) => marks.get(targetKey(target))?.notFollowingAt == null,
        ),
      ),
      ...suggested,
      row("favorites", "Favorites", favorites),
    ];
  }, [library, shown, marks, whole, hidden, releases, suggested]);
}
