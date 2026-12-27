/** What is missing from the series and film series in the library, and what comes out later. */
import {
  byDate,
  daysAfter,
  describeEpisodes,
  describeRuns,
  heldEpisodes,
  isOut,
  seriesReleases,
  TVDB_ADDRESS,
  type Catalog,
  type FileEntry,
  type FilmSeries,
  type Item,
  type ItemTarget,
  type OtherMovie,
  type ReleaseDate,
  type SeriesReleases,
} from "@vlm/core";
import { useMemo, type ReactNode } from "react";
import { useShownCatalog } from "./catalog.ts";
import { useLibrary, useWholeLibrary, type LibraryIndex } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { can } from "./platform.ts";
import { Card, Poster, itemHref } from "./poster.tsx";
import { href } from "./route.ts";
import { formatDay, formatShortDay, plural } from "./text.ts";
import { localDay } from "./watching.ts";

/** How long a new episode or movie counts as just out. */
const NEW_DAYS = 30;
/** How far ahead Home looks. */
const SOON_DAYS = 30;
/** Longer lists end with a number. */
const MOST_PARTS = 6;

const list = new Intl.ListFormat("en");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "season 2, S3 E4 and 5 more" */
function inShort(parts: string[]): string {
  const shown =
    parts.length > MOST_PARTS
      ? [...parts.slice(0, MOST_PARTS - 1), `${parts.length - MOST_PARTS + 1} more`]
      : parts;
  return list.format(shown);
}

const heldIn = new WeakMap<
  ReadonlyMap<string, FileEntry>,
  ReadonlyMap<string, ReadonlySet<string>>
>();
/** Worked out once for each state of the library. */
function held({ files }: LibraryIndex) {
  let found = heldIn.get(files);
  if (!found) heldIn.set(files, (found = heldEpisodes(files)));
  return found;
}

interface TrackedSeries {
  item: Item;
  releases: SeriesReleases;
}

/** TheTVDB asks for this wherever something from it is shown. */
export const TvdbCredit = () => (
  <p className="hint">
    With episode lists from{" "}
    <a href={TVDB_ADDRESS} target="_blank" rel="noreferrer">
      TheTVDB
    </a>
  </p>
);

/** Everything that is tracked, and how many titles nobody has looked up yet. */
function track(library: LibraryIndex, whole: LibraryIndex, catalog: Catalog, today: string) {
  const series: TrackedSeries[] = [];
  let unchecked = 0;
  for (const item of catalog.items) {
    if (item.kind !== "series" || !item.hasVideo) continue;
    const { outline = null, tmdb, tvmaze } = library.titles.get(item.target.id) ?? {};
    if (outline === null && (tmdb || tvmaze)) unchecked++;
    const releases = seriesReleases(
      outline,
      held(whole).get(item.target.id),
      today,
      item.physical?.seasons,
    );
    if (releases) series.push({ item, releases });
  }
  const films = [...catalog.filmSeries.values()]
    .filter(({ others }) => others.length > 0)
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
  return { series, films, unchecked };
}

function useTracked() {
  const library = useLibrary();
  const whole = useWholeLibrary();
  const catalog = useShownCatalog();
  const today = localDay();
  return useMemo(
    () => ({ ...track(library, whole, catalog, today), today }),
    [library, whole, catalog, today],
  );
}

/** One line of a list: a series with episodes of one day, or a movie. */
interface Release {
  key: string;
  date: ReleaseDate;
  /** The episodes; null for a movie. */
  episodes: string | null;
  /** How many episodes come after these. */
  later: number;
  series: Item | null;
  movie: OtherMovie | null;
  /** The film series of a movie. */
  films: FilmSeries | null;
}

type Tracked = ReturnType<typeof useTracked>;

/** The next episodes of each series, and every movie that is not out, in order of date. */
function comingUp({ series, films, today }: Tracked): Release[] {
  return [
    ...series.flatMap(({ item, releases: { upcoming } }): Release[] => {
      const [next] = upcoming;
      if (!next) return [];
      const together = upcoming.filter(({ date }) => date === next.date);
      return [seriesRelease(item, next.date, together, upcoming.length - together.length)];
    }),
    ...movieReleases(films, ({ date }) => !isOut(date, today)),
  ].toSorted((a, b) => byDate(a.date, b.date));
}

/** What came out lately and is not here, the newest first. */
function justOut({ series, films, today }: Tracked): Release[] {
  const since = daysAfter(today, -NEW_DAYS);
  const isNew = (date: ReleaseDate) =>
    date !== null && /^\d/.test(date) && date >= since && isOut(date, today);
  return [
    ...series.flatMap(({ item, releases: { missing } }): Release[] => {
      const recent = missing.filter(({ date }) => isNew(date));
      const newest = recent
        .map(({ date }) => date)
        .reduce((a, b) => (byDate(a, b) > 0 ? a : b), "");
      return recent.length > 0 ? [seriesRelease(item, newest, recent, 0)] : [];
    }),
    ...movieReleases(films, ({ date }) => isNew(date)),
  ].toSorted((a, b) => byDate(b.date, a.date));
}

const seriesRelease = (
  item: Item,
  date: ReleaseDate,
  episodes: SeriesReleases["missing"],
  later: number,
): Release => ({
  key: item.key,
  date,
  episodes: inShort(describeRuns(episodes)),
  later,
  series: item,
  movie: null,
  films: null,
});

const movieReleases = (films: FilmSeries[], wanted: (movie: OtherMovie) => boolean): Release[] =>
  films.flatMap((series) =>
    series.others.filter(wanted).map((movie) => ({
      key: `${series.key}_${movie.id}`,
      date: movie.date,
      episodes: null,
      later: 0,
      series: null,
      movie,
      films: series,
    })),
  );

const dateText = (date: ReleaseDate) => (date === null ? "No date yet" : formatDay(date));

function MovieLink({ movie, children }: { movie: OtherMovie; children: ReactNode }) {
  return movie.item ? (
    <a href={itemHref(movie.item)}>{children}</a>
  ) : (
    <a href={`https://www.themoviedb.org/movie/${movie.id}`} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function ReleaseRow({ release }: { release: Release }) {
  const { date, series, movie, films, episodes, later } = release;
  return (
    <li>
      <span className="release-date">{dateText(date)}</span>
      <span className="release-name">
        {series && (
          <a href={itemHref(series)}>
            <bdi>{series.name}</bdi>
          </a>
        )}
        {movie && (
          <MovieLink movie={movie}>
            <bdi>{movie.name}</bdi>
          </MovieLink>
        )}
      </span>
      <span className="quiet-text">
        {episodes}
        {later > 0 && `, and ${plural(later, "later episode")}`}
        {films && (
          <>
            Movie in{" "}
            <a href={href("films", films.id)}>
              <bdi>{films.name}</bdi>
            </a>
          </>
        )}
      </span>
    </li>
  );
}

function ReleaseList({ title, releases }: { title: string; releases: Release[] }) {
  if (releases.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <ul className="releases">
        {releases.map((release) => (
          <ReleaseRow key={release.key} release={release} />
        ))}
      </ul>
    </section>
  );
}

export function MissingPage() {
  const library = useLibrary();
  const { ready } = library;
  const tracked = useTracked();
  const { series, films, unchecked, today } = tracked;
  const [out, soon] = useMemo(() => [justOut(tracked), comingUp(tracked)], [tracked]);
  const incomplete = series.filter(({ releases }) => releases.missing.length > 0);
  const partial = films
    .map((each) => ({ ...each, missing: each.others.filter(({ date }) => isOut(date, today)) }))
    .filter(({ missing }) => missing.length > 0);
  const hasTvdb = [...soon, ...out, ...incomplete.map(({ item }) => ({ series: item }))].some(
    ({ series: item }) => item && typeof library.titles.get(item.target.id)?.tvdb === "string",
  );
  const nothing = soon.length + incomplete.length + partial.length === 0;
  return (
    <>
      <h1>Missing and upcoming</h1>
      <LibraryStatus />
      {ready && unchecked > 0 && (
        <p className="remark">
          {plural(unchecked, "series", "series")} {unchecked === 1 ? "has" : "have"} not been
          checked yet. The Windows app does this while identification is on.
          {can("identify") && (
            <>
              {" "}
              <a href={href("identification")}>Go to Identification</a>
            </>
          )}
        </p>
      )}
      {ready && nothing && unchecked === 0 && (
        <section className="empty">
          <h2>Nothing is missing</h2>
          <p>
            When you have a part of a series or film series, what you do not have and what comes out
            later is listed here.
          </p>
        </section>
      )}
      <ReleaseList title="Just out, and not in your library" releases={out} />
      <ReleaseList title="Coming up" releases={soon} />
      {incomplete.length > 0 && (
        <section>
          <h2>Missing episodes</h2>
          <ul className="releases">
            {incomplete.map(({ item, releases }) => (
              <li key={item.key}>
                <span className="release-date">{plural(releases.missing.length, "episode")}</span>
                <span className="release-name">
                  <a href={itemHref(item)}>
                    <bdi>{item.name}</bdi>
                  </a>
                </span>
                <span className="quiet-text">{capital(inShort(describeEpisodes(releases)))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {partial.length > 0 && (
        <section>
          <h2>Missing movies</h2>
          <ul className="releases">
            {partial.map(({ key, id, name, missing }) => (
              <li key={key}>
                <span className="release-date">{plural(missing.length, "movie")}</span>
                <span className="release-name">
                  <a href={href("films", id)}>
                    <bdi>{name}</bdi>
                  </a>
                </span>
                <span className="quiet-text">
                  {missing.map((movie, i) => (
                    <span key={movie.id}>
                      {i > 0 && ", "}
                      <bdi>{movie.name}</bdi> ({movie.date!.slice(0, 4)})
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hasTvdb && <TvdbCredit />}
    </>
  );
}

/** The titles in the library of which something is new and not here yet, or comes out within a month. */
export function useJustOut(): { target: ItemTarget; notes: string[] }[] {
  const tracked = useTracked();
  return useMemo(() => {
    const until = daysAfter(tracked.today, SOON_DAYS);
    const soon = comingUp(tracked).filter(({ date }) => date !== null && date <= until);
    const found = new Map<string, { target: ItemTarget; notes: string[] }>();
    for (const [releases, word] of [
      [justOut(tracked), "Out"],
      [soon, "On"],
    ] as const)
      for (const { series, movie, episodes, date } of releases) {
        const item = series ?? movie?.item;
        if (!item) continue;
        const known = found.get(item.key) ?? { target: item.target, notes: [] };
        known.notes.push(
          [episodes, `${word} ${formatShortDay(date!)}`].filter(Boolean).join(" · "),
        );
        found.set(item.key, known);
      }
    return [...found.values()];
  }, [tracked]);
}

/** A movie that is not in the library. It opens its page here, or else the one in TMDB. */
function OtherMovieCard({ movie, more }: { movie: OtherMovie; more: string }) {
  if (movie.item) return <Card item={movie.item} more={more} />;
  const { id, name, posterPath } = movie;
  return (
    <a
      className="card other-movie"
      href={`https://www.themoviedb.org/movie/${id}`}
      target="_blank"
      rel="noreferrer"
      aria-label={`${name}, ${more}, opens TMDB`}
    >
      <span className="card-image">
        <Poster item={{ key: `m${id}`, name, posterPath, stillFrom: null, stillChangedAt: 0 }} />
        <span className="badge">Not in library</span>
      </span>
      <span className="card-name" dir="auto">
        {name}
      </span>
      <span className="card-more">{more}</span>
    </a>
  );
}

/** On the page of a film series: its movies that are not here. */
export function OtherMovies({ series }: { series: FilmSeries }) {
  const today = localDay();
  const groups = [
    ["Not in your library", series.others.filter(({ date }) => isOut(date, today))],
    ["Coming up", series.others.filter(({ date }) => !isOut(date, today))],
  ] as const;
  return groups.map(
    ([title, movies]) =>
      movies.length > 0 && (
        <section key={title} className="other-movies">
          <h2>{title}</h2>
          <ul>
            {movies.map((movie) => (
              <li key={movie.id}>
                <OtherMovieCard
                  movie={movie}
                  more={movie.date === null ? "No date yet" : formatDay(movie.date)}
                />
              </li>
            ))}
          </ul>
        </section>
      ),
  );
}

/** On the page of a series: what is missing, and when the next episode comes out. */
export function SeriesNote({ item, isEnded }: { item: Item; isEnded: boolean }) {
  const library = useLibrary();
  const whole = useWholeLibrary();
  const { id } = item.target;
  const outline = library.titles.get(id)?.outline ?? null;
  const today = localDay();
  const releases = useMemo(
    () =>
      item.hasVideo
        ? seriesReleases(outline, held(whole).get(id), today, item.physical?.seasons)
        : null,
    [item, outline, whole, id, today],
  );
  if (!releases || releases.out.length === 0) return null;
  const { missing, upcoming } = releases;
  const [next] = upcoming;
  return (
    <div className="series-notes">
      {next ? (
        <p className="coming-up">
          <span>Coming up</span>
          <strong>{dateText(next.date)}</strong>
          <span>{inShort(describeRuns(upcoming.filter(({ date }) => date === next.date)))}</span>
        </p>
      ) : (
        <p>{isEnded ? "The series has ended." : "No later episode has been announced."}</p>
      )}
      {missing.length > 0 ? (
        <p className="missing-here">
          <span>Missing</span>
          <strong>{plural(missing.length, "episode")}</strong>
          <span>{capital(inShort(describeEpisodes(releases)))}</span>
        </p>
      ) : (
        <p>You have every episode that is out.</p>
      )}
    </div>
  );
}
