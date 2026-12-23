/**
 * A grid of posters that draws only the rows near the screen, so that it stays
 * quick with thousands of titles.
 */
import type { Shown } from "@vlm/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ShownCard } from "./poster.tsx";
import { currentStep } from "./route.ts";
import { useIsPhone } from "./shell.tsx";

export type GridShape = "poster" | "wide";

interface Row {
  top: number;
  height: number;
  /** A heading, or a row of items from `from` up to `to`. */
  heading: string | null;
  from: number;
  to: number;
}

const HEADING = 56;
/** Room for the name and the line under it. */
const CAPTION = 54;
/** Rows drawn above and below the screen, for the arrow keys and quick scrolling. */
const EXTRA_ROWS = 3;

export function layOut(
  items: Shown[],
  columns: number,
  rowHeight: number,
  groupOf: ((item: Shown) => string) | null,
): Row[] {
  const rows: Row[] = [];
  let top = 0;
  const add = (row: Omit<Row, "top">) => {
    rows.push({ ...row, top });
    top += row.height;
  };
  let from = 0;
  while (from < items.length) {
    let end = items.length;
    if (groupOf) {
      const heading = groupOf(items[from]!);
      end = from + 1;
      while (end < items.length && groupOf(items[end]!) === heading) end++;
      add({ height: HEADING, heading, from, to: from });
    }
    for (; from < end; from += columns)
      add({ height: rowHeight, heading: null, from, to: Math.min(from + columns, end) });
    from = end;
  }
  return rows;
}

/** Where each step in the browser's history was, to return to the same place. */
const places = new Map<string, { scroll: number; focus: string | null }>();

export function Grid({
  items,
  shape = "poster",
  groupOf = null,
}: {
  items: Shown[];
  shape?: GridShape;
  groupOf?: ((item: Shown) => string) | null;
}) {
  const isPhone = useIsPhone();
  const grid = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ from: 0, to: 0 });
  const [focused, setFocused] = useState<string | null>(null);

  const space = isPhone ? 10 : 18;
  const isNarrow = width < 640; // a tablet, beside the menu
  const smallest = shape === "wide" ? (isPhone ? 150 : 220) : isPhone ? 104 : isNarrow ? 118 : 150;
  const columns = Math.max(2, Math.floor((width + space) / (smallest + space)));
  const cardWidth = (width - space * (columns - 1)) / columns;
  const rowHeight = cardWidth * (shape === "wide" ? 9 / 16 : 1.5) + CAPTION + space;
  const rows = useMemo(
    () => (width > 0 ? layOut(items, columns, rowHeight, groupOf) : []),
    [items, columns, rowHeight, groupOf, width],
  );
  const last = rows.at(-1);

  const look = useCallback(() => {
    const main = grid.current?.closest("main");
    if (!main) return;
    const top = main.getBoundingClientRect().top - grid.current!.getBoundingClientRect().top;
    const margin = rowHeight * EXTRA_ROWS;
    // Whole rows, so that a small scroll draws nothing new.
    const from = Math.floor((top - margin) / rowHeight) * rowHeight;
    const to = Math.ceil((top + main.clientHeight + margin) / rowHeight) * rowHeight;
    setView((old) => (old.from === from && old.to === to ? old : { from, to }));
  }, [rowHeight]);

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
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [look, rows]);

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
    }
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
        const card = grid.current?.querySelector<HTMLElement>(
          `[data-target="${CSS.escape(item.key)}"]`,
        );
        card?.focus();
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
      className={`grid shape-${shape}`}
      role="list"
      data-arrows
      style={{ height: last ? last.top + last.height : 0 }}
      onFocus={(event) => setFocused(event.target.dataset.target ?? null)}
    >
      {/* One flat list: in nested ones, scrolling would replace the poster in focus. */}
      {shown.flatMap((row) =>
        row.heading !== null ? (
          <h2 key={`heading-${row.heading}`} style={{ top: row.top }} dir="auto">
            {row.heading}
          </h2>
        ) : (
          items.slice(row.from, row.to).map((item, column) => (
            <div
              key={item.key}
              role="listitem"
              aria-setsize={items.length}
              aria-posinset={row.from + column + 1}
              style={{ top: row.top, left: column * (cardWidth + space), width: cardWidth }}
            >
              <ShownCard item={item} />
            </div>
          ))
        ),
      )}
    </div>
  );
}
