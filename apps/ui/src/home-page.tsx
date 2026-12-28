import { SECTIONS, sectionOf, type Item } from "@vlm/core";
import { useCallback, useMemo } from "react";
import { SECTION_INFO } from "./browsing.ts";
import { useShownCatalog } from "./catalog.ts";
import { FirstRun, useSkipped } from "./first-run.tsx";
import { FrontRow } from "./front-row.tsx";
import { homeRows } from "./front-rows.ts";
import { ICONS } from "./icons.ts";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { can } from "./platform.ts";
import { href } from "./route.ts";
import { Icon, InTopBar } from "./shell.tsx";
import { usePersonalRows } from "./use-front-rows.ts";
import { useHiddenPages } from "./categories.tsx";

const DOWNLOAD = "https://github.com/nosmoke/video-library-manager/releases/latest";

/** Everything there is to watch, a row for each section. */
export function HomePage() {
  const { ready, files } = useLibrary();
  const whole = useWholeLibrary();
  const catalog = useShownCatalog();
  const hidden = useHiddenPages();
  const personal = usePersonalRows();
  const rows = useMemo(() => homeRows(catalog, personal), [catalog, personal]);
  const wallOf = useCallback(
    (item: Item) => {
      const page = sectionOf(item);
      const { noun, plural } = SECTION_INFO[page];
      const count = catalog.items.filter((each) => each.owned && SECTIONS[page](each)).length;
      return {
        page,
        href: href(page, null, new URLSearchParams({ show: "wall" })),
        count,
        noun,
        plural,
      };
    },
    [catalog],
  );
  const isSkipped = useSkipped();
  const isNew = ready && can("scan") && whole.titles.size === 0;
  if (rows.length > 0 && !(isNew && !isSkipped))
    return (
      <>
        <InTopBar>
          <a className="pick-link" href={href("pick")} aria-label="Pick for me" title="Pick for me">
            <Icon path={ICONS.pick} />
            <span>Pick for me</span>
          </a>
        </InTopBar>
        <FrontRow page="home" title="Home" rows={rows} wallOf={wallOf} />
      </>
    );

  return (
    <>
      <header className="page-header hero">
        <h1>Home</h1>
      </header>
      <LibraryStatus />
      {ready && files.size === 0 && whole.files.size > 0 && (
        <section className="empty">
          <h2>Nothing to see in this profile</h2>
          <p>
            Its limits hide the whole library. Turn on editing in the menu, and change them where
            you switch profiles.
          </p>
        </section>
      )}
      {ready && files.size > 0 && hidden.size > 0 && (
        <section className="empty">
          <h2>Nothing to see in this profile</h2>
          <p>
            All that it has is in categories that are hidden. Show them in{" "}
            <a href={href("settings")}>Settings</a>.
          </p>
        </section>
      )}
      {isNew ? <FirstRun /> : ready && whole.files.size === 0 && <NothingYet />}
    </>
  );
}

/** On the website, or when only the videos were taken out of the library. */
function NothingYet() {
  return (
    <section className="empty">
      <h2>Your library is empty</h2>
      {can("scan") ? (
        <p>
          Choose the folders that hold your videos on the page <a href="#/this-pc">This PC</a>, and
          scan them.
        </p>
      ) : (
        <p>
          Install the{" "}
          <a href={DOWNLOAD} target="_blank" rel="noreferrer">
            Windows app
          </a>{" "}
          on the PC that holds your videos, and sign in with the same account. Its first page leads
          you through the rest, and your videos then appear here.
        </p>
      )}
    </section>
  );
}
