/**
 * Moves between everything that can be pressed or filled in with the arrow keys, by where it is on
 * screen: on the page, in the bar above it, or in the open dialog. Front row has its own keys, and
 * leaves these to the buttons beside the artwork.
 */
import { useEffect } from "react";
import { isTyping } from "./actions.ts";
import { clickFor } from "./move-sound.ts";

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

/** What is not straight above or below counts as this much further at most, so no line is skipped. */
const MOST_ASIDE = 240;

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
    const distance = ahead * 4 + Math.min(aside * 2, MOST_ASIDE) + start / 100;
    if (distance < bestDistance) [best, bestDistance] = [index, distance];
  });
  return best;
}

/** These stay in place while the rest scrolls under them. */
const BARS = ".wall-bar, .choosing, .dialog-buttons";

function choicesIn(area: Element | null): HTMLElement[] {
  const all = area?.querySelectorAll<HTMLElement>(
    "a[href], button, summary, input, select, textarea",
  );
  return [...(all ?? [])].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled") &&
      !element.closest("[inert]") &&
      // It lies behind or beside the other buttons, and would be in the way. Tab goes to it.
      !element.matches(".open-picture") &&
      element.checkVisibility({ visibilityProperty: true }),
  );
}

/**
 * The first line of a link that goes on in the next one. The poster under the mouse is drawn larger
 * and over its neighbors, so it counts with its own size, or the keys would pass it by.
 */
function boxOf(element: HTMLElement): DOMRect {
  const box = element.getClientRects()[0] ?? element.getBoundingClientRect();
  const scale = parseFloat(getComputedStyle(element).scale);
  if (!(scale > 0) || scale === 1) return box;
  const [width, height] = [box.width / scale, box.height / scale];
  return new DOMRect(
    box.x + (box.width - width) / 2,
    box.y + (box.height - height) / 2,
    width,
    height,
  );
}

/** Scrolls on if a bar lies over the element. */
function uncover(element: HTMLElement): void {
  if (element.matches(`:is(${BARS}) *`)) return;
  const area = element.closest<HTMLElement>("dialog, main");
  const { top, bottom } = element.getBoundingClientRect();
  for (const bar of area?.querySelectorAll(BARS) ?? []) {
    const box = bar.getBoundingClientRect();
    if (box.height === 0 || box.top >= bottom || box.bottom <= top) continue;
    const isAbove = box.top + box.bottom < top + bottom;
    area!.scrollBy({
      top: isAbove ? top - box.bottom - 12 : bottom - box.top + 12,
      behavior: "instant",
    });
  }
}

const openDialog = () => [...document.querySelectorAll("dialog:modal")].at(-1) ?? null;

export function focus(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  // All of an episode or a file, and not only its button.
  const line = element.closest("li");
  if (line && line.offsetHeight < window.innerHeight / 2) line.scrollIntoView({ block: "nearest" });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  uncover(element);
  // The browser reports scrolling a moment later. The grid needs to know now, to have the
  // next row ready when the key is pressed quickly.
  element.closest("main")?.dispatchEvent(new Event("scroll"));
}

const isVisible = (element: HTMLElement) => {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
};

/** Focuses the first episode that a search found, or the first poster in view, or the first button of a page without. Returns false if there is none. */
export function focusFirst(): boolean {
  const all = choicesIn(openDialog() ?? document.querySelector("main"));
  const posters = all.filter((element) =>
    element.matches(".episode-results.best a, .grid [data-target]"),
  );
  const first = posters.find(isVisible) ?? posters[0] ?? all.find(isVisible);
  if (first) focus(first);
  return Boolean(first);
}

/**
 * From outside, a list of episodes is entered at the first button of an episode, which is Play. The
 * buttons above the list are wherever they fit, and the keys would go on down the favorites. Within
 * the list they stay in their column.
 */
function entrance(from: Element, to: HTMLElement, among: HTMLElement[]): HTMLElement {
  const list = to.closest(".episodes");
  const buttons = to.closest(".file-actions");
  if (!list || !buttons || list.contains(from)) return to;
  return among.find((element) => buttons.contains(element)) ?? to;
}

function move(direction: Direction): boolean {
  const active = document.activeElement as HTMLElement | null;
  const main = document.querySelector("main");
  const dialog = openDialog();
  const topBar = dialog ? null : document.querySelector(".top-bar");
  const from = active && boxOf(active);
  const find = (among: HTMLElement[]) => among[nearest(from!, among.map(boxOf), direction)];
  const goTo = (found: HTMLElement | undefined) => {
    if (found) focus(found);
    return Boolean(found);
  };

  if (active && topBar?.contains(active)) {
    if (direction === "down") return focusFirst();
    return goTo(find(choicesIn(topBar)));
  }
  const all = choicesIn(dialog ?? main);
  const index = active ? all.indexOf(active) : -1;
  if (index === -1) return focusFirst();

  const isInBar = active!.matches(`:is(${BARS}) *`);
  const [bars, others] = [true, false].map((wanted) =>
    all.filter((element) => element.matches(`:is(${BARS}) *`) === wanted),
  ) as [HTMLElement[], HTMLElement[]];

  if (isInBar) {
    const found = find(bars) ?? find(others.filter(isVisible));
    if (found || direction !== "up") return goTo(found);
    return goTo(find(choicesIn(topBar)));
  }
  // After scrolling away from it with the wheel, the keys go on from what is in view.
  if (!isVisible(active!) && (direction === "up" || direction === "down")) {
    const inView = others.filter(isVisible);
    return goTo(direction === "down" ? inView[0] : inView.at(-1));
  }
  const nearestOne = find(others);
  const isVertical = direction === "up" || direction === "down";
  const found = nearestOne && isVertical ? entrance(active!, nearestOne, others) : nearestOne;
  if (found) {
    const to = boxOf(found);
    const space = gap(from!.top, from!.bottom, to.top, to.bottom);
    // Scrolls through a long text instead of jumping over it.
    if (space > window.innerHeight / 2 && !isVisible(found)) return false;
    return goTo(found);
  }
  // At the end of a row of posters, continue in the next one.
  if (active!.matches(".grid [data-target]") && (direction === "left" || direction === "right"))
    return goTo(all[index + (direction === "left" ? -1 : 1)]);
  if (direction !== "up") return goTo(find(bars));
  return goTo(find(bars) ?? (main && main.scrollTop > 0 ? undefined : find(choicesIn(topBar))));
}

/** Whether a field needs this key itself. */
function isOwnKey(element: Element | null, direction: Direction): boolean {
  if (element instanceof HTMLSelectElement) return false; // Enter opens it
  const isSideways = direction === "left" || direction === "right";
  if (element instanceof HTMLInputElement && element.type === "radio") return isSideways;
  if (element instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = element;
    return isSideways || (direction === "up" ? selectionStart > 0 : selectionEnd < value.length);
  }
  return isTyping(element) && isSideways && (element as HTMLInputElement).value !== "";
}

/** Used once, by App. */
export function useArrowKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const active = document.activeElement;
      if (event.key === "Enter" && active instanceof HTMLSelectElement) {
        event.preventDefault();
        active.showPicker();
        return;
      }
      const direction = KEYS[event.key];
      if (!direction || isOwnKey(active, direction)) return;
      // Where there is nothing to move to, the key scrolls the page as usual. In a field it would
      // change the value.
      const hasMoved = move(direction);
      if (hasMoved) clickFor(event);
      if (hasMoved || active instanceof HTMLSelectElement || isTyping(active))
        event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
