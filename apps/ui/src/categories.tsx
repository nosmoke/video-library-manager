/** The categories that each profile shows, such as Movies and Discs, and the Settings for them. */
import { isCategory, type CategoryId } from "@vlm/core";
import { use, useEffect, type ReactNode } from "react";
import { useActions } from "./actions.ts";
import { useEditing } from "./editing.ts";
import { PAGES } from "./navigation.tsx";
import { reportFailure } from "./notices.tsx";
import { showCategory } from "./profiles.ts";
import { go, href, replace } from "./route.ts";
import { Icon } from "./shell.tsx";
import { WatchingContext, useWatching } from "./watching.ts";

const NONE: ReadonlySet<string> = new Set();

/** The pages that this profile does not show. Empty until a library is open. */
export const useHiddenPages = (): ReadonlySet<string> => use(WatchingContext)?.hidden ?? NONE;

/** The actions that open each page. Used once, by App, inside the profile. */
export function GoToActions() {
  const hidden = useHiddenPages();
  const editing = useEditing();
  useActions(
    PAGES.map(({ id, label, goKey, manages }) => ({
      id: `go-${id}`,
      label: `Go to ${label}`,
      group: "Go to",
      keys: goKey ? [`g ${goKey}`] : [],
      available: editing || !manages,
      silent: hidden.has(id),
      run: () => go(href(id)),
    })),
  );
  return null;
}

/** Goes to Home instead of a hidden page, such as after switching profiles or from an old link. */
export function UnlessHidden({ page, children }: { page: string; children: ReactNode }) {
  const isHidden = useHiddenPages().has(page);
  useEffect(() => {
    if (isHidden) replace(href("home"));
  }, [isHidden]);
  return isHidden ? null : children;
}

/** A link to a page, unless this profile hides it. */
export function PageLink({ page, children }: { page: CategoryId; children: ReactNode }) {
  return useHiddenPages().has(page) ? null : <a href={href(page)}>{children}</a>;
}

/** For the Settings page. */
export function CategorySettings() {
  const { profile, hidden } = useWatching();
  const change = (id: CategoryId, isShown: boolean) => {
    if (!profile) return;
    showCategory(profile.ref, profile.id, id, isShown).catch(
      reportFailure("The setting could not be saved. Try again in a moment."),
    );
  };
  return (
    <section>
      <h2>Categories</h2>
      <p>
        Choose what {profile ? <bdi>{profile.name}</bdi> : "this profile"} sees, on every device.
        The titles of a hidden category are also left out of Home, Pick for me, Favorites, Wishlist
        and search. Nothing is deleted, and all of it returns when you show the category again.
      </p>
      <div className="categories" role="group" aria-label="Categories">
        {PAGES.map(
          ({ id, label, icon }) =>
            isCategory(id) && (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={!hidden.has(id)}
                  disabled={!profile}
                  onChange={({ target }) => change(id, target.checked)}
                />
                <Icon path={icon} />
                {label}
              </label>
            ),
        )}
      </div>
    </section>
  );
}
