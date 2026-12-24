/**
 * Moves between posters and other choices with the arrow keys, by where they
 * are on screen. Applies inside elements with `data-arrows`, and in an open dialog only if the
 * dialog itself has it.
 */
import { useEffect } from "react";
import { isTyping } from "./actions.ts";

type Direction = "up" | "down" | "left" | "right";
type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

const KEYS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** The space between two ranges, or 0 where they overlap. */
const gap = (from1: number, to1: number, from2: number, to2: number) =>
  Math.max(0, from1 - to2, from2 - to1);

/** The index of the nearest box in a direction, or -1. */
export function nearest(from: Box, boxes: Box[], direction: Direction): number {
  const vertical = direction === "up" || direction === "down";
  let best = -1;
  let bestDistance = Infinity;
  boxes.forEach((box, index) => {
    const ahead = {
      up: from.top - box.bottom,
      down: box.top - from.bottom,
      left: from.left - box.right,
      right: box.left - from.right,
    }[direction];
    if (ahead < -2) return; // borders may touch
    const aside = vertical
      ? gap(from.left, from.right, box.left, box.right)
      : gap(from.top, from.bottom, box.top, box.bottom);
    if (!vertical && aside > 0) return; // left and right stay in the row
    const start = vertical ? Math.abs(from.left - box.left) : Math.abs(from.top - box.top);
    const distance = ahead * 4 + aside * 2 + start / 100;
    if (distance < bestDistance) [best, bestDistance] = [index, distance];
  });
  return best;
}

const CHOICE = ":is(a, button, summary)";

const choices = () => {
  const area = document.querySelector("dialog:modal")
    ? "dialog:modal[data-arrows]"
    : "main [data-arrows]";
  return [...document.querySelectorAll<HTMLElement>(`${area} ${CHOICE}`)];
};

export function focus(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  // The browser reports scrolling a moment later. The grid needs to know now, to have the
  // next row ready when the key is pressed quickly.
  element.closest("main")?.dispatchEvent(new Event("scroll"));
}

const isVisible = (element: HTMLElement) => {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
};

/** Focuses the first poster in view. Returns false if there is none. */
export function focusFirst(): boolean {
  const all = choices();
  const posters = all.filter((element) => element.dataset.target);
  const first = posters.find(isVisible) ?? posters[0] ?? all.find(isVisible);
  if (first) focus(first);
  return Boolean(first);
}

function move(direction: Direction): boolean {
  const active = document.activeElement as HTMLElement | null;
  const all = choices();
  if (all.length === 0) return false;
  const index = active ? all.indexOf(active) : -1;
  if (index === -1) return focusFirst();

  const next = nearest(
    active!.getBoundingClientRect(),
    all.map((element) => element.getBoundingClientRect()),
    direction,
  );
  let found = all[next];
  // At the end of a row of posters, continue in the next one.
  if (!found && active!.dataset.target && active!.closest(".grid"))
    found = { left: all[index - 1], right: all[index + 1], up: undefined, down: undefined }[
      direction
    ];
  if (found) focus(found);
  return Boolean(found);
}

/** Used once, by App. */
export function useArrowKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const direction = KEYS[event.key];
      if (!direction || event.defaultPrevented) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (isTyping(document.activeElement)) return;
      // Where there is nothing to move to, the key scrolls the page as usual.
      if (move(direction)) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
