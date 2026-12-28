/** A section such as Movies, and the search results. */
import {
  MUSIC_SORTS,
  MUSIC_VIEWS,
  SORTS,
  isFilmSeries,
  isGroupView,
  isMusicGroup,
  searchable,
  sortsFor,
  type Facet,
  type FacetOption,
  type Item,
  type MusicView,
  type Shown,
  type SortId,
} from "@vlm/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActions } from "./actions.ts";
import {
  BEST_MATCH,
  browse,
  cleared,
  infoFor,
  isSection,
  optionsFor,
  toggled,
} from "./browsing.ts";
import { usePageCatalog } from "./catalog.ts";
import { startGrouping } from "./correct-title.tsx";
import { useEditing } from "./editing.ts";
import { EpisodeResults } from "./episode-results.tsx";
import { Dialog } from "./dialog.tsx";
import { formatNumber, plural } from "./text.ts";
import { ICONS } from "./icons.ts";
import { Grid, createGridLink } from "./grid.tsx";
import { hereOn } from "./here.ts";
import { jumpsFor } from "./jumps.ts";
import { LibraryStatus } from "./library-status.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { usePosterColors } from "./page-colors.ts";
import { ChoosingPosters } from "./poster.tsx";
import { usePosterHues } from "./poster-colors.ts";
import { Rail } from "./rail.tsx";
import { useWholeLibrary } from "./library-index.ts";
import { shownVideosOf } from "./ignored.ts";
import { RateTitles } from "./rating.tsx";
import { recall, remember } from "./remembered.ts";
import { href, replace, type Route } from "./route.ts";
import { Icon, InTopBar } from "./shell.tsx";
import { useFacets } from "./watching-parts.tsx";
import { expectTitle } from "./zoom.ts";

const byPerformer = (item: Shown) => ("performer" in item && item.performer) || "Unknown performer";
const byAlbum = (item: Shown) => (isMusicGroup(item) ? "Albums" : "Unknown album");
const byGroup = (item: Shown) => (isMusicGroup(item) ? "Performers" : "Unknown");
const FULL_ICON = "M7 5h10v14H7zM3.5 8v8M20.5 8v8";
/** A wall that fits on a screen or two needs no letters beside it. */
const LEAST_TO_JUMP = 60;
/** "File date" is "file date" inside a sentence, but a name keeps its capitals. */
const inSentence = (label: string) =>
  /^(IMDb|Rotten|Metacritic)/.test(label) ? label : label.toLowerCase();
const MOST_GENRES = 12;
const VIEWS = Object.entries(MUSIC_VIEWS) as [MusicView, string][];

export function BrowsePage({ route: opened }: { route: Route }) {
  const route = useMemo(() => recall(opened), [opened]);
  const { page, query } = route;
  const catalog = usePageCatalog(page);
  const facets = useFacets();
  const byColor = query.get("sort") === "color";
  const { colors, missing } = usePosterHues(catalog.items, byColor);
  const browsing = useMemo(
    () => browse(catalog, route, facets, colors),
    [catalog, route, facets, colors],
  );
  const { items, shown, pool, selection, sort, descending, view, groups } = browsing;
  const info = useMemo(() => infoFor(page, view, pool), [page, view, pool]);
  usePosterColors(shown);
  const overlay = useOverlay();
  const filtersOpen = overlay === "filters";
  const editing = useEditing();
  const canRate = editing && items.some((item) => item.target.type === "title");
  const header = useRef<HTMLElement>(null);
  const [wanted, setPicked] = useState<ReadonlySet<string> | null>(null);
  const picked = editing ? wanted : null;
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

  const change = (next: URLSearchParams) => {
    // A plain address shows a section in full screen.
    if (isSection(page)) next.set("show", "wall");
    replace(href(page, null, next));
  };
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
  const possible = useMemo(() => sortsFor(pool), [pool]);
  const sorts = isGroupView(view) ? MUSIC_SORTS[view] : possible;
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

  // Search results and videos that are chosen need their names. A still image says little without one.
  const isDense = info?.shape === "poster" && !isGroupView(view) && choosing === null;
  const here = hereOn.get(page) ?? null;
  const [link] = useState(createGridLink);
  const canJump = shown.length >= LEAST_TO_JUMP && groupOf === null;
  const jumps = useMemo(
    () => (canJump ? jumpsFor(shown, sort, descending, colors) : []),
    [canJump, shown, sort, descending, colors],
  );
  const common = useMemo(() => commonGenres(pool), [pool]);
  // Genres narrow the results together, so one that no result has would leave nothing.
  const genres = useMemo(
    () => common.filter((genre) => items.some((item) => item.genres.includes(genre))),
    [common, items],
  );
  const quick = [
    ...(facets.some(({ id }) => id === "watched") ? [["watched", "Not watched"] as const] : []),
    ...genres.map((genre) => ["genre", genre] as const),
  ].filter(([id, value]) => !selection.get(id)?.has(value));

  useActions(
    sorts.map((id) => ({
      id: `sort-${id}`,
      label: `Sort by ${inSentence(SORTS[id].label)}`,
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
      available: editing && items.length > 0,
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

  const front = new URLSearchParams();
  if (chips.length > 0) {
    for (const { facet, value } of chips) front.append(facet.id, value);
    for (const name of ["sort", "reverse", "view"])
      for (const value of query.getAll(name)) front.append(name, value);
    front.set("show", "front");
  }

  const flick =
    chips.length > 0 ? `Flick through these ${formatNumber(items.length)}` : "Flick through";

  return (
    <div className="wall">
      {isSection(page) && items.length > 0 && (
        <InTopBar>
          <a
            className="view-switch"
            href={href(page, null, front)}
            aria-label={flick}
            title="One title at a time (V)"
            onClick={() => expectTitle(chips.length > 0 ? items[0]!.key : here)}
          >
            <Icon path={FULL_ICON} />
            <span className="long">{flick}</span>
          </a>
        </InTopBar>
      )}
      <header className="page-header hero wall-bar" ref={header}>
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
          {editing && (
            <>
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
            </>
          )}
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

        {view && (
          <div className="chips seasons" role="group" aria-label="Show">
            {VIEWS.map(([id, label]) => (
              <button key={id} aria-pressed={id === view} onClick={() => showBy(id)}>
                {label}
              </button>
            ))}
          </div>
        )}

        {(chips.length > 0 || quick.length > 0) && (
          <div className="chips quick" role="group" aria-label="Quick filters">
            {chips.map(({ facet, value }) => (
              <button
                key={`${facet.id} ${value}`}
                className="chosen-filter"
                aria-label={`Remove the filter ${facet.label}: ${value}`}
                onClick={() => change(toggled(route, browsing, facet.id, value))}
              >
                {facet.id === "library" || facet.typed ? `${facet.label}: ${value}` : value}
                <Icon path="M7 7l10 10M17 7L7 17" />
              </button>
            ))}
            {chips.length > 0 && (
              <button className="plain" onClick={() => change(cleared(route, browsing))}>
                Clear filters
              </button>
            )}
            {quick.map(([id, value]) => (
              <button
                key={`${id} ${value}`}
                onClick={() => change(toggled(route, browsing, id, value))}
              >
                {value}
              </button>
            ))}
          </div>
        )}
      </header>

      {byColor && missing > 0 && (
        <p role="status">Reading the colors of {plural(missing, "more poster")}…</p>
      )}
      <LibraryStatus />
      {items.length > 0 ? (
        <ChoosingPosters value={choosing}>
          {page === "search" && !choosing && <EpisodeResults items={items} route={route} />}
          <Grid
            // Each movie of a film series, or video of an album, can be chosen by itself.
            items={choosing ? items : shown}
            shape={info?.shape}
            groupOf={choosing && isGroupView(view) ? null : groupOf}
            dense={isDense}
            here={cardOf(shown, here)}
            link={link}
          />
          {jumps.length > 0 && !choosing && <Rail jumps={jumps} link={link} />}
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
    </div>
  );
}

/** The key of the card that has an item, which can be a stack of several. */
function cardOf(shown: readonly Shown[], key: string | null): string | null {
  if (key === null) return null;
  const card = shown.find(
    (each) =>
      each.key === key || (isFilmSeries(each) && each.movies.some((movie) => movie.key === key)),
  );
  return card?.key ?? null;
}

/** Those that most of the titles have. */
function commonGenres(pool: readonly Item[]): string[] {
  const counts = new Map<string, number>();
  for (const genre of pool.flatMap(({ genres }) => genres))
    counts.set(genre, (counts.get(genre) ?? 0) + 1);
  return [...counts]
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, MOST_GENRES)
    .map(([genre]) => genre);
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
        onClick={() => startGrouping(items.flatMap(({ target }) => shownVideosOf(target, whole)))}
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
