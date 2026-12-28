/** The history of a profile added up: how much, when, what and with whom. */
import {
  LEAD_MS,
  spanOf,
  statisticsOf,
  type Counted,
  type HistoryEntry,
  type Item,
  type Statistics,
} from "@vlm/core";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useCatalog } from "./catalog.ts";
import { GridOf } from "./grid.tsx";
import { useWholeLibrary, type LibraryIndex } from "./library-index.ts";
import { usePosterColors } from "./page-colors.ts";
import { Card } from "./poster.tsx";
import { firstViewing, onHistoryRestored, readViewings, type ProfileRef } from "./profiles.ts";
import { href } from "./route.ts";
import { formatNumber, plural } from "./text.ts";
import { useCommands } from "./watching-parts.tsx";

/** What the profile may not see is left out. What is gone for everyone is still there. */
export const isVisible =
  (library: LibraryIndex, whole: LibraryIndex) =>
  ({ titleId, fileId }: Pick<HistoryEntry, "titleId" | "fileId">): boolean =>
    fileId && whole.ignored.has(fileId)
      ? false
      : titleId
        ? library.titles.has(titleId) || !whole.titles.has(titleId)
        : !fileId || library.files.has(fileId) || !whole.files.has(fileId);

/** "12 h 5 min" */
export function describeTime(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes === 0) return seconds > 0 ? "under 1 min" : "0 min";
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 && `${formatNumber(hours)} h`, rest > 0 && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}

const ALL = "all";
const SHOWN = 8;
const SHOWN_TITLES = 12;

/** `year` is from the address: a year, "all", or null for this year. */
export function StatisticsView({ profile, year }: { profile: ProfileRef; year: string | null }) {
  const { db, uid, profileId } = profile;
  const [thisYear] = useState(() => new Date().getFullYear());
  const chosen =
    year === ALL ? null : year !== null && /^\d{4}$/.test(year) ? Number(year) : thisYear;
  const [firstYear, setFirstYear] = useState(thisYear);
  const [attempt, setAttempt] = useState(0);
  const wanted = `${chosen ?? ALL} ${attempt}`;
  const [found, setFound] = useState<
    ({ wanted: string } & Partial<Awaited<ReturnType<typeof readViewings>>>) | null
  >(null);

  useEffect(() => {
    let gone = false;
    firstViewing({ db, uid, profileId }).then(
      (at) => {
        if (!gone && at !== null) setFirstYear(new Date(at).getFullYear());
      },
      (error: unknown) => console.warn("The first viewing could not be read", error),
    );
    return () => {
      gone = true;
    };
  }, [db, uid, profileId]);

  useEffect(() => {
    let gone = false;
    const { from, to } = spanOf(chosen);
    readViewings({ db, uid, profileId }, { from: Math.max(0, from - LEAD_MS), to }).then(
      (viewings) => {
        if (!gone) setFound({ wanted, ...viewings });
      },
      (error: unknown) => {
        console.warn("The history could not be read", error);
        if (!gone) setFound({ wanted });
      },
    );
    return () => {
      gone = true;
    };
  }, [db, uid, profileId, chosen, wanted]);

  // Counted on the server, so it has to be saved first. A failure is reported where it was put back.
  useEffect(
    () =>
      onHistoryRestored((owner, _entry, saved) => {
        if (owner.uid !== uid || owner.profileId !== profileId) return;
        saved.then(
          () => setAttempt((before) => before + 1),
          () => {},
        );
      }),
    [uid, profileId],
  );

  const years = Array.from(
    { length: Math.max(1, thisYear - firstYear + 1) },
    (_, index) => thisYear - index,
  );
  const choice = (label: string, value: string, isChosen: boolean) => (
    <a
      key={value}
      href={href("history", "statistics", new URLSearchParams({ year: value }))}
      aria-current={isChosen ? "page" : undefined}
    >
      {label}
    </a>
  );
  const isLoaded = found?.wanted === wanted;
  return (
    <div className="statistics">
      {years.length > 1 && (
        <nav className="years" aria-label="Year">
          {years.map((one) => choice(String(one), String(one), one === chosen))}
          {choice("All years", ALL, chosen === null)}
        </nav>
      )}
      {!isLoaded ? (
        <p role="status">Loading…</p>
      ) : found.entries ? (
        <Summary entries={found.entries} year={chosen} isCurrent={found.isCurrent ?? true} />
      ) : (
        <p role="alert">
          The history could not be loaded.{" "}
          <button onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </p>
      )}
    </div>
  );
}

const titleCard = ({ item, more }: { item: Item; more: string }) => (
  <Card item={item} more={more} />
);

function Summary({
  entries,
  year,
  isCurrent,
}: {
  entries: HistoryEntry[];
  year: number | null;
  isCurrent: boolean;
}) {
  const { library, watching } = useCommands();
  const whole = useWholeLibrary();
  const { byKey } = useCatalog();
  const threshold = watching.shared.watchedThreshold;
  const all = useMemo(
    () => statisticsOf(entries.filter(isVisible(library, whole)), library, year, threshold),
    [entries, library, whole, year, threshold],
  );
  const top = useMemo(
    () =>
      all.titles
        .flatMap(({ id, seconds, episodes }) => {
          const item = byKey.get(`title_${id}`);
          // There is little room under a poster.
          const time = seconds < 36_000 ? describeTime(seconds) : `${Math.round(seconds / 3600)} h`;
          const more = [time, episodes > 0 && plural(episodes, "episode")];
          return item ? [{ key: item.key, item, more: more.filter(Boolean).join(" · ") }] : [];
        })
        .slice(0, SHOWN_TITLES),
    [all, byKey],
  );
  usePosterColors(useMemo(() => top.map(({ item }) => item), [top]));

  const offline = !isCurrent && (
    <p role="status">There is no connection, so the latest viewings may be missing.</p>
  );
  if (!library.ready) return <p role="status">Loading…</p>;
  if (all.seconds === 0 && all.byHand === 0)
    return (
      <>
        {offline}
        <section className="empty">
          <h2>Nothing here yet</h2>
          <p>Play a video from the Windows app, and this page adds up what you watched.</p>
        </section>
      </>
    );
  return (
    <>
      {offline}
      <Figures all={all} />
      {all.busiest && (
        <p>
          The day you watched most was{" "}
          {new Date(all.busiest.at).toLocaleDateString("en", {
            weekday: "long",
            day: "numeric",
            month: "long",
            ...(year === null && { year: "numeric" }),
          })}
          , with {describeTime(all.busiest.seconds)}.
        </p>
      )}
      {all.byHand > 0 && (
        <p className="hint">
          {plural(all.byHand, "more video was", "more videos were")} marked as watched by hand. That
          adds no time.
        </p>
      )}
      {all.seconds > 0 && (year !== null || all.periods.length > 1) && (
        <Columns periods={all.periods} byYear={year === null} />
      )}
      {top.length > 0 && (
        <section>
          <h2>Most watched</h2>
          <GridOf items={top} card={titleCard} />
        </section>
      )}
      <div className="rankings">
        <Ranking title="Kinds" list={all.kinds} />
        <Ranking title="Genres" list={all.genres} hint="A title counts for each of its genres." />
        <Ranking title="Actors" list={all.actors} byTitles />
        <Ranking title="Directors" list={all.directors} byTitles />
      </div>
      <details>
        <summary>How this is counted</summary>
        <p>
          Time is what was really played. With MPC, pauses and what you skipped do not count. Other
          players do not tell, so the time they were open counts, up to the length of the video.
        </p>
        <p>
          A video is finished when you came far enough to mark it as watched, and at least half of
          it was played. Jumping to the end is not enough.
        </p>
      </details>
    </>
  );
}

function Figures({ all }: { all: Statistics }) {
  const figures: [string, ReactNode][] = [
    ["Time watched", describeTime(all.seconds)],
    ["Movies finished", formatNumber(all.movies)],
    ["Episodes finished", formatNumber(all.episodes)],
  ];
  if (all.others > 0) figures.push(["Other videos finished", formatNumber(all.others)]);
  figures.push(["Days with a video", formatNumber(all.days)]);
  return (
    <dl className="figures">
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The hours of each month or year. All values are written, so it needs no scale. */
function Columns({ periods, byYear }: { periods: Statistics["periods"]; byYear: boolean }) {
  const most = Math.max(...periods.map(({ seconds }) => seconds));
  const name = (from: number, month: "narrow" | "short" | "long") =>
    new Date(from).toLocaleDateString("en", byYear ? { year: "numeric" } : { month });
  // Whole hours fit above a narrow column, and a small total is clearer in minutes.
  const inMinutes = most < 2 * 3600;
  const short = (seconds: number) => {
    const amount = Math.round(seconds / (inMinutes ? 60 : 3600));
    return seconds > 0 && amount === 0 ? "<1" : formatNumber(amount);
  };
  return (
    <section>
      <h2>
        {inMinutes ? "Minutes" : "Hours"} by {byYear ? "year" : "month"}
      </h2>
      <ol className="columns">
        {periods.map(({ from, seconds }) => {
          const exact = `${name(from, "long")}: ${describeTime(seconds)}`;
          return (
            <li key={from} title={exact}>
              <span className="unseen">{exact}</span>
              <span className="column" aria-hidden="true">
                {seconds > 0 && <span>{short(seconds)}</span>}
                <span style={{ height: `${(seconds / most) * 100}%` }} />
              </span>
              <span className="column-name" aria-hidden="true">
                <span>{name(from, "short")}</span>
                <span>{name(from, byYear ? "short" : "narrow")}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Names with a bar. People go by how many titles they are in, and lead to those. */
function Ranking({
  title,
  list,
  byTitles = false,
  hint,
}: {
  title: string;
  list: Counted[];
  byTitles?: boolean;
  hint?: string;
}) {
  const shown = list.slice(0, SHOWN);
  if (shown.length === 0) return null;
  const valueOf = (one: Counted) => (byTitles ? one.titles : one.seconds);
  const most = Math.max(...shown.map(valueOf));
  return (
    <section>
      <h2>{title}</h2>
      <ol className="ranking">
        {shown.map((one) => (
          <li key={one.name} title={byTitles ? describeTime(one.seconds) : undefined}>
            {byTitles ? (
              <a href={href("search", null, new URLSearchParams({ q: one.name }))}>
                <bdi>{one.name}</bdi>
              </a>
            ) : (
              <bdi>{one.name}</bdi>
            )}
            <span className="amount">
              {byTitles ? plural(one.titles, "title") : describeTime(one.seconds)}
            </span>
            <div className="bar" aria-hidden="true">
              <div style={{ width: `${(valueOf(one) / most) * 100}%` }} />
            </div>
          </li>
        ))}
      </ol>
      {hint && <p className="hint">{hint}</p>}
    </section>
  );
}
