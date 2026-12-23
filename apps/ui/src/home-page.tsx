import { SECTIONS, sortItems, type Item, type SectionId } from "@vlm/core";
import { useMemo } from "react";
import { SECTION_INFO } from "./browsing.ts";
import { useCatalog } from "./catalog.ts";
import { countOf } from "./format.ts";
import type { GridShape } from "./grid.tsx";
import { useLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { can } from "./platform.ts";
import { Card } from "./poster.tsx";
import { href } from "./route.ts";
import { ContinueWatching } from "./watching-parts.tsx";

/** The sections that get a row on Home, when they have anything. */
const ROWS: SectionId[] = ["movies", "series", "stand-up", "music", "shorts", "home-videos"];
const ROW_LENGTH = 24;

export function HomePage() {
  const { ready, files } = useLibrary();
  const catalog = useCatalog();
  const rows = useMemo(() => {
    const newest = sortItems(
      catalog.items.filter((item) => item.owned),
      "added",
      true,
    );
    return ROWS.map((section) => {
      const items = newest.filter(SECTIONS[section]);
      return { section, count: items.length, items: items.slice(0, ROW_LENGTH) };
    }).filter(({ count }) => count > 0);
  }, [catalog]);

  return (
    <>
      <h1>Home</h1>
      <LibraryStatus />
      <ContinueWatching />
      {ready && files.size === 0 && (
        <section className="empty">
          <h2>Your library is empty</h2>
          <p>
            {can("scan")
              ? "Choose your video folders and scan them, and your videos appear here."
              : "Choose your video folders and scan them in the Windows app, and your videos appear here."}
          </p>
        </section>
      )}
      {rows.map(({ section, count, items }) => {
        const { label, noun, plural, shape } = SECTION_INFO[section];
        return (
          <PosterRow
            key={section}
            title={`New in ${section === "series" ? label : label.toLowerCase()}`}
            link={{
              label: `All ${countOf(count, noun, plural)}`,
              href: href(section, null, new URLSearchParams({ sort: "added" })),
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
  items: Item[];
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
            <Card item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}
