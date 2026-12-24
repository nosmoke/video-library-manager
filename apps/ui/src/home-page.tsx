import { SECTIONS, sortItems, gather, type Shown, type SectionId } from "@vlm/core";
import { useMemo } from "react";
import { infoFor } from "./browsing.ts";
import { useCatalog } from "./catalog.ts";
import { plural } from "./text.ts";
import type { GridShape } from "./grid.tsx";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { usePosterColors } from "./page-colors.ts";
import { can } from "./platform.ts";
import { ShownCard } from "./poster.tsx";
import { ReleasesRow } from "./releases.tsx";
import { href } from "./route.ts";
import { ContinueWatching } from "./watching-parts.tsx";

/** The sections that get a row on Home, when they have anything. */
const ROWS: SectionId[] = [
  "movies",
  "series",
  "web-series",
  "stand-up",
  "music",
  "shorts",
  "home-videos",
  "other",
];
const ROW_TITLES: Partial<Record<SectionId, string>> = {
  series: "New in TV series",
  other: "Other new videos",
};
const ROW_LENGTH = 24;

export function HomePage() {
  const { ready, files } = useLibrary();
  const whole = useWholeLibrary();
  const catalog = useCatalog();
  const rows = useMemo(() => {
    const newest = sortItems(
      catalog.items.filter((item) => item.owned),
      "added",
      true,
    );
    return ROWS.map((section) => {
      const items = newest.filter(SECTIONS[section]);
      const shown = section === "movies" ? gather(catalog, items, "added", true) : items;
      const info = infoFor(section, section === "music" ? "videos" : null, items)!;
      return { section, info, count: items.length, items: shown.slice(0, ROW_LENGTH) };
    }).filter(({ count }) => count > 0);
  }, [catalog]);

  const newest = useMemo(() => {
    const longest = Math.max(0, ...rows.map(({ items }) => items.length));
    // The first of every row, then the second.
    return Array.from({ length: longest }, (_, i) => rows.flatMap(({ items }) => items[i] ?? []))
      .flat()
      .slice(0, 6);
  }, [rows]);
  usePosterColors(newest);

  return (
    <>
      <header className="page-header hero">
        <h1>Home</h1>
      </header>
      <LibraryStatus />
      <ContinueWatching />
      <ReleasesRow />
      {ready && files.size === 0 && whole.files.size > 0 && (
        <section className="empty">
          <h2>Nothing to see in this profile</h2>
          <p>Its limits hide the whole library. Change them where you switch profiles.</p>
        </section>
      )}
      {ready && whole.files.size === 0 && (
        <section className="empty">
          <h2>Your library is empty</h2>
          {can("scan") ? (
            <p>
              Choose the folders that hold your videos on the page <a href="#/this-pc">This PC</a>,
              and scan them.
            </p>
          ) : (
            <p>
              Open the Windows app on the PC that holds your videos, choose their folders and scan
              them. They then appear here.
            </p>
          )}
        </section>
      )}
      {rows.map(({ section, info, count, items }) => {
        const { label, noun, plural: many, shape } = info;
        return (
          <PosterRow
            key={section}
            title={ROW_TITLES[section] ?? `New in ${label.toLowerCase()}`}
            link={{
              label: `All ${plural(count, noun, many)}`,
              href: href(
                section,
                null,
                new URLSearchParams({
                  sort: "added",
                  ...(section === "music" ? { view: "videos" } : {}),
                }),
              ),
            }}
            items={items}
            shape={shape}
          />
        );
      })}
    </>
  );
}

/** One line of posters that scrolls sideways. */
export function PosterRow({
  title,
  link,
  items,
  shape,
}: {
  title: string;
  link?: { label: string; href: string };
  items: readonly Shown[];
  shape: GridShape;
}) {
  return (
    <section className="poster-row" data-arrows>
      <header>
        <h2>{title}</h2>
        {link && <a href={link.href}>{link.label}</a>}
      </header>
      <ul className={`shape-${shape}`}>
        {items.map((item) => (
          <li key={item.key}>
            <ShownCard item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}
