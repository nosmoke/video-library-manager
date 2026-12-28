import { targetKey, type ItemTarget } from "@vlm/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useShownCatalog } from "./catalog.ts";
import { Grid } from "./grid.tsx";
import { useWholeLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { notify, reportFailure } from "./notices.tsx";
import { usePosterColors } from "./page-colors.ts";
import {
  deleteHistoryEntry,
  markedTargets,
  onHistoryRestored,
  readHistory,
  restoreHistoryEntry,
  type NamedHistoryEntry,
  type ProfileRef,
} from "./profiles.ts";
import { href, type Route } from "./route.ts";
import { StatisticsView, isVisible } from "./statistics-view.tsx";
import { fileName, localDay, viewingName } from "./watching.ts";
import { plural } from "./text.ts";
import { useCommands } from "./watching-parts.tsx";

export const FavoritesPage = () => (
  <MarkedPage
    kind="favoriteAt"
    title="Favorites"
    empty="Star a movie, a series or any other video, and it appears here. The shortcut is S."
  />
);

export const WishlistPage = () => (
  <MarkedPage
    kind="wishlistAt"
    title="Wishlist"
    empty="Add what you want to watch later, and it appears here. The shortcut is L."
  />
);

function MarkedPage({
  kind,
  title,
  empty,
}: {
  kind: "favoriteAt" | "wishlistAt";
  title: string;
  empty: string;
}) {
  const { library, watching } = useCommands();
  const { byKey } = useShownCatalog();
  const items = useMemo(
    () =>
      markedTargets(watching.items, kind).flatMap((target) => byKey.get(targetKey(target)) ?? []),
    [watching.items, kind, byKey],
  );
  usePosterColors(items);
  const loading = !watching.ready || !library.ready;
  return (
    <>
      <header className="page-header hero">
        <h1>{title}</h1>
        <p role="status">{loading ? "Loading…" : plural(items.length, "title")}</p>
      </header>
      <LibraryStatus />
      {items.length > 0 && <Grid items={items} groupOf={null} />}
      {!loading && items.length === 0 && (
        <section className="empty">
          <h2>Nothing here yet</h2>
          <p>{empty}</p>
        </section>
      )}
    </>
  );
}

/** What was watched, one by one or added up. */
export function HistoryPage({ route }: { route: Route }) {
  const { watching } = useCommands();
  const ref = watching.profile?.ref;
  const isStatistics = route.id === "statistics";
  return (
    <>
      <h1>History</h1>
      <nav className="review-tabs" aria-label="History">
        <a href={href("history")} aria-current={isStatistics ? undefined : "page"}>
          Viewings
        </a>
        <a href={href("history", "statistics")} aria-current={isStatistics ? "page" : undefined}>
          Statistics
        </a>
      </nav>
      {/* Starts again for another profile, so that entries never mix. */}
      {!ref ? (
        <p role="status">Loading…</p>
      ) : isStatistics ? (
        <StatisticsView key={ref.profileId} profile={ref} year={route.query.get("year")} />
      ) : (
        <History key={ref.profileId} profile={ref} />
      )}
    </>
  );
}

function History({ profile }: { profile: ProfileRef }) {
  const { library } = useCommands();
  const whole = useWholeLibrary();
  const [entries, setEntries] = useState<NamedHistoryEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const { db, uid, profileId } = profile;

  const load = useCallback(
    (after: number | null, isCurrent: () => boolean = () => true) =>
      readHistory({ db, uid, profileId }, after).then(
        (page) => {
          if (!isCurrent()) return;
          setEntries((before) => (after === null ? page.entries : [...before, ...page.entries]));
          setNext(page.next);
          setState("ready");
        },
        (error: unknown) => {
          console.warn("The history could not be read", error);
          if (isCurrent()) setState("failed");
        },
      ),
    [db, uid, profileId],
  );
  useEffect(() => {
    let current = true;
    void load(null, () => current);
    return () => {
      current = false;
    };
  }, [load]);

  useEffect(
    () =>
      onHistoryRestored((owner, entry) => {
        if (owner.uid !== uid || owner.profileId !== profileId) return;
        // "Show older" will bring one that is further down than what is loaded.
        if (next !== null && entry.startedAt < next) return;
        setEntries((before) =>
          [...before.filter(({ id }) => id !== entry.id), entry].toSorted(
            (a, b) => b.startedAt - a.startedAt,
          ),
        );
      }),
    [uid, profileId, next],
  );

  function loadFrom(after: number | null) {
    setState("loading");
    void load(after);
  }

  function remove(entry: NamedHistoryEntry, name: string) {
    setEntries((before) => before.filter(({ id }) => id !== entry.id));
    deleteHistoryEntry(profile, entry.id).catch(
      reportFailure("The entry could not be removed. Try again in a moment."),
    );
    const undo = () =>
      void restoreHistoryEntry(profile, entry).catch(
        reportFailure("The entry could not be put back. Try again in a moment."),
      );
    notify({
      text: `Removed ${name} from the history`,
      actions: [{ label: "Undo", run: undo }],
    });
  }

  const visible = entries.filter(isVisible(library, whole));
  const days = new Map<string, NamedHistoryEntry[]>();
  for (const entry of visible) {
    const day = localDay(new Date(entry.startedAt));
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return (
    <>
      {state === "ready" && visible.length === 0 && next === null && (
        <section className="empty">
          <h2>Nothing here yet</h2>
          <p>Videos appear here when you play them or mark them as watched.</p>
        </section>
      )}
      {[...days].map(([day, viewings]) => (
        <section key={day}>
          <h2>{describeDay(viewings[0]!.startedAt)}</h2>
          <ul className="rows">
            {viewings.map((entry) => {
              const file = entry.fileId ? library.files.get(entry.fileId) : undefined;
              // It may have moved to another title since.
              const target = targetOf({ ...entry, titleId: file?.titleId ?? entry.titleId });
              const name =
                file && entry.fileId
                  ? fileName(library, { ...file, id: entry.fileId })
                  : target
                    ? viewingName(library, target, entry.watchKey)
                    : "No longer in the library";
              return (
                <li key={entry.id} data-target={target ? targetKey(target) : undefined}>
                  {target ? (
                    <a href={href(target.type, target.id)}>
                      <bdi>{name}</bdi>
                    </a>
                  ) : (
                    <span>{name}</span>
                  )}
                  <span className="quiet-text">{describeViewing(entry)}</span>
                  <button aria-label={`Remove ${name}`} onClick={() => remove(entry, name)}>
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {state === "loading" && <p role="status">Loading…</p>}
      {state === "failed" && (
        <p role="alert">
          The history could not be loaded.{" "}
          <button onClick={() => loadFrom(entries.length > 0 ? next : null)}>Try again</button>
        </p>
      )}
      {state === "ready" && next !== null && (
        <button onClick={() => loadFrom(next)}>Show older</button>
      )}
    </>
  );
}

function targetOf({ titleId, fileId }: NamedHistoryEntry): ItemTarget | null {
  if (titleId) return { type: "title", id: titleId };
  return fileId ? { type: "file", id: fileId } : null;
}

export function describeDay(time: number, now = new Date()): string {
  const day = localDay(new Date(time));
  if (day === localDay(now)) return "Today";
  if (day === localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)))
    return "Yesterday";
  return new Date(time).toLocaleDateString("en", { dateStyle: "full" });
}

export function describeViewing(
  entry: Pick<NamedHistoryEntry, "startedAt" | "watchedSeconds" | "completed">,
): string {
  if (entry.watchedSeconds === null) return "Marked by hand";
  const time = new Date(entry.startedAt).toLocaleTimeString("en", { timeStyle: "short" });
  if (entry.completed) return `${time}, watched`;
  const minutes = Math.round(entry.watchedSeconds / 60);
  return minutes > 0 ? `${time}, ${minutes} min` : `${time}, started`;
}
