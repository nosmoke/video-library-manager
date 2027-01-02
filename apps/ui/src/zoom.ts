/**
 * The way between a poster and the full window: the artwork shrinks into its poster on the wall, or
 * a poster grows into the artwork. The browser keeps a picture of the old page and moves from it to
 * the new one, so that both can be ordinary pages. Without that ability, or when a person wants no
 * motion, the new page just appears.
 */
import { targetKey } from "@vlm/core";
import { flushSync } from "react-dom";
import { parseRoute } from "./route.ts";

/** Matches when a person wants no motion. */
export const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
/** The same as in styles.css. */
const DURATION = 620;
const EASING = "cubic-bezier(0.76, 0, 0.24, 1)";
/** How long the next page takes to appear over the same artwork, which moves only after that. */
const DISSOLVE = 220;
/** The wall comes no closer than this, or its posters turn into a blur. */
const CLOSEST = 6;

/** The part of a page that shows the artwork of one title, with its key in `data-art`. */
const artwork = () => document.querySelector<HTMLElement>("main [data-art]");
/** What is written over the artwork. */
const words = () => document.querySelector<HTMLElement>("main .art-words");

/** The poster of a title, when it is on screen. On a wall it can be in a stack, marked as `here`. */
function posterOf(key: string | null): HTMLElement | null {
  const card =
    (key && document.querySelector(`main .card[data-target="${CSS.escape(key)}"]`)) ||
    document.querySelector("main .wall .here .card");
  const poster = card?.querySelector<HTMLElement>(".poster");
  const box = poster?.getBoundingClientRect();
  return box && box.bottom > 0 && box.top < window.innerHeight ? poster! : null;
}

/**
 * From one page to another with the same wide picture. Two copies of it at different sizes would be
 * seen as two, so the one of the new page starts exactly where the old one was. Once it covers the
 * old one, it moves to its own place.
 */
function moveArt(art: HTMLElement, from: DOMRect): void {
  const place = art.parentElement!.getBoundingClientRect();
  const to = art.getBoundingClientRect();
  const at = ({ left, top, width, height }: DOMRect) => ({
    left: `${left - place.left}px`,
    top: `${top - place.top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
  art.animate([at(from), at(to)], {
    duration: DURATION - DISSOLVE,
    delay: DISSOLVE,
    easing: EASING,
    fill: "backwards",
  });
  // The old words are gone before the new ones come.
  for (const part of words()?.children ?? [])
    part.animate({ opacity: [0, 1] }, { duration: 240, delay: DISSOLVE - 60, fill: "backwards" });
}

let expected: string | null = null;
/** Says which title the next page shows, where its address does not. */
export function expectTitle(key: string | null): void {
  expected = key;
}

/** The poster that is about to fill the window, or null when the next page is something else. */
function posterFor(address: string): HTMLElement | null {
  const { page, id } = parseRoute(new URL(address).hash);
  const isTitle = id !== null && (page === "title" || page === "file");
  if (isTitle) return posterOf(targetKey({ type: page, id }));
  return document.querySelector("main .wall") ? posterOf(expected) : null;
}

/** Shows the page of a new address with `update`, and moves to it from the one on screen. */
export function zoom(update: () => void, address: string): void {
  const oldArt = artwork();
  const oldPoster = oldArt ? null : posterFor(address);
  expected = null;
  const old = oldArt ?? oldPoster;
  // The menu moves out of the way by itself, and the artwork would lie over it.
  const isCovered = document.querySelector(".menu") !== null;
  if (
    !old ||
    isCovered ||
    calm.matches ||
    !("startViewTransition" in document) ||
    document.hidden
  ) {
    update();
    return;
  }

  let named: HTMLElement[] = [];
  const name = (element: HTMLElement | null, as: string) => {
    if (!element) return;
    element.style.viewTransitionName = as;
    named.push(element);
  };
  const forget = () => {
    for (const element of named) element.style.viewTransitionName = "";
    named = [];
  };
  const root = document.documentElement;
  let way: "in" | "out" | "stay" | "same" | null = null;
  let place = oldPoster?.getBoundingClientRect();
  const oldBox = old.getBoundingClientRect();
  name(old, "art");
  if (oldArt) name(words(), "words");

  const transition = document.startViewTransition(() => {
    forget();
    flushSync(update);
    const art = artwork();
    if (art) {
      if (oldPoster) way = "in";
      else if (art.dataset.art === oldArt!.dataset.art)
        way = art.matches(".art") && oldArt!.matches(".art") ? "same" : "stay";
      if (way === "same") {
        name(document.querySelector(".shell"), "page");
        moveArt(art, oldBox);
      } else if (way) {
        name(art, "art");
        name(words(), "words");
      }
    } else if (oldArt) {
      const poster = posterOf(oldArt.dataset.art ?? null);
      place = poster?.getBoundingClientRect();
      if (poster) way = "out";
      name(poster, "art");
    }
    root.dataset.zoom = way ?? "";
    if (place)
      root.style.setProperty(
        "--zoom-at",
        `${place.left + place.width / 2}px ${place.top + place.height / 2}px`,
      );
    // Two pages that do not show the same thing simply change.
    if (!way) transition.skipTransition();
  });
  transition.ready.then(
    () => {
      if (!place || (way !== "in" && way !== "out")) return;
      const { clientWidth, clientHeight } = root;
      const scale = Math.min(
        CLOSEST,
        (clientWidth / place.width) * 0.8,
        (clientHeight / place.height) * 1.2,
      );
      const steps = [{ transform: "none" }, { transform: `scale(${scale})` }];
      root.animate(way === "in" ? steps : steps.toReversed(), {
        duration: DURATION,
        easing: EASING,
        fill: "both",
        pseudoElement: `::view-transition-${way === "in" ? "old" : "new"}(root)`,
      });
    },
    () => {}, // it was skipped
  );
  void transition.finished.finally(() => {
    forget();
    delete root.dataset.zoom;
  });
}
