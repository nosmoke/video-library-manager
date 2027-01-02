/**
 * The page that opens once a profile is chosen. Each profile decides, for every device. What it
 * opened last is remembered by each device for itself.
 */
import type { Profile } from "@vlm/core";
import { useEffect, useRef } from "react";
import { useHiddenPages } from "./categories.tsx";
import { PAGES, type Page } from "./navigation.tsx";
import { reportFailure } from "./notices.tsx";
import { setFirstPage } from "./profiles.ts";
import { href, parseRoute, replace } from "./route.ts";
import { useWatching } from "./watching.ts";

/** In place of the ID of a page, for the one that was opened last. */
const LAST_OPENED = "last";
const HOME = "home";

/** The large pages of the menu. The others manage the app, or are about a single title. */
const canBeFirst = ({ hue }: Page): boolean => hue !== undefined;
const isFirstPage = (id: string | null): id is string =>
  PAGES.some((page) => page.id === id && canBeFirst(page));

const lastKey = (uid: string, profileId: string) => `vlm.lastPage.${uid}.${profileId}`;

/**
 * Goes to the first page of a profile that is about to be entered. An address that names another
 * page than Home, such as a link, is kept. A page that the profile hides leads to Home by itself.
 */
export function openFirstPage(
  uid: string,
  { id, firstPage }: Pick<Profile, "firstPage"> & { id: string },
): void {
  const { page } = parseRoute(window.location.hash);
  if (page !== "" && page !== HOME) return;
  const first = firstPage === LAST_OPENED ? localStorage.getItem(lastKey(uid, id)) : firstPage;
  if (isFirstPage(first)) replace(href(first));
}

/**
 * Remembers the page that a profile opened last. Switching profiles leaves the page as it is, so that
 * one was not opened by the next profile. Used once.
 */
export function useLastOpened(uid: string | null, profileId: string | null, page: string): void {
  /** What was open before, or null before a profile is chosen. */
  const before = useRef<string | null>(null);
  useEffect(() => {
    const isOpened = before.current !== page;
    before.current = profileId && page;
    if (uid && profileId && isOpened && isFirstPage(page))
      localStorage.setItem(lastKey(uid, profileId), page);
  }, [uid, profileId, page]);
}

/** For the Settings page. */
export function FirstPageSetting() {
  const { profile } = useWatching();
  const hidden = useHiddenPages();
  if (!profile) return null;
  const pages = PAGES.filter((page) => canBeFirst(page) && !hidden.has(page.id));
  const { firstPage } = profile;
  const isOffered = firstPage === LAST_OPENED || pages.some(({ id }) => id === firstPage);
  return (
    <section>
      <h2>First page</h2>
      <label className="field">
        <span>
          Open this page for <bdi>{profile.name}</bdi>
        </span>
        <select
          value={isOffered ? firstPage : HOME}
          onChange={(event) =>
            void setFirstPage(profile.ref, profile.id, event.target.value).catch(
              reportFailure("The setting could not be saved. Try again in a moment."),
            )
          }
        >
          <option value={LAST_OPENED}>Last opened</option>
          {pages.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p>
        It opens when you choose this profile at the start, or after logging out, on every device.
        With “Last opened”, each device remembers for itself which of these pages this profile
        opened last.
      </p>
    </section>
  );
}
