/** When the screen saver of the Windows app starts and ends. screen-saver-view.tsx is what it shows. */
import {
  SECTIONS,
  isInShownCategory,
  limitLibrary,
  readCategories,
  releaseGroupOfCover,
  type Catalog,
  type Item,
} from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import type { LibraryIndex } from "./library-index.ts";
import { isPlaying } from "./playback.ts";
import { native } from "./platform.ts";
import type { NamedProfile } from "./profiles.ts";

let isOn = false;
const listeners = new Set<() => void>();

function set(on: boolean): void {
  isOn = on;
  listeners.forEach((listener) => listener());
}

export const startScreenSaver = (): void => set(true);

/** Returns whether it was on. */
export function endScreenSaver(): boolean {
  const wasOn = isOn;
  if (wasOn) set(false);
  return wasOn;
}

export const useScreenSaver = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => isOn,
  );

const LOOK_MS = 30_000;
/** A little longer than between two looks, so that no touch falls between them. */
const UNTOUCHED_SECONDS = 35;

/**
 * Starts the screen saver after this many minutes in which nobody touched this PC and no program
 * played a video. 0 never does. A single question to Windows at the end would not do: after a film
 * that nobody interrupted, the PC was last touched hours ago.
 */
export function useScreenSaverStart(minutes: number): void {
  useEffect(() => {
    if (minutes === 0) return;
    let isGone = false;
    let usedAt = Date.now();
    const look = async () => {
      const isUnused =
        !isOn &&
        !isPlaying() &&
        document.visibilityState === "visible" &&
        (await native.isUnused(UNTOUCHED_SECONDS).catch(() => false));
      if (isGone) return;
      if (!isUnused) usedAt = Date.now();
      else if (Date.now() - usedAt >= minutes * 60_000) startScreenSaver();
    };
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => {
      isGone = true;
      clearInterval(timer);
    };
  }, [minutes]);
}

/** More would only load more pictures. */
const MOST = 60;

/**
 * Titles in the library with a wide picture, in any order. Only what each of these profiles may see:
 * those who are watching, or all of them while nobody is chosen.
 */
export function screenSaverItems(
  /** All of the library, whatever the limits. */
  library: LibraryIndex,
  whole: Catalog,
  profiles: readonly Pick<NamedProfile, "limits" | "hiddenCategories">[],
): Item[] {
  if (profiles.length === 0) return [];
  const views = profiles.map(({ limits, hiddenCategories }) => ({
    titles: limitLibrary(library, limits).titles,
    hidden: readCategories(hiddenCategories),
  }));
  const { movies, series, "web-series": webSeries } = SECTIONS;
  return whole.items
    .filter(
      (item) =>
        item.owned &&
        item.artPath !== null &&
        releaseGroupOfCover(item.artPath) === null &&
        (movies(item) || series(item) || webSeries(item)) &&
        views.every(
          ({ titles, hidden }) => titles.has(item.target.id) && isInShownCategory(item, hidden),
        ),
    )
    .map((item) => ({ item, order: Math.random() }))
    .toSorted((a, b) => a.order - b.order)
    .slice(0, MOST)
    .map(({ item }) => item);
}
