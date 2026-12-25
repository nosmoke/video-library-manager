/** What surrounds every page: the top bar, and the menu that opens from it. */
import { SECTIONS } from "@vlm/core";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useCatalog } from "./catalog.ts";
import { Clock } from "./clock.tsx";
import { Dialog } from "./dialog.tsx";
import { useEditing } from "./editing.ts";
import { EditingSign, EditingSwitch } from "./editing-parts.tsx";
import { toggleFullScreen, useFullScreen } from "./full-screen.ts";
import { ICONS } from "./icons.ts";
import { DEFAULT_HUE, PAGES, type Page } from "./navigation.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { usePageHue } from "./page-colors.ts";
import { appVersion, can, platform } from "./platform.ts";
import { goBack, goForward, useCanGoBack, useCanGoForward } from "./route.ts";
import { ScrollBar } from "./scroll-bar.tsx";
import { SearchBox } from "./search-box.tsx";
import { formatNumber } from "./text.ts";
import { THEMES, setTheme, useTheme, type Theme } from "./theme.ts";
import { UpdateButton } from "./update-button.tsx";
import { LimitNotice } from "./usage-page.tsx";
import { WatchingContext } from "./watching.ts";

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

export const Icon = ({ path, isFilled = false }: { path: string; isFilled?: boolean }) => (
  <svg className={isFilled ? "icon filled" : "icon"} viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

/** What a page adds to the top bar, such as the way from the artwork to all posters. */
const TopBarPlace = createContext<HTMLElement | null>(null);
export function InTopBar({ children }: { children: ReactNode }) {
  const place = use(TopBarPlace);
  return place && createPortal(children, place);
}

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
  const page = PAGES.find(({ id }) => id === current);
  usePageHue(page?.hue ?? DEFAULT_HUE);
  const main = useRef<HTMLElement>(null);
  const [own, setOwn] = useState<HTMLElement | null>(null);
  // Page Down should scroll the new page at once, but typing in the search box goes on.
  useEffect(() => {
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [place]);

  return (
    <div className="shell" data-page={current}>
      <header className="top-bar">
        <div className="side">
          <button
            className="menu-button"
            aria-haspopup="dialog"
            aria-label={page ? `Menu, now ${page.label}` : "Menu"}
            title="Menu (M)"
            onClick={() => showOverlay("menu")}
          >
            <Icon path="M4 8h16M4 16h11" />
            <span>{page?.label ?? "Menu"}</span>
          </button>
          <Steps />
        </div>
        {can("window") && <Clock />}
        <div className="side end">
          <SearchBox />
          <div className="own" ref={setOwn} />
          <UpdateButton />
          <EditingSign />
          {profile}
          {can("window") && <FullScreenButton />}
        </div>
      </header>
      <main key={place} ref={main} tabIndex={-1} className={page && "named"}>
        <LimitNotice />
        <TopBarPlace value={own}>{children}</TopBarPlace>
      </main>
      <ScrollBar key={`scroll ${place}`} of={main} />
      {useOverlay() === "menu" && <Menu current={current} databaseVersion={databaseVersion} />}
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

/** Every page, over the whole window: the ones to watch from in large letters, and the others below. */
function Menu({ current, databaseVersion }: { current: string; databaseVersion: number | null }) {
  const { items } = useCatalog();
  const counts = useMemo(() => {
    const owned = items.filter((item) => item.owned);
    return new Map(
      Object.entries(SECTIONS).map(([id, has]) => [
        id,
        (id === "trailers" ? items : owned).filter(has).length,
      ]),
    );
  }, [items]);
  const editing = useEditing();
  const hasLibrary = use(WatchingContext) !== null;
  const close = () => showOverlay(null);
  const link = (page: Page) => (
    <a
      key={page.id}
      href={`#/${page.id}`}
      style={{ "--own-hue": page.hue } as CSSProperties}
      aria-current={page.id === current ? "page" : undefined}
      onClick={close}
    >
      <Icon path={page.icon} />
      {page.label}
      {counts.get(page.id) ? (
        <small aria-hidden="true">{formatNumber(counts.get(page.id)!)}</small>
      ) : null}
    </a>
  );
  const [large, small] = [
    PAGES.filter(({ hue }) => hue !== undefined),
    PAGES.filter(({ hue, manages }) => hue === undefined && (editing || !manages)),
  ];
  return (
    <Dialog label="Menu" className="menu" onClose={close}>
      <button className="square" aria-label="Close" onClick={close}>
        <Icon path="M6 6l12 12M18 6L6 18" />
      </button>
      <nav aria-label="Main">
        <div className="large">{large.map(link)}</div>
        <div className="small">
          {small.map(link)}
          {/* Without an open library there is no PIN to ask for. */}
          {hasLibrary && <EditingSwitch before={close} />}
        </div>
      </nav>
      <Versions databaseVersion={databaseVersion} />
    </Dialog>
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
      {link && <UpdateButton />}
      <span>
        {platform === "windows" ? "Windows app" : "Website"} {appVersion}
      </span>
      {databaseVersion !== null && <span>Database {databaseVersion}</span>}
      {link && <a href="#/about">About</a>}
      <ThemeSwitch />
      {can("window") && <FullScreenButton />}
    </footer>
  );
}

/** Without a title bar, this is the way out for a mouse or a finger. */
function FullScreenButton() {
  const isOn = useFullScreen();
  const label = isOn ? "Leave full screen" : "Full screen";
  return (
    <button
      className={isOn ? "full-screen-button on" : "full-screen-button"}
      aria-label={label}
      title={label}
      onClick={toggleFullScreen}
    >
      <Icon path={isOn ? ICONS.leaveFullScreen : ICONS.fullScreen} />
    </button>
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
