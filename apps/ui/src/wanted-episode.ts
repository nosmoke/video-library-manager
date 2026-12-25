/** The episode that the address of a series page names, such as `?season=2&episode=5`. */
import type { CatalogFile, SeriesEpisode } from "@vlm/core";
import { useEffect, useMemo } from "react";
import type { Route } from "./route.ts";

/** By now everything that the page loads has arrived. */
const SETTLED = 5000;
const OWN_MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

export interface Wanted {
  isEpisode: (episode: SeriesEpisode) => boolean;
  isFile: (file: CatalogFile) => boolean;
}

/** Removes the episode from an address, for when a person goes on to something else. */
export function withoutEpisode(query: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(query);
  next.delete("episode");
  next.delete("file");
  return next;
}

/**
 * Tells which episode is wanted, and brings the element with the class `wanted` into view. The page
 * grows while its texts arrive, so it stays there until a person scrolls or presses something.
 */
export function useWantedEpisode({ query }: Route): Wanted {
  const [season, episode, file] = [query.get("season"), query.get("episode"), query.get("file")];
  useEffect(() => {
    if (episode === null && file === null) return;
    const page = document.querySelector("main .title-page");
    if (!page) return;
    let isFocused = false;
    const show = () => {
      const line = page.querySelector<HTMLElement>(".wanted");
      if (!line) return;
      line.scrollIntoView({ block: "center", behavior: "instant" });
      if (isFocused) return;
      isFocused = true;
      // The arrow keys and Enter go on from here.
      line.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true });
    };
    const observer = new ResizeObserver(show);
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of OWN_MOVES) window.removeEventListener(type, stop);
    };
    const timer = setTimeout(stop, SETTLED);
    for (const type of OWN_MOVES) window.addEventListener(type, stop, { passive: true });
    show();
    observer.observe(page);
    return stop;
    // Another season shows another line.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [season, episode, file]);
  return useMemo(
    () => ({
      isEpisode: (one) =>
        file !== null
          ? one.files.some(({ id }) => id === file)
          : String(one.season) === season && String(one.episode) === episode,
      isFile: ({ id }) => id === file,
    }),
    [season, episode, file],
  );
}
