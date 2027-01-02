/** The page of a film series, and the dialog that corrects which one a movie belongs to. */
import { isOut, normalizeName, type FilmSeries, type Item } from "@vlm/core";
import { useMemo, useState } from "react";
import { PagePoster } from "./full-picture.tsx";
import { PageLink } from "./categories.tsx";
import { useCatalog } from "./catalog.ts";
import { Dialog } from "./dialog.tsx";
import { Facts } from "./facts.tsx";
import { services } from "./firebase.ts";
import { Grid } from "./grid.tsx";
import { setFilmSeries } from "./identify/save.ts";
import { useLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { reportFailure } from "./notices.tsx";
import { OtherMovies } from "./releases.tsx";
import { usePosterColors } from "./page-colors.ts";
import { filmSeriesPoster, yearsOf } from "./poster.tsx";
import { href, type Route } from "./route.ts";
import { plural } from "./text.ts";
import { localDay } from "./watching.ts";

export function FilmSeriesPage({ route }: { route: Route }) {
  const { ready } = useLibrary();
  const series = useCatalog().filmSeries.get(route.id ?? "");
  usePosterColors(
    useMemo(() => (series ? [series] : []), [series]),
    true,
  );
  if (!series)
    return (
      <>
        <LibraryStatus />
        {ready && (
          <section className="empty">
            <h1>No film series here</h1>
            <p>
              A film series has a page while your library has two of its movies, or one and others
              are known. <PageLink page="movies">Go to Movies</PageLink>
            </p>
          </section>
        )}
      </>
    );
  const years = yearsOf(series);
  const missing = missingFrom(series).length;
  return (
    <article className="title-page film-series">
      <header className="hero">
        <PagePoster item={filmSeriesPoster(series)} />
        <div>
          <h1 dir="auto">{series.name}</h1>
          <Facts
            facts={[
              "Film series",
              missing > 0
                ? `${series.movies.length} of ${plural(series.movies.length + missing, "movie")}`
                : plural(series.movies.length, "movie"),
              years,
            ]}
          />
        </div>
      </header>
      <Grid items={series.movies} />
      <OtherMovies series={series} />
    </article>
  );
}

const missingFrom = ({ others }: FilmSeries) => {
  const today = localDay();
  return others.filter(({ date }) => isOut(date, today));
};

/** On a movie's page: its place in its film series, if there are other movies in it. */
export function PartOf({ item }: { item: Item }) {
  const series = useCatalog().filmSeries.get(item.filmSeries?.id ?? "");
  const place = series ? series.movies.findIndex(({ key }) => key === item.key) + 1 : 0;
  if (!series || place === 0) return null;
  const missing = missingFrom(series);
  // Of a movie here only the year is certain, so those of the same year count as later.
  const before = missing.filter(({ date }) => Number(date!.slice(0, 4)) < (item.year ?? 9999));
  return (
    <p>
      Movie {place + before.length} of {series.movies.length + missing.length} in{" "}
      <a href={href("films", series.id)}>
        <bdi>{series.name}</bdi>
      </a>
    </p>
  );
}

/** Corrects the film series of one movie. */
export function FilmSeriesButton({ item }: { item: Item }) {
  const [isOpen, setOpen] = useState(false);
  if (item.kind !== "movie" || item.isConcert || item.isMusical) return null;
  return (
    <>
      <button onClick={() => setOpen(true)}>Film series…</button>
      {isOpen && <FilmSeriesDialog item={item} onClose={() => setOpen(false)} />}
    </>
  );
}

function FilmSeriesDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { uid } = useLibrary();
  const { items } = useCatalog();
  const now = item.filmSeries?.name ?? "";
  const [name, setName] = useState(now);
  const known = useMemo(
    () =>
      [
        ...new Map(items.flatMap(({ filmSeries: f }) => (f ? [[f.id, f.name]] : []))).values(),
      ].toSorted((a, b) => a.localeCompare(b, "en")),
    [items],
  );
  const typed = name.trim();
  const save = (chosen: string | null) => {
    onClose();
    if (!services || !uid || (chosen ?? "") === now) return;
    // Another spelling of a known film series is the same one.
    const same = known.find((other) => normalizeName(other) === normalizeName(chosen ?? ""));
    setFilmSeries({ db: services.db, uid }, item.target.id, same ?? chosen).catch(
      reportFailure("This change could not be saved. Try again in a moment."),
    );
  };
  return (
    <Dialog label="Film series" className="profiles" onClose={onClose}>
      <h2>Film series</h2>
      <p>
        Movies with the same film series share one poster in Movies. Which one does{" "}
        <bdi>{item.name}</bdi> belong to?
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (typed) save(typed);
        }}
      >
        <label className="field">
          Name
          <input
            type="text"
            dir="auto"
            maxLength={200}
            list="known-film-series"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <datalist id="known-film-series">
          {known.map((each) => (
            <option key={each} value={each} />
          ))}
        </datalist>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {now !== "" && (
            <button type="button" onClick={() => save(null)}>
              Not in a film series
            </button>
          )}
          <button className="primary" disabled={!typed}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
