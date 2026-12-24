/** A section such as Movies, and the search results. */
import {
  MUSIC_SORTS,
  MUSIC_VIEWS,
  SORTS,
  isGroupView,
  isMusicGroup,
  searchable,
  type Facet,
  type FacetOption,
  type Item,
  type MusicView,
  type Shown,
  type SortId,
} from "@vlm/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActions } from "./actions.ts";
import { BEST_MATCH, browse, cleared, infoFor, optionsFor, toggled } from "./browsing.ts";
import { useCatalog } from "./catalog.ts";
import { startGrouping } from "./correct-title.tsx";
import { Dialog } from "./dialog.tsx";
import { formatNumber, plural } from "./text.ts";
import { ICONS } from "./icons.ts";
import { Grid } from "./grid.tsx";
import { LibraryStatus } from "./library-status.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { usePosterColors } from "./page-colors.ts";
import { ChoosingPosters } from "./poster.tsx";
import { useWholeLibrary } from "./library-index.ts";
import { videosOf } from "./ignored.ts";
import { RateTitles } from "./rating.tsx";
import { recall, remember } from "./remembered.ts";
import { href, replace, type Route } from "./route.ts";
import { Icon } from "./shell.tsx";
import { useFacets } from "./watching-parts.tsx";

const byPerformer = (item: Shown) => ("performer" in item && item.performer) || "Unknown performer";
const byAlbum = (item: Shown) => (isMusicGroup(item) ? "Albums" : "Unknown album");
const byGroup = (item: Shown) => (isMusicGroup(item) ? "Performers" : "Unknown");
const VIEWS = Object.entries(MUSIC_VIEWS) as [MusicView, string][];

export function BrowsePage({ route: opened }: { route: Route }) {
  const route = useMemo(() => recall(opened), [opened]);
  const catalog = useCatalog();
  const facets = useFacets();
  const { page, query } = route;
  const browsing = useMemo(() => browse(catalog, route, facets), [catalog, route, facets]);
  const { items, shown, pool, selection, sort, descending, view, groups } = browsing;
  const info = useMemo(() => infoFor(page, view, pool), [page, view, pool]);
  usePosterColors(shown);
  const overlay = useOverlay();
  const filtersOpen = overlay === "filters";
  const canRate = items.some((item) => item.target.type === "title");
  const header = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const toggle = useCallback(
    (key: string) =>
      setPicked((before) => {
        const next = new Set(before);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  const choosing = useMemo(
    () =>
      picked && {
        // Only what the filters show, so that nothing is changed unseen.
        chosen: new Set(items.flatMap(({ key }) => (picked.has(key) ? [key] : []))),
        toggle,
      },
    [picked, items, toggle],
  );

  const search = query.toString();
  const shownSearch = useRef(search);
  useEffect(() => {
    if (shownSearch.current === search) return;
    shownSearch.current = search;
    header.current?.closest("main")?.scrollTo(0, 0);
  }, [search]);

  const change = (next: URLSearchParams) => replace(href(page, null, next));
  const sortBy = (id: SortId | null, reverse = false) => {
    const next = new URLSearchParams(query);
    next.set("sort", id ?? BEST_MATCH);
    if (reverse) next.set("reverse", "1");
    else next.delete("reverse");
    remember(page, next, "sort");
    change(next);
  };
  const showBy = (id: MusicView) => {
    const next = new URLSearchParams(query);
    next.set("view", id);
    remember(page, next, "view");
    change(next);
  };
  const performers = useMemo(() => pool.some((item) => item.performer !== null), [pool]);
  const sorts = isGroupView(view)
    ? MUSIC_SORTS[view]
    : (Object.keys(SORTS) as SortId[]).filter((id) => id !== "performer" || performers);
  const groupOf =
    // Few performers have more than one concert, and the name is below each.
    !isGroupView(view)
      ? sort === "performer" && view !== "concerts"
        ? byPerformer
        : null
      : groups === shown.length
        ? null
        : view === "albums"
          ? byAlbum
          : byGroup;

  useActions(
    sorts.map((id) => ({
      id: `sort-${id}`,
      label: `Sort by ${SORTS[id].label.toLowerCase()}`,
      group: "Find",
      run: () => sortBy(id),
    })),
  );
  useActions(
    view === null
      ? []
      : VIEWS.map(([id, label]) => ({
          id: `view-${id}`,
          label: `Music videos: ${label.toLowerCase()}`,
          group: "Find",
          run: () => showBy(id),
        })),
  );
  useActions([
    {
      id: "rate",
      label: "Set the age rating of these titles",
      group: "Title",
      available: canRate,
      run: () => showOverlay("rate"),
    },
    {
      id: "choose",
      label: "Choose titles to group into a series",
      group: "Title",
      available: items.length > 0,
      run: () => setPicked(new Set()),
    },
  ]);

  const chips = browsing.facets.flatMap((facet) =>
    query.has(facet.id)
      ? [...(selection.get(facet.id) ?? [])].map((value) => ({ facet, value }))
      : [],
  );
  const typed = query.get("q")?.trim() ?? "";
  const reversed = sort !== null && descending !== SORTS[sort].descending;

  return (
    <>
      <header className="page-header hero" ref={header}>
        <h1>{info?.label ?? "Search"}</h1>
        <p role="status">
          {info
            ? [
                groups > 0 && plural(groups, view === "albums" ? "album" : "performer"),
                plural(items.length, info.noun, info.plural),
              ]
                .filter(Boolean)
                .join(", ")
            : typed && plural(items.length, "result")}
        </p>
        <div className="tools">
          <button onClick={() => showOverlay("filters")} aria-haspopup="dialog">
            <Icon path="M4 6h16M7 12h10M10 18h4" />
            Filters
          </button>
          <button
            className="square"
            disabled={!canRate}
            aria-haspopup="dialog"
            aria-label="Set the age rating of these titles"
            title="Set the age rating of these titles"
            onClick={() => showOverlay("rate")}
          >
            <Icon path={ICONS.rating} />
          </button>
          <button
            className="square"
            disabled={items.length === 0}
            aria-pressed={choosing !== null}
            aria-label="Choose titles to group into a series"
            title="Choose titles to group into a series"
            onClick={() => setPicked(choosing ? null : new Set())}
          >
            <Icon path={ICONS.choose} />
          </button>
          <label className="select">
            <span>Sort by</span>
            <select
              value={sort ?? ""}
              onChange={(event) => sortBy((event.target.value || null) as SortId | null)}
            >
              {!info && <option value="">Best match</option>}
              {sorts.map((id) => (
                <option key={id} value={id}>
                  {SORTS[id].label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="square"
            disabled={sort === null}
            aria-label="Reverse the order"
            aria-pressed={reversed}
            onClick={() => sortBy(sort, !reversed)}
          >
            <Icon path={descending ? "M12 5v14M6 13l6 6 6-6" : "M12 19V5M6 11l6-6 6 6"} />
          </button>
        </div>
      </header>

      {view && (
        <div className="chips seasons" role="group" aria-label="Show" data-arrows>
          {VIEWS.map(([id, label]) => (
            <button key={id} aria-pressed={id === view} onClick={() => showBy(id)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {chips.length > 0 && (
        <div className="chips">
          {chips.map(({ facet, value }) => (
            <button
              key={`${facet.id} ${value}`}
              aria-label={`Remove the filter ${facet.label}: ${value}`}
              onClick={() => change(toggled(route, browsing, facet.id, value))}
            >
              {facet.id === "library" || facet.typed ? `${facet.label}: ${value}` : value}
              <Icon path="M7 7l10 10M17 7L7 17" />
            </button>
          ))}
          <button className="plain" onClick={() => change(cleared(route, browsing))}>
            Clear filters
          </button>
        </div>
      )}

      <LibraryStatus />
      {items.length > 0 ? (
        <ChoosingPosters value={choosing}>
          <Grid
            // Each movie of a film series, or video of an album, can be chosen by itself.
            items={choosing ? items : shown}
            shape={info?.shape}
            groupOf={choosing && isGroupView(view) ? null : groupOf}
          />
          {choosing && (
            <Chosen
              items={items.filter(({ key }) => choosing.chosen.has(key))}
              onClose={() => setPicked(null)}
            />
          )}
        </ChoosingPosters>
      ) : (
        <Nothing
          text={
            pool.length > 0
              ? "Nothing matches these filters."
              : info
                ? `There are no ${info.plural ?? `${info.noun}s`} in your library yet.`
                : typed
                  ? `Nothing in your library matches “${typed}”.`
                  : "Type a title, a person, a year or part of a file name."
          }
        />
      )}

      {overlay === "rate" && canRate && (
        <RateTitles items={items} onClose={() => showOverlay(null)} />
      )}
      {filtersOpen && (
        <Dialog label="Filters" className="sheet drawer" onClose={() => showOverlay(null)}>
          <h2>Filters</h2>
          {optionsFor(browsing).map(({ facet, options }) => (
            <Filter
              key={facet.id}
              facet={facet}
              options={options}
              onToggle={(value) => change(toggled(route, browsing, facet.id, value))}
            />
          ))}
          <div className="dialog-buttons">
            <button onClick={() => change(cleared(route, browsing))}>Clear all</button>
            <button className="primary" onClick={() => showOverlay(null)}>
              Show {formatNumber(items.length)}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Chosen({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const whole = useWholeLibrary();
  return (
    <section className="choosing" aria-label="Chosen titles">
      <p role="status">
        {items.length === 0
          ? "Choose the videos that belong together"
          : `${plural(items.length, "title")} chosen`}
      </p>
      <button onClick={onClose}>Cancel</button>
      <button
        className="primary"
        disabled={!items.some(({ owned }) => owned)}
        onClick={() => startGrouping(items.flatMap(({ target }) => videosOf(target, whole)))}
      >
        Group into a series…
      </button>
    </section>
  );
}

/** How many values of a long filter are listed at once. */
const MOST_LISTED = 8;

function Filter({
  facet,
  options,
  onToggle,
}: {
  facet: Facet;
  options: FacetOption[];
  onToggle: (value: string) => void;
}) {
  const [text, setText] = useState("");
  const words = searchable(text).split(" ").filter(Boolean);
  const matching = facet.typed
    ? options.filter(({ value, count }) => {
        if (words.length === 0) return count > 0;
        const name = ` ${searchable(value)}`;
        return words.every((word) => name.includes(` ${word}`));
      })
    : options;
  const listed = facet.typed
    ? [
        ...options.filter(({ chosen }) => chosen),
        ...matching.filter(({ chosen }) => !chosen).slice(0, MOST_LISTED),
      ]
    : options;
  return (
    <fieldset>
      <legend>{facet.label}</legend>
      {facet.typed && options.length > MOST_LISTED && (
        <input
          type="search"
          aria-label={`Find: ${facet.label}`}
          placeholder={`Find one of ${formatNumber(options.length)} names`}
          autoComplete="off"
          spellCheck={false}
          dir="auto"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      )}
      {listed.map(({ value, count, chosen }) => (
        <label key={value} className="option">
          <input type="checkbox" checked={chosen} onChange={() => onToggle(value)} />
          <bdi>{value}</bdi> <small>{formatNumber(count)}</small>
        </label>
      ))}
      {words.length > 0 && matching.length === 0 && <p>Nobody here has this name.</p>}
    </fieldset>
  );
}

const Nothing = ({ text }: { text: string }) => (
  <section className="empty">
    <p>{text}</p>
  </section>
);
