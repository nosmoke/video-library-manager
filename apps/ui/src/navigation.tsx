/** The pages of the app. Add one here, and the menu, its shortcut and the command box follow. */
import type { Capability } from "@vlm/core";
import type { ReactNode } from "react";
import { IdentificationPage } from "./identify/identification-page.tsx";
import { ReviewPage } from "./identify/review-page.tsx";
import { AboutPage } from "./about-page.tsx";
import { FilesPage } from "./files-page.tsx";
import { HomePage, SettingsPage, ThisPcPage } from "./pages.tsx";
import { can } from "./platform.ts";
import type { Route } from "./route.ts";
import { UsagePage } from "./usage-page.tsx";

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
  /** Groups are separated in the menu. */
  group: "library" | "personal" | "app";
  /** Pages that need an ability are left out where it is missing. */
  needs?: Capability;
  /** The letter to press after G. */
  goKey?: string;
  /** On a phone, up to four pages stay in the bar and the others are under More. */
  inPhoneBar?: boolean;
  render: (context: PageContext) => ReactNode;
}

const ALL_PAGES: Page[] = [
  {
    id: "home",
    label: "Home",
    icon: "M3 11 12 4l9 7v9h-6v-6H9v6H3z",
    group: "library",
    goKey: "o",
    inPhoneBar: true,
    render: () => <HomePage />,
  },
  {
    id: "files",
    label: "Files",
    icon: "M3 6h7l2 2h9v11H3zM3 11h18",
    group: "library",
    goKey: "f",
    inPhoneBar: true,
    render: ({ route }) => <FilesPage route={route} />,
  },
  {
    id: "review",
    label: "Review",
    icon: "M5 4h14v16H5zM9 9l1.5 1.5L14 7M9 15h6",
    group: "library",
    goKey: "r",
    render: () => <ReviewPage />,
  },
  {
    id: "identification",
    label: "Identification",
    icon: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20M8 10.5h5M10.5 8v5",
    group: "app",
    needs: "identify",
    render: () => <IdentificationPage />,
  },
  {
    id: "this-pc",
    label: "This PC",
    icon: "M3 5h18v11H3zM9 20h6M12 16v4",
    group: "app",
    needs: "local-settings",
    render: () => <ThisPcPage />,
  },
  {
    id: "usage",
    label: "Usage",
    icon: "M4 20V10M10 20V4M16 20v-7M21 20H2",
    group: "app",
    goKey: "u",
    render: () => <UsagePage />,
  },
  {
    id: "settings",
    label: "Settings",
    icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
    group: "app",
    goKey: ",",
    render: ({ account }) => <SettingsPage account={account} />,
  },
  {
    id: "about",
    label: "About",
    icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8v.01",
    group: "app",
    goKey: "a",
    render: ({ databaseVersion }) => <AboutPage databaseVersion={databaseVersion} />,
  },
];

export const PAGES = ALL_PAGES.filter((page) => !page.needs || can(page.needs));

/** The most a phone's bar holds, More included. */
const PHONE_BAR = 5;

/** Splits the pages into those in a phone's bar and those under More. */
export function phoneBar(pages: Page[]): { bar: Page[]; more: Page[] } {
  if (pages.length <= PHONE_BAR) return { bar: pages, more: [] };
  const bar = pages.filter((page) => page.inPhoneBar).slice(0, PHONE_BAR - 1);
  return { bar, more: pages.filter((page) => !bar.includes(page)) };
}
