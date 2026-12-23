/** A section such as Movies, and the search results. */
import { SORTS, isFilmSeries, type Shown, type SortId } from "@vlm/core";
import { useEffect, useMemo, useRef } from "react";
import { useActions } from "./actions.ts";
import { SECTION_INFO, browse, cleared, isSection, optionsFor, toggled } from "./browsing.ts";
import { useCatalog } from "./catalog.ts";
import { Dialog } from "./dialog.tsx";
import { formatNumber, plural } from "./text.ts";
import { ICONS } from "./icons.ts";
import { Grid } from "./grid.tsx";
import { LibraryStatus } from "./library-status.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { RateTitles } from "./rating.tsx";
import { href, replace, type Route } from "./route.ts";
import { Icon } from "./shell.tsx";
import { useFacets } from "./watching-parts.tsx";

const byPerformer = (item: Shown) =>
  (isFilmSeries(item) ? null : item.performer) ?? "Unknown performer";

export function BrowsePage({ route }: { route: Route }) {
  const catalog = useCatalog();
  const facets = useFacets();
  const { page, query } = route;
  const info = isSection(page) ? SECTION_INFO[page] : null;
  const browsing = useMemo(() => browse(catalog, route, facets), [catalog, route, facets]);
  const { items, shown, pool, selection, sort, descending } = browsing;
  const overlay = useOverlay();
  const filtersOpen = overlay === "filters";
  const canRate = items.some((item) => item.target.type === "title");
  const header = useRef<HTMLElement>(null);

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
    next.delete("sort");
    next.delete("reverse");
    if (id !== null && id !== info?.sort) next.set("sort", id);
    if (reverse) next.set("reverse", "1");
    change(next);
  };
  const performers = useMemo(() => pool.some((item) => item.performer !== null), [pool]);
  const sorts = (Object.keys(SORTS) as SortId[]).filter((id) => id !== "performer" || performers);

  useActions(
    sorts.map((id) => ({
      id: `sort-${id}`,
      label: `Sort by ${SORTS[id].label.toLowerCase()}`,
      group: "Find",
      run: () => sortBy(id),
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
      <header className="page-header" ref={header}>
        <h1>{info?.label ?? "Search"}</h1>
        <p role="status">
          {info
            ? plural(items.length, info.noun, info.plural)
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

      {chips.length > 0 && (
        <div className="chips">
          {chips.map(({ facet, value }) => (
            <button
              key={`${facet.id} ${value}`}
              aria-label={`Remove the filter ${facet.label}: ${value}`}
              onClick={() => change(toggled(route, browsing, facet.id, value))}
            >
              {facet.id === "library" ? `${facet.label}: ${value}` : value}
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
        <Grid
          items={shown}
          shape={info?.shape}
          groupOf={sort === "performer" ? byPerformer : null}
        />
      ) : (
        <Nothing
          text={
            pool.length > 0
              ? "Nothing matches these filters."
              : info
                ? `There are no ${info.plural ?? `${info.noun}s`} in your library yet.`
                : typed
                  ? `Nothing in your library matches “${typed}”.`
                  : "Type a title, a performer, a year or part of a file name."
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
            <fieldset key={facet.id}>
              <legend>{facet.label}</legend>
              {options.map(({ value, count, chosen }) => (
                <label key={value} className="option">
                  <input
                    type="checkbox"
                    checked={chosen}
                    onChange={() => change(toggled(route, browsing, facet.id, value))}
                  />
                  {value} <small>{formatNumber(count)}</small>
                </label>
              ))}
            </fieldset>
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

const Nothing = ({ text }: { text: string }) => (
  <section className="empty">
    <p>{text}</p>
  </section>
);
