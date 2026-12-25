/**
 * A grid of posters that draws only the rows near the screen, so that it stays
 * quick with thousands of titles.
 */
import type { Shown } from "@vlm/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { focus } from "./arrows.ts";
import { layOut } from "./grid-layout.ts";
import { clickFor } from "./move-sound.ts";
import { ShownCard } from "./poster.tsx";
import { currentStep } from "./route.ts";
import { useIsPhone } from "./shell.tsx";

export type GridShape = "poster" | "wide" | "square";

/** Room for the name and the line under it. */
const CAPTION = 54;
/** How high an image is for its width. */
const HEIGHTS: Record<GridShape, number> = { poster: 1.5, wide: 9 / 16, square: 1 };
/** Rows drawn above and below the screen, for the arrow keys and quick scrolling. */
const EXTRA_ROWS = 3;

/** Where each step in the browser's history was, to return to the same place. */
const places = new Map<string, { scroll: number; focus: string | null }>();

/** How much of the top of the page is covered by what stays there while it scrolls. */
function ownBar(main: HTMLElement): number {
  const bar = main.querySelector<HTMLElement>(".wall > .wall-bar");
  if (!bar) return 0;
  const padding = parseFloat(getComputedStyle(main).paddingTop);
  return bar.offsetHeight + padding + parseFloat(getComputedStyle(bar).top);
}

const shownCard = (item: Shown) => <ShownCard item={item} />;

/** What lies beside a grid can move it, and hear what is at its top. */
export type GridLink = ReturnType<typeof createGridLink>;
export function createGridLink() {
  let move: ((index: number) => void) | null = null;
  let hear: ((index: number) => void) | null = null;
  let top = 0;
  return {
    /** Puts the row of an item at the top. */
    show: (index: number) => move?.(index),
    /** Hears of the last item in the first row that can be seen. */
    onTop(listener: ((index: number) => void) | null) {
      hear = listener;
      listener?.(top);
    },
    /** For the grid. */
    attach: (show: typeof move) => void (move = show),
    report(index: number) {
      if (index === top) return;
      top = index;
      hear?.(index);
    },
  };
}

type Options<T> = {
  items: T[];
  shape?: GridShape | undefined;
  groupOf?: ((item: T) => string) | null;
  /** Only posters, close together, so that hundreds fit on the screen. */
  dense?: boolean;
  /** The key of the poster to open the grid around. */
  here?: string | null | undefined;
  link?: GridLink;
};

export const Grid = (options: Options<Shown>) => <GridOf {...options} card={shownCard} />;

/** The same for something else that has a poster. */
export function GridOf<T extends { key: string }>({
  items,
  shape = "poster",
  groupOf = null,
  dense = false,
  here = null,
  link,
  card,
}: Options<T> & {
  /** The part with the focus has the key in `data-target`. */
  card: (item: T) => ReactNode;
}) {
  const isPhone = useIsPhone();
  const grid = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ from: 0, to: 0 });
  const [focused, setFocused] = useState<string | null>(null);

  const space = dense ? (isPhone ? 4 : 6) : isPhone ? 10 : 18;
  const isNarrow = width < 640; // a small tablet
  const smallest = dense
    ? isPhone
      ? 78
      : 104
    : shape === "wide"
      ? isPhone
        ? 150
        : 220
      : isPhone
        ? 104
        : isNarrow
          ? 118
          : 150;
  const columns = Math.max(2, Math.floor((width + space) / (smallest + space)));
  const cardWidth = (width - space * (columns - 1)) / columns;
  const rowHeight = cardWidth * HEIGHTS[shape] + (dense ? 0 : CAPTION) + space;
  const rows = useMemo(
    () => (width > 0 ? layOut(items, columns, rowHeight, groupOf) : []),
    [items, columns, rowHeight, groupOf, width],
  );
  const last = rows.at(-1);
  const rowOf = useCallback(
    (index: number) =>
      rows.find((row) => row.heading === null && index >= row.from && index < row.to),
    [rows],
  );

  const look = useCallback(() => {
    const main = grid.current?.closest("main");
    if (!main) return;
    const top = main.getBoundingClientRect().top - grid.current!.getBoundingClientRect().top;
    const margin = rowHeight * EXTRA_ROWS;
    // Whole rows, so that a small scroll draws nothing new.
    const from = Math.floor((top - margin) / rowHeight) * rowHeight;
    const to = Math.ceil((top + main.clientHeight + margin) / rowHeight) * rowHeight;
    setView((old) => (old.from === from && old.to === to ? old : { from, to }));
    if (!link) return;
    const first = rows.find(
      (row) => row.heading === null && row.top + row.height / 2 > top + ownBar(main),
    );
    link.report(Math.max(0, (first ?? rows.at(-1))?.to ?? 1) - 1);
  }, [rowHeight, rows, link]);

  useEffect(() => {
    if (!link) return;
    link.attach((index) => {
      const main = grid.current!.closest("main")!;
      const row = rowOf(index);
      if (!row) return;
      const start = grid.current!.getBoundingClientRect().top - main.getBoundingClientRect().top;
      main.scrollTop += start + row.top - ownBar(main) - space;
      look();
    });
    return () => link.attach(null);
  }, [link, rowOf, look, space]);

  useLayoutEffect(() => {
    const element = grid.current!;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const main = grid.current!.closest("main")!;
    // What is in view can only be measured once the rows are laid out.
    look();
    main.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      main.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, [look]);

  const hereIndex = useMemo(
    () => (here ? items.findIndex((item) => item.key === here) : -1),
    [items, here],
  );
  // Going back returns to the same poster.
  const isLaidOut = rows.length > 0;
  useLayoutEffect(() => {
    if (!isLaidOut) return;
    const main = grid.current!.closest("main")!;
    const { key } = currentStep();
    const place = places.get(key);
    let refocus: number | undefined;
    if (place) {
      main.scrollTop = place.scroll;
      // oxlint-disable-next-line react/set-state-in-effect
      setFocused(place.focus);
      refocus = requestAnimationFrame(() => {
        if (place.focus && document.activeElement === main)
          main
            .querySelector<HTMLElement>(`[data-target="${CSS.escape(place.focus)}"]`)
            ?.focus({ preventScroll: true });
      });
    } else if (hereIndex >= 0) {
      const row = rowOf(hereIndex)!;
      const start = grid.current!.getBoundingClientRect().top - main.getBoundingClientRect().top;
      main.scrollTop = start + row.top - (main.clientHeight - row.height) / 2;
    }
    look();
    const remember = () => {
      const active = document.activeElement?.closest<HTMLElement>("[data-target]");
      places.set(key, { scroll: main.scrollTop, focus: active?.dataset.target ?? null });
    };
    main.addEventListener("scroll", remember, { passive: true });
    main.addEventListener("focusin", remember);
    return () => {
      cancelAnimationFrame(refocus ?? 0);
      main.removeEventListener("scroll", remember);
      main.removeEventListener("focusin", remember);
    };
    // Later changes of the list leave the scrolling alone.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, [isLaidOut]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== "Home" && event.key !== "End") || event.ctrlKey) return;
      if (!grid.current?.contains(document.activeElement)) return;
      const item = event.key === "Home" ? items[0] : items.at(-1);
      const row = event.key === "Home" ? rows[0] : rows.at(-1);
      if (!item || !row) return;
      event.preventDefault();
      setFocused(item.key); // draws its row
      requestAnimationFrame(() => {
        const element = grid.current?.querySelector<HTMLElement>(
          `[data-target="${CSS.escape(item.key)}"]`,
        );
        if (!element || element === document.activeElement) return;
        focus(element);
        clickFor(event);
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items, rows]);

  // The poster in focus is always drawn, or scrolling away would lose the focus.
  const focusedIndex = useMemo(
    () => (focused === null ? -1 : items.findIndex((item) => item.key === focused)),
    [focused, items],
  );
  const shown = rows.filter(
    (row) =>
      (row.top + row.height > view.from && row.top < view.to) ||
      (row.heading === null && focusedIndex >= row.from && focusedIndex < row.to),
  );

  return (
    <div
      ref={grid}
      className={`grid shape-${shape}${dense ? " dense" : ""}`}
      role="list"
      style={{ height: last ? last.top + last.height : 0 }}
      onFocus={(event) => setFocused(event.target.dataset.target ?? null)}
    >
      {/* One flat list: in nested ones, scrolling would replace the poster in focus. */}
      {shown.flatMap((row) =>
        row.heading !== null ? (
          <h2
            key={`heading-${row.heading}`}
            className={row.top === 0 ? "first" : undefined}
            style={{
              transform: `translate(${row.column * (cardWidth + space)}px, ${row.top}px)`,
              width: row.span * (cardWidth + space) - space,
            }}
            title={row.heading}
            dir="auto"
          >
            {row.heading}
          </h2>
        ) : (
          items.slice(row.from, row.to).map((item, column) => (
            <div
              key={item.key}
              role="listitem"
              className={item.key === here ? "here" : undefined}
              aria-setsize={items.length}
              aria-posinset={row.from + column + 1}
              style={{
                transform: `translate(${(row.column + column) * (cardWidth + space)}px, ${row.top}px)`,
                width: cardWidth,
              }}
            >
              {card(item)}
            </div>
          ))
        ),
      )}
    </div>
  );
}
