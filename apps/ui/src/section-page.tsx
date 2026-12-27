/** A section such as Movies: in full screen, or as a wall of posters. */
import type { Item, SectionId } from "@vlm/core";
import { useCallback, useMemo } from "react";
import { BrowsePage } from "./browse-page.tsx";
import { SECTION_INFO, browse, filtersIn, infoFor, isFront } from "./browsing.ts";
import { usePageCatalog } from "./catalog.ts";
import { FrontRow } from "./front-row.tsx";
import { sectionRows, type FrontRowOf } from "./front-rows.ts";
import { useLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { recall } from "./remembered.ts";
import { href, type Route } from "./route.ts";
import { usePersonalRows } from "./use-front-rows.ts";
import { useFacets } from "./watching-parts.tsx";

export function SectionPage({ route, section }: { route: Route; section: SectionId }) {
  const { ready } = useLibrary();
  const catalog = usePageCatalog(section);
  const facets = useFacets();
  const personal = usePersonalRows();
  const front = isFront(route);
  const chosen = useMemo(() => {
    const names = front ? filtersIn(route, facets) : [];
    return names.length > 0
      ? { name: names.join(", "), ...browse(catalog, recall(route), facets) }
      : null;
  }, [front, route, catalog, facets]);
  const { pool } = useMemo(
    () =>
      front
        ? browse(
            catalog,
            { page: section, id: null, query: new URLSearchParams("view=videos") },
            facets,
          )
        : { pool: [] },
    [front, catalog, section, facets],
  );
  const rows = useMemo((): FrontRowOf[] => {
    const all = sectionRows(section, pool, personal);
    return chosen?.items.length
      ? [{ id: "these", name: chosen.name, items: chosen.items }, ...all]
      : all;
  }, [section, pool, personal, chosen]);
  const { label, noun, plural } = infoFor(section, null, pool) ?? SECTION_INFO[section];
  const all = rows.at(-1)?.items.length ?? 0;
  const wallOf = useCallback(
    (item: Item) => {
      const isChosen = chosen?.items.includes(item) ?? false;
      const query = new URLSearchParams(isChosen ? route.query : undefined);
      query.set("show", "wall");
      return {
        page: section,
        href: href(section, null, query),
        count: isChosen ? chosen!.items.length : all,
        noun,
        plural,
      };
    },
    [chosen, route, section, all, noun, plural],
  );

  if (front && !ready)
    return (
      <>
        <h1>{label}</h1>
        <LibraryStatus />
      </>
    );
  if (!front || rows.length === 0) return <BrowsePage route={route} />;
  return (
    <FrontRow
      page={section}
      title={label}
      rows={rows}
      wallOf={wallOf}
      startsOver={chosen !== null}
    />
  );
}
