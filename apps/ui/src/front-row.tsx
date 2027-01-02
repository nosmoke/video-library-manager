/**
 * Front row: the artwork of one title fills the window, with rows to flick through. "All" zooms out
 * to the wall of posters; see browse-page.tsx.
 */
import { describeAge, describeQuality, videosIn, type Item } from "@vlm/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { isTyping, useOpenItem } from "./actions.ts";
import { Art, prepareArt, showsArt } from "./art.tsx";
import { AUDIO_ONLY, Facts } from "./facts.tsx";
import { CONTINUE_ROW, type FrontRowOf } from "./front-rows.ts";
import { LibraryStatus } from "./library-status.tsx";
import { clickFor } from "./move-sound.ts";
import { usePosterColors } from "./page-colors.ts";
import { Poster, describePhysical, itemHref } from "./poster.tsx";
import { currentStep, go } from "./route.ts";
import { Icon, InTopBar, useIsPhone } from "./shell.tsx";
import { formatDuration, formatNumber, plural } from "./text.ts";
import { ItemActions, StopBar } from "./watching-parts.tsx";
import { hereOn } from "./here.ts";

export type Direction = "left" | "right" | "up" | "down";

interface Place {
  row: string;
  key: string;
  /** Where it was in the row, for when it goes away. */
  at: number;
}

/** Where each step in the browser's history was, and the last place on each page. */
const steps = new Map<string, Place>();
const pages = new Map<string, Place>();

/** One press or turn of the wheel moves one title, however long it goes on. */
const PAUSE = 380;
/** As long as `--slide` in styles.css. */
const SLIDE = 700;
/** How far a finger moves before it counts. */
const SWIPE = 46;
/** Four small squares, for all posters together. */
export const ALL_ICON = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z";

export interface Wall {
  href: string;
  /** The page of the wall, whose posters are to be shown from here. */
  page: string;
  count: number;
  noun: string;
  plural?: string | undefined;
}

export function FrontRow({
  page,
  title,
  rows,
  wallOf,
  startsOver = false,
}: {
  page: string;
  title: string;
  /** At least one, and each with at least one title. */
  rows: FrontRowOf[];
  wallOf: (item: Item) => Wall;
  /** Opens at the first title, and not where this page was last. */
  startsOver?: boolean;
}) {
  const isPhone = useIsPhone();
  const [place, setPlace] = useState<Place>(() => {
    const known = steps.get(currentStep().key) ?? (startsOver ? undefined : pages.get(page));
    return known ?? { row: rows[0]!.id, key: rows[0]!.items[0]!.key, at: 0 };
  });
  // A row or a title can go away while it is shown.
  const rowAt = Math.max(
    0,
    rows.findIndex(({ id }) => id === place.row),
  );
  const row = rows[rowAt]!;
  const { items } = row;
  const known = useMemo(() => items.findIndex(({ key }) => key === place.key), [items, place.key]);
  // After a thumbs down, for example, the one that takes its place.
  const at = known >= 0 ? known : row.id === place.row ? Math.min(place.at, items.length - 1) : 0;
  const item = items[at]!;
  const [direction, setDirection] = useState<Direction>("right");
  const lastIn = useRef(new Map<string, string>());

  useEffect(() => {
    steps.set(currentStep().key, { row: row.id, key: item.key, at });
    pages.set(page, { row: row.id, key: item.key, at });
    lastIn.current.set(row.id, item.key);
  }, [page, row.id, item.key, at]);
  useOpenItem(item.target);
  usePosterColors(
    useMemo(() => [item], [item]),
    true,
  );
  useEffect(
    () => prepareArt([items[at + 1], items[at - 1], items[at + 2]], isPhone),
    [items, at, isPhone],
  );

  const flick = useCallback(
    (by: number) => {
      const to = (at + by + items.length) % items.length;
      const next = items[to]!;
      if (next === item) return false;
      setDirection(isPhone ? (by > 0 ? "down" : "up") : by > 0 ? "right" : "left");
      setPlace({ row: row.id, key: next.key, at: to });
      return true;
    },
    [items, at, item, row.id, isPhone],
  );
  const openRow = useCallback(
    (index: number) => {
      const next = rows[index];
      if (!next || index === rowAt) return false;
      const isLater = index > rowAt;
      setDirection(isPhone ? (isLater ? "right" : "left") : isLater ? "down" : "up");
      const last = lastIn.current.get(next.id);
      const to = Math.max(
        0,
        next.items.findIndex(({ key }) => key === last),
      );
      setPlace({ row: next.id, key: next.items[to]!.key, at: to });
      return true;
    },
    [rows, rowAt, isPhone],
  );

  const wall = wallOf(item);
  const all = plural(wall.count, wall.noun, wall.plural);
  const leave = () => hereOn.set(wall.page, item.key);
  const zoomOut = () => {
    leave();
    go(wall.href);
  };
  const stage = useStage(flick, (by) => openRow(rowAt + by), zoomOut, isPhone);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.shiftKey || document.querySelector("dialog:modal")) return;
      if (isTyping(document.activeElement)) return;
      const active = document.activeElement;
      const isFree = !active?.closest("a, button");
      // Above the first row are the buttons of the title, and then the top bar. After a click on
      // one of them, the arrows still go through the titles.
      const isInBar = active?.matches(".top-bar :focus-visible");
      const button = document.querySelector<HTMLElement>(".now-buttons :is(a, button:enabled)");
      if (isInBar || active?.matches(".now-buttons :focus-visible")) {
        if (event.key !== "ArrowDown") return;
        event.preventDefault();
        const next = isInBar ? button : document.querySelector("main");
        next?.focus();
        if (next) clickFor(event);
        return;
      }
      const jump = (to: number) => {
        setPlace({ row: row.id, key: items[to]!.key, at: to });
        return to !== at;
      };
      /** Each returns whether it moved to something else. */
      const run = {
        ArrowRight: () => flick(1),
        ArrowLeft: () => flick(-1),
        ArrowDown: () => openRow(rowAt + 1),
        ArrowUp: () => {
          if (rowAt > 0) return openRow(rowAt - 1);
          button?.focus();
          return button !== null;
        },
        Home: () => jump(0),
        End: () => jump(items.length - 1),
        ...(isFree && {
          Enter: () => {
            go(itemHref(item));
            return false;
          },
        }),
      }[event.key];
      if (!run) return;
      event.preventDefault();
      if (run()) clickFor(event);
    };
    // Before the arrow keys look for posters to move to.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [flick, openRow, rowAt, row.id, items, item, at]);

  return (
    <section
      ref={stage.ref}
      className={showsArt(item, isPhone) ? "front-row" : "front-row without-art"}
      {...stage.touch}
    >
      <h1 className="unseen">{title}</h1>
      <InTopBar>
        <a
          className="view-switch"
          href={wall.href}
          aria-label={`All ${all}`}
          title="Show all posters (V)"
          onClick={leave}
        >
          <Icon path={ALL_ICON} />
          <span className="long">All {all}</span>
          <span className="short">{formatNumber(wall.count)}</span>
        </a>
      </InTopBar>
      <Backdrop item={item} direction={direction} />
      <div className="art-words">
        <LibraryStatus />
        <div className="now" key={item.key}>
          <div aria-live="polite">
            <BigName name={item.name} />
            {row.id !== CONTINUE_ROW && <StopBar target={item.target} />}
            <Facts
              facts={[
                ...(row.notes?.get(item.key) ?? []).map((text) => ({ text, isStrong: true })),
                ...factsOf(item),
              ]}
            />
          </div>
          <div className="now-buttons">
            <ItemActions target={item.target} inShort isNext={row.id === CONTINUE_ROW} />
            <a className="button" href={itemHref(item)}>
              About
            </a>
          </div>
        </div>
        <Tabs rows={rows} current={rowAt} at={at} onOpen={openRow} />
        {!isPhone && (
          <Strip
            items={items}
            at={at}
            isNext={row.id === CONTINUE_ROW}
            onChoose={(index) => (index === at ? go(itemHref(item)) : flick(index - at))}
          />
        )}
      </div>
    </section>
  );
}

/** As large as fits, and its words rise one after the other. */
export function BigName({ name }: { name: string }) {
  const words = name.split(/\s+/).filter(Boolean);
  const lengths = {
    "--long": Math.max(6, ...words.map((word) => word.length)),
    "--chars": name.length,
  } as CSSProperties;
  return (
    <h2 dir="auto" style={lengths}>
      {words.map((word, i) => (
        <span key={i}>
          <b style={{ "--i": i } as CSSProperties}>{word}</b>{" "}
        </span>
      ))}
    </h2>
  );
}

/** What to know about a title before watching it. */
export const factsOf = (item: Item) => {
  const picture = describeQuality(item);
  const physical = describePhysical(item);
  return [
    item.performer,
    item.isAudioOnly && { text: AUDIO_ONLY, isStrong: true },
    item.year,
    item.durationSeconds && formatDuration(item.durationSeconds),
    item.kind === "series" && item.seasons > 0 && plural(item.seasons, "season"),
    item.seasons === 0 && videosIn(item) > 0 && plural(videosIn(item), "video"),
    ...item.genres.slice(0, 3),
    picture && { text: picture, isStrong: true },
    physical && { text: physical, isStrong: true },
    item.purchased && { text: "On YouTube", isStrong: true },
    item.minimumAge !== null && { text: describeAge(item.minimumAge), isStrong: true },
  ];
};

/** The artwork. The next one slides over the last. */
export function Backdrop({ item, direction }: { item: Item; direction: Direction }) {
  const [layers, setLayers] = useState([{ n: 0, item, direction }]);
  const top = layers.at(-1)!;
  if (top.item !== item)
    setLayers(
      top.item.key === item.key
        ? [...layers.slice(0, -1), { ...top, item }]
        : [top, { n: top.n + 1, item, direction }],
    );
  useEffect(() => {
    if (layers.length < 2) return;
    const timer = setTimeout(() => setLayers((all) => all.slice(-1)), SLIDE + 40);
    return () => clearTimeout(timer);
  }, [layers]);
  return (
    <div className="backdrop">
      {layers.map((layer) => {
        const isNew = layer.n === top.n;
        return (
          <div
            key={layer.n}
            className="layer"
            data-from={isNew && layers.length > 1 ? layer.direction : undefined}
            data-to={isNew ? undefined : top.direction}
          >
            <Art item={layer.item} isMain={isNew} />
          </div>
        );
      })}
    </div>
  );
}

function Tabs({
  rows,
  current,
  at,
  onOpen,
}: {
  rows: FrontRowOf[];
  current: number;
  at: number;
  onOpen: (index: number) => void;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tab = tabs.current!.children[current] as HTMLElement;
    const start = parseFloat(getComputedStyle(tabs.current!).paddingLeft);
    tabs.current!.scrollTo({ left: tab.offsetLeft - start });
  }, [current]);
  return (
    <div ref={tabs} className="front-tabs" role="tablist" aria-label="Rows">
      {rows.map(({ id, name, items }, index) => (
        <button
          key={id}
          role="tab"
          aria-selected={index === current}
          tabIndex={index === current ? 0 : -1}
          onClick={() => onOpen(index)}
        >
          <bdi>{name}</bdi>
          {index === current && (
            <small>
              {formatNumber(at + 1)} of {formatNumber(items.length)}
            </small>
          )}
        </button>
      ))}
    </div>
  );
}

/** The same as in styles.css: a poster and the space after it, and how much wider the first is. */
const STEP = 94;
const LARGER = 20;

/** The posters of a row. Only those near the window are drawn, because a row can have thousands. */
function Strip({
  items,
  at,
  isNext,
  onChoose,
}: {
  items: Item[];
  at: number;
  /** The row is about what comes next, and not about what was stopped. */
  isNext: boolean;
  onChoose: (index: number) => void;
}) {
  const from = Math.max(0, at - 3);
  const to = at + Math.ceil(window.innerWidth / STEP) + 3;
  return (
    <div className="strip" role="listbox" aria-label="Titles in this row">
      {items.slice(from, to).map((item, i) => {
        const index = from + i;
        const left = (index - at) * STEP + (index > at ? LARGER : 0);
        return (
          <button
            key={item.key}
            role="option"
            aria-selected={index === at}
            aria-label={item.name}
            aria-setsize={items.length}
            aria-posinset={index + 1}
            title={item.name}
            tabIndex={-1}
            style={{ transform: `translateX(${left}px)` }}
            onClick={() => onChoose(index)}
          >
            <Poster item={item} />
            {!isNext && <StopBar target={item.target} />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The wheel, a touchpad and fingers. On a computer the titles of a row lie side by side; on a phone
 * they lie above each other, as in other apps, and the rows side by side.
 */
function useStage(
  onTitle: (by: number) => void,
  onRow: (by: number) => void,
  onZoomOut: () => void,
  isPhone: boolean,
) {
  const ref = useRef<HTMLElement>(null);
  const latest = useRef({ onTitle, onRow, onZoomOut, isPhone });
  useEffect(() => {
    latest.current = { onTitle, onRow, onZoomOut, isPhone };
  });

  useEffect(() => {
    let last = 0;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.timeStamp - last < PAUSE) return;
      const { deltaX, deltaY, ctrlKey } = event;
      const by = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
      if (Math.abs(by) < 8 && !ctrlKey) return;
      last = event.timeStamp;
      // A touchpad reports a pinch in this way.
      if (!ctrlKey) latest.current.onTitle(Math.sign(by));
      else if (deltaY > 0) latest.current.onZoomOut();
    };
    const element = ref.current!;
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const touch = useMemo(() => {
    const fingers = new Map<number, [x: number, y: number]>();
    let start: [x: number, y: number] | null = null;
    let apart = 0;
    let moved = false;
    const distance = () => {
      const [a, b] = [...fingers.values()] as [[number, number], [number, number]];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const end = ({ pointerId }: PointerEvent) => {
      fingers.delete(pointerId);
      start = null;
    };
    return {
      onPointerDown: ({ pointerId, clientX, clientY, target }: PointerEvent) => {
        fingers.set(pointerId, [clientX, clientY]);
        moved = false;
        // The names of the rows scroll by themselves.
        const isFree = !(target as Element).closest(".front-tabs");
        start = fingers.size === 1 && isFree ? [clientX, clientY] : null;
        if (fingers.size === 2) apart = distance();
      },
      onPointerMove: ({ pointerId, clientX, clientY }: PointerEvent) => {
        if (!fingers.has(pointerId)) return;
        fingers.set(pointerId, [clientX, clientY]);
        if (fingers.size === 2) {
          if (apart === 0 || distance() > apart * 0.75) return;
          apart = 0;
          moved = true;
          latest.current.onZoomOut();
          return;
        }
        if (!start) return;
        const [x, y] = [start[0] - clientX, start[1] - clientY];
        const isAcross = Math.abs(x) > Math.abs(y);
        const by = isAcross ? x : y;
        if (Math.abs(by) < SWIPE) return;
        moved = true;
        start = null;
        const run =
          isAcross === latest.current.isPhone ? latest.current.onRow : latest.current.onTitle;
        run(Math.sign(by));
      },
      onPointerUp: end,
      onPointerCancel: end,
      onPointerLeave: end,
      onDragStart: (event: React.DragEvent) => event.preventDefault(),
      // A swipe that began on a button or a link is no click on it.
      onClickCapture: (event: React.MouseEvent) => {
        if (!moved) return;
        moved = false;
        event.preventDefault();
        event.stopPropagation();
      },
    };
  }, []);
  return { ref, touch };
}
