/** The pages of the app. Add one here, and the menu, its shortcut and the command box follow. */
import type { Capability, SectionId } from "@vlm/core";
import type { ReactNode } from "react";
import { IdentificationPage } from "./identify/identification-page.tsx";
import { ReviewPage } from "./identify/review-page.tsx";
import { AboutPage } from "./about-page.tsx";
import { BackupPage } from "./backup-page.tsx";
import { BrowsePage } from "./browse-page.tsx";
import { SectionPage } from "./section-page.tsx";
import { SECTION_INFO } from "./browsing.ts";
import { DiscPage, DiscsPage } from "./discs-page.tsx";
import { WhileEditing } from "./editing-parts.tsx";
import { DvdProfilerPage } from "./dvd-profiler-page.tsx";
import { FilesPage, IgnoredPage } from "./files-page.tsx";
import { FilmSeriesPage } from "./film-series.tsx";
import { HomePage } from "./home-page.tsx";
import { ICONS } from "./icons.ts";
import { SettingsPage, ThisPcPage } from "./pages.tsx";
import { AlbumPage, PerformerPage } from "./music-pages.tsx";
import { PickPage } from "./pick-page.tsx";
import { PurchasePage, PurchasesPage } from "./purchases-page.tsx";
import { can } from "./platform.ts";
import { MissingPage } from "./releases.tsx";
import type { Route } from "./route.ts";
import { TitlePage } from "./title-page.tsx";
import { UsagePage } from "./usage-page.tsx";
import { FavoritesPage, HistoryPage, WishlistPage } from "./watching-pages.tsx";

export interface Account {
  email: string | null;
  signOut: () => void;
}

export interface PageContext {
  route: Route;
  account: Account;
  databaseVersion: number | null;
}

export interface Page {
  /** Its address, `#/id`. */
  id: string;
  label: string;
  /** An SVG path in a 24 × 24 box, drawn as lines. */
  icon: string;
  /** The color of the page, as a hue in degrees. Pages without one are smaller in the menu. */
  hue?: number;
  /** Pages that need an ability are left out where it is missing. */
  needs?: Capability;
  /** Changes the library or the app, so it is hidden until editing is on. */
  manages?: boolean;
  /** The letter to press after G. F, H and L are for Favorites, History and Wishlist. */
  goKey?: string;
  render: (context: PageContext) => ReactNode;
}

const section = (id: SectionId, goKey: string, hue: number, icon: string): Page => ({
  id,
  hue,
  label: SECTION_INFO[id].label,
  icon,
  goKey,
  render: ({ route }) => <SectionPage route={route} section={id} />,
});

const ALL_PAGES: Page[] = [
  {
    id: "home",
    hue: 275,
    label: "Home",
    icon: "M3 11 12 4l9 7v9h-6v-6H9v6H3z",
    goKey: "o",
    render: () => <HomePage />,
  },
  {
    id: "pick",
    hue: 10,
    label: "Pick for me",
    icon: ICONS.pick,
    goKey: "j",
    render: ({ route }) => <PickPage route={route} />,
  },
  section(
    "movies",
    "m",
    32,
    "M4 5h16v14H4zM8 5v14M16 5v14M4 12h16M4 8.5h4M4 15.5h4M16 8.5h4M16 15.5h4",
  ),
  section("series", "s", 260, "M3 7h18v12H3zM8 3l4 4 4-4"),
  section(
    "web-series",
    "w",
    175,
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 9h17M3.5 15h17M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18",
  ),
  section("shorts", "c", 200, "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l2.5 2.5"),
  section("trailers", "t", 295, "M4 10h16v10H4zM4 10l1-5 15-1v3zM9 5l2 4M14 4.5l2 4"),
  section(
    "music",
    "v",
    355,
    "M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z",
  ),
  section(
    "musicals",
    "y",
    315,
    "M3 4h18M4 4c0 6-1 9-1 12 3 0 5-4 6-12M20 4c0 6 1 9 1 12-3 0-5-4-6-12M3 20h18",
  ),
  section(
    "stand-up",
    "d",
    55,
    "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6",
  ),
  section("home-videos", "p", 150, "M3 7h12v10H3zM15 11l6-3v8l-6-3z"),
  section("other", "e", 110, "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"),
  {
    id: "missing",
    hue: 330,
    label: "Missing",
    icon: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M12 12.5v5M9.5 15h5",
    goKey: "n",
    render: () => <MissingPage />,
  },
  {
    id: "discs",
    hue: 130,
    label: "Discs",
    icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6.5 12A5.5 5.5 0 0 1 12 6.5",
    goKey: "b",
    render: ({ route }) => <DiscsPage route={route} />,
  },
  {
    id: "favorites",
    hue: 80,
    label: "Favorites",
    icon: ICONS.star,
    goKey: "f",
    render: () => <FavoritesPage />,
  },
  {
    id: "wishlist",
    hue: 225,
    label: "Wishlist",
    icon: ICONS.wishlist,
    goKey: "l",
    render: () => <WishlistPage />,
  },
  {
    id: "history",
    hue: 285,
    label: "History",
    icon: ICONS.history,
    goKey: "h",
    render: ({ route }) => <HistoryPage route={route} />,
  },
  {
    id: "files",
    label: "Files",
    manages: true,
    icon: "M3 6h7l2 2h9v11H3zM3 11h18",
    goKey: "i",
    render: ({ route }) => <FilesPage route={route} />,
  },
  {
    id: "ignored",
    label: "Ignored",
    manages: true,
    icon: ICONS.ignored,
    goKey: "x",
    render: ({ route }) => <IgnoredPage route={route} />,
  },
  {
    id: "review",
    label: "Review",
    manages: true,
    icon: "M5 4h14v16H5zM9 9l1.5 1.5L14 7M9 15h6",
    goKey: "r",
    render: ({ route }) => <ReviewPage route={route} />,
  },
  {
    id: "identification",
    label: "Identification",
    manages: true,
    icon: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20M8 10.5h5M10.5 8v5",
    needs: "identify",
    render: () => <IdentificationPage />,
  },
  {
    id: "this-pc",
    label: "This PC",
    manages: true,
    icon: "M3 5h18v11H3zM9 20h6M12 16v4",
    needs: "local-settings",
    render: () => <ThisPcPage />,
  },
  {
    id: "purchases",
    label: "YouTube purchases",
    manages: true,
    icon: "M3 6h18v12H3zM10 9v6l5-3z",
    render: () => <PurchasesPage />,
  },
  {
    id: "backup",
    label: "Backup",
    manages: true,
    icon: "M4 4h16v5H4zM5 9v11h14V9M12 11v6M9.5 14.5 12 17l2.5-2.5",
    goKey: "k",
    render: () => <BackupPage />,
  },
  {
    id: "usage",
    label: "Usage",
    icon: "M4 20V10M10 20V4M16 20v-7M21 20H2",
    goKey: "u",
    render: () => <UsagePage />,
  },
  {
    id: "settings",
    label: "Settings",
    icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
    goKey: ",",
    render: ({ account }) => <SettingsPage account={account} />,
  },
  {
    id: "about",
    label: "About",
    icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8v.01",
    goKey: "a",
    render: ({ databaseVersion }) => <AboutPage databaseVersion={databaseVersion} />,
  },
];

/** For pages without a hue of their own. */
export const DEFAULT_HUE = 275;

/** Reached from other pages, so not in the menu. */
const HIDDEN_PAGES: Record<string, Page["render"]> = {
  search: ({ route }) => <BrowsePage route={route} />,
  album: ({ route }) => <AlbumPage route={route} />,
  performer: ({ route }) => <PerformerPage route={route} />,
  films: ({ route }) => <FilmSeriesPage route={route} />,
  disc: ({ route }) => <DiscPage key={route.id} route={route} />,
  purchase: ({ route }) => (
    <WhileEditing>
      <PurchasePage key={route.id} route={route} />
    </WhileEditing>
  ),
  ...(can("dvd-profiler") && {
    "dvd-profiler": () => (
      <WhileEditing>
        <DvdProfilerPage />
      </WhileEditing>
    ),
  }),
  title: ({ route }) => <TitlePage route={route} />,
  file: ({ route }) => <TitlePage route={route} />,
};

export const PAGES = ALL_PAGES.filter((page) => !page.needs || can(page.needs));

/** What an address shows. An unknown one, or one this app does not have, shows Home. */
export function findPage({ page }: Route): { id: string; render: Page["render"] } {
  const hidden = Object.hasOwn(HIDDEN_PAGES, page) ? HIDDEN_PAGES[page] : undefined;
  if (hidden) return { id: page, render: hidden };
  const { id, manages, render } = PAGES.find((each) => each.id === page) ?? PAGES[0]!;
  return {
    id,
    render: manages ? (context) => <WhileEditing>{render(context)}</WhileEditing> : render,
  };
}
