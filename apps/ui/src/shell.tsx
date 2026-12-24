/** What surrounds every page: the menu, the top bar and the versions. */
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { ICONS } from "./icons.ts";
import { DEFAULT_HUE, PAGES, phoneBar, type Page } from "./navigation.tsx";
import { usePageHue } from "./page-colors.ts";
import { appVersion, platform } from "./platform.ts";
import { goBack, goForward, useCanGoBack, useCanGoForward } from "./route.ts";
import { SearchBox } from "./search-box.tsx";
import { THEMES, setTheme, useTheme, type Theme } from "./theme.ts";
import { UpdateButton } from "./update-button.tsx";
import { LimitNotice } from "./usage-page.tsx";

const phone = window.matchMedia("(max-width: 720px)");

/** For what CSS alone cannot do. Must match the width in styles.css. */
export const useIsPhone = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      phone.addEventListener("change", listener);
      return () => phone.removeEventListener("change", listener);
    },
    () => phone.matches,
  );

export const Icon = ({ path }: { path: string }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

const PageLink = ({ page, current }: { page: Page; current: string }) => (
  <a
    href={`#/${page.id}`}
    className={page.hue === undefined ? "gray" : undefined}
    style={{ "--own-hue": page.hue } as React.CSSProperties}
    aria-current={page.id === current ? "page" : undefined}
  >
    <span className="page-icon">
      <Icon path={page.icon} />
    </span>
    {page.label}
  </a>
);

export function Shell({
  current,
  place,
  databaseVersion,
  profile,
  children,
}: {
  /** The page to mark in the menu. */
  current: string;
  /** Changes when something else is shown, which then starts at the top. */
  place: string;
  databaseVersion: number | null;
  /** The button that shows and switches the profile. */
  profile: ReactNode;
  children: ReactNode;
}) {
  const isPhone = useIsPhone();
  usePageHue(PAGES.find(({ id }) => id === current)?.hue ?? DEFAULT_HUE);
  const main = useRef<HTMLElement>(null);
  // Page Down should scroll the new page at once, but typing in the search box goes on.
  useEffect(() => {
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [place]);

  return (
    <div className="shell">
      {isPhone ? (
        <PhoneMenu current={current} />
      ) : (
        <nav aria-label="Main">
          <span className="brand">
            <img src="/icon-small.png" alt="" width="28" height="28" />
            Video Library
          </span>
          {PAGES.map((page, index) => (
            <span
              key={page.id}
              className={
                index > 0 && PAGES[index - 1]!.group !== page.group ? "new-group" : undefined
              }
            >
              <PageLink page={page} current={current} />
            </span>
          ))}
        </nav>
      )}
      <header className="top-bar">
        <Steps />
        <SearchBox />
        {profile}
      </header>
      <main key={place} ref={main} tabIndex={-1}>
        <LimitNotice />
        {children}
      </main>
      <Versions databaseVersion={databaseVersion} />
    </div>
  );
}

/** Back and forward, for a mouse or a finger. */
function Steps() {
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();
  return (
    <div className="steps">
      <button aria-label="Back" title="Back" disabled={!canGoBack} onClick={goBack}>
        <Icon path={ICONS.back} />
      </button>
      <button aria-label="Forward" title="Forward" disabled={!canGoForward} onClick={goForward}>
        <Icon path={ICONS.forward} />
      </button>
    </div>
  );
}

function PhoneMenu({ current }: { current: string }) {
  const { bar, more } = phoneBar(PAGES);
  const sheet = useRef<HTMLDialogElement>(null);
  return (
    <>
      <nav aria-label="Main">
        {bar.map((page) => (
          <PageLink key={page.id} page={page} current={current} />
        ))}
        {more.length > 0 && (
          <button
            aria-haspopup="dialog"
            className={more.some((page) => page.id === current) ? "gray current" : "gray"}
            onClick={() => sheet.current?.showModal()}
          >
            <span className="page-icon">
              <Icon path="M5 12h.01M12 12h.01M19 12h.01" />
            </span>
            More
          </button>
        )}
      </nav>
      <dialog
        ref={sheet}
        className="sheet menu-sheet"
        aria-label="More pages"
        // A tap on a page, or outside the sheet, closes it.
        onClick={() => sheet.current?.close()}
      >
        {more.map((page) => (
          <PageLink key={page.id} page={page} current={current} />
        ))}
      </dialog>
    </>
  );
}

export function Versions({
  databaseVersion,
  link,
}: {
  databaseVersion: number | null;
  link?: boolean;
}) {
  return (
    <footer>
      <UpdateButton />
      <span>
        {platform === "windows" ? "Windows app" : "Website"} {appVersion}
      </span>
      {databaseVersion !== null && <span>Database {databaseVersion}</span>}
      {link && <a href="#/about">About</a>}
      <ThemeSwitch />
    </footer>
  );
}

function ThemeSwitch() {
  const theme = useTheme();
  return (
    <div className="theme-switch" role="group" aria-label="Theme" data-arrows>
      {(Object.keys(THEMES) as Theme[]).map((id) => (
        <button
          key={id}
          aria-label={THEMES[id]}
          title={THEMES[id]}
          aria-pressed={id === theme}
          onClick={() => setTheme(id)}
        >
          <Icon path={ICONS[id]} />
        </button>
      ))}
    </div>
  );
}
