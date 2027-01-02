/** The DVDs and Blu-rays from DVD Profiler: all of them, one, and those of a title. */
import {
  createTmdb,
  isShown,
  normalizeName,
  sortFormats,
  titleFinder,
  tmdbKeyOf,
  type Disc,
  type DiscDoubt,
  type DiscGroup,
  type DiscShow,
  type DiscTitle,
  type Item,
  type TitleEntry,
  shownName,
} from "@vlm/core";
import { useEffect, useMemo, useState } from "react";
import { PagePoster } from "./full-picture.tsx";
import { PageLink } from "./categories.tsx";
import { removeUnusedTitles, saveAnswer, useDiscs } from "./discs.ts";
import { useEditing } from "./editing.ts";
import { EditButton, useEditButtons } from "./editing-parts.tsx";
import { Facts } from "./facts.tsx";
import { services } from "./firebase.ts";
import { GridOf } from "./grid.tsx";
import { asIdentifyError } from "./identify/problem.ts";
import { useWholeLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { notify, reportFailure } from "./notices.tsx";
import { usePictureColors } from "./page-colors.ts";
import { posterAddress } from "./picture-address.ts";
import { can } from "./platform.ts";
import { Poster, itemHref } from "./poster.tsx";
import { go, href, replace, type Route } from "./route.ts";
import { formatDuration, plural } from "./text.ts";
import { useWatching } from "./watching.ts";
import { ItemMarks } from "./watching-parts.tsx";

const SHOWS: Record<DiscShow, string> = {
  "disc-only": "Only on disc",
  video: "Also a video",
  check: "To check",
  all: "All",
};
const isShow = (value: string | null): value is DiscShow =>
  value !== null && Object.hasOwn(SHOWS, value);

const DOUBTS: Record<DiscDoubt, string> = {
  "not-found": "No movie or series with this name was found.",
  several: "Several titles have this name, or the disc has no year.",
  year: "The title that was found came out in another year.",
  length: "The title that was found has another length. The disc may hold several movies.",
  set: "This is a box set, and DVD Profiler does not say more about what is in it.",
};

const groupHref = ({ item, discs }: DiscGroup): string =>
  item ? itemHref(item) : href("disc", discs[0]!.id);

function DiscCard({ group }: { group: DiscGroup }) {
  const { key, name, year, item, formats, discs } = group;
  return (
    <a className="card" href={groupHref(group)} data-target={key}>
      <span className="card-image">
        <Poster item={group} />
        {formats.length > 0 && <span className="badge">{formats.join(" + ")}</span>}
        {item && <ItemMarks target={item.target} />}
      </span>
      <span className="card-name" dir="auto">
        {name}
      </span>
      <span className="card-more">
        {[year, discs.length > 1 && `${discs.length} copies`].filter(Boolean).join(" · ")}
      </span>
    </a>
  );
}
const discCard = (group: DiscGroup) => <DiscCard group={group} />;

export function DiscsPage({ route: { query } }: { route: Route }) {
  const editing = useEditing();
  const { collection, groups } = useDiscs();
  const wanted = query.get("show");
  const show = isShow(wanted) ? wanted : "disc-only";
  const format = query.get("format");
  const typed = query.get("q") ?? "";
  const all = useMemo(() => groups ?? [], [groups]);
  const formats = useMemo(() => sortFormats(all.flatMap((group) => group.formats)), [all]);
  const matching = useMemo(() => {
    const text = normalizeName(typed);
    return all.filter(
      (group) =>
        (!format || group.formats.includes(format)) &&
        (!text ||
          [group.name, ...group.discs.flatMap((disc) => [disc.title, disc.boxSet])].some(
            (name) => name && normalizeName(name).includes(text),
          )),
    );
  }, [all, format, typed]);
  const shown = useMemo(() => matching.filter(isShown[show]), [matching, show]);
  usePictureColors(shown);

  const change = (id: string, value: string | null) => {
    const next = new URLSearchParams(query);
    if (value) next.set(id, value);
    else next.delete(id);
    replace(href("discs", null, next));
  };
  const isEmpty = collection?.discs.size === 0;

  return (
    <>
      <header className="page-header hero">
        <h1>Discs</h1>
        <p role="status">{groups && !isEmpty && plural(shown.length, "title")}</p>
        {!isEmpty && (
          <div className="tools disc-tools">
            <input
              type="search"
              aria-label="Find a disc"
              placeholder="Find a disc"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => change("q", event.target.value)}
            />
            <label className="select">
              <span>Format</span>
              <select
                value={format ?? ""}
                onChange={(event) => change("format", event.target.value)}
              >
                <option value="">All</option>
                {formats.map((each) => (
                  <option key={each}>{each}</option>
                ))}
              </select>
            </label>
            {can("dvd-profiler") && editing && (
              <button onClick={() => go(href("dvd-profiler"))}>Update from DVD Profiler</button>
            )}
          </div>
        )}
      </header>
      <LibraryStatus />
      {isEmpty ? (
        <section className="empty">
          <h2>No discs yet</h2>
          <p>
            The DVDs and Blu-rays that you own can be shown here and on the pages of your movies and
            series.{" "}
            {can("dvd-profiler") ? (
              <a href={href("dvd-profiler")}>Get them from DVD Profiler</a>
            ) : (
              "The Windows app gets them from DVD Profiler."
            )}
          </p>
        </section>
      ) : (
        groups && (
          <>
            <div className="chips seasons" role="group" aria-label="Show">
              {(Object.keys(SHOWS) as DiscShow[]).map((id) => {
                const count = matching.filter(isShown[id]).length;
                return id === "check" && count === 0 && show !== id ? null : (
                  <button key={id} aria-pressed={id === show} onClick={() => change("show", id)}>
                    {SHOWS[id]} <small>{count.toLocaleString("en")}</small>
                  </button>
                );
              })}
            </div>
            {shown.length > 0 ? (
              <GridOf items={shown} card={discCard} />
            ) : (
              <section className="empty">
                <p>No discs here.</p>
              </section>
            )}
          </>
        )
      )}
    </>
  );
}

const seasonsOf = ({ seasons }: Disc): string | null => {
  const [first, last] = [seasons[0], seasons.at(-1)];
  if (first === undefined) return null;
  return first === last ? `Season ${first}` : `Seasons ${first} to ${last}`;
};

/** On the page of a title: the discs of it. Null when there are none. */
function useDiscsOf(item: Item): DiscGroup | null {
  const { groups } = useDiscs();
  return useMemo(() => groups?.find(({ key }) => key === item.key) ?? null, [groups, item]);
}

export function DiscFormats({ item }: { item: Item }) {
  const group = useDiscsOf(item);
  if (!group) return null;
  return <Facts facts={[`On ${group.formats.join(" + ") || "disc"}`]} />;
}

export function PhysicalCopies({ item, isEdited }: { item: Item; isEdited: boolean }) {
  const group = useDiscsOf(item);
  return group && <DiscList discs={group.discs} isEdited={isEdited} />;
}

function DiscList({
  discs,
  current,
  isEdited,
}: {
  discs: DiscGroup["discs"];
  current?: string;
  isEdited: boolean;
}) {
  return (
    <section className="file-list">
      <h2>Physical copy</h2>
      <ul>
        {discs.map((disc) => (
          <li key={disc.id}>
            <span className="file-name" dir="auto">
              {disc.title}
            </span>
            <Facts
              facts={[
                ...sortFormats(disc.formats).map((text) => ({ text, isStrong: true })),
                seasonsOf(disc),
                disc.edition,
                disc.minutes && formatDuration(disc.minutes * 60),
                disc.count > 1 && plural(disc.count, "disc"),
                disc.number && `No. ${disc.number}`,
              ]}
            />
            {disc.boxSet && (
              <p className="path">
                In the box set <bdi>{disc.boxSet}</bdi>
              </p>
            )}
            {isEdited && disc.id !== current && (
              <p className="path">
                <a href={href("disc", disc.id, new URLSearchParams({ edit: "1" }))}>Wrong title?</a>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One disc that has no page in the library, or that a person wants to correct. */
export function DiscPage({ route }: { route: Route }) {
  const { collection, groups } = useDiscs();
  const isEdited = useEditButtons(route);
  const id = route.id ?? "";
  const holding = useMemo(
    () => groups?.filter(({ discs }) => discs.some((disc) => disc.id === id)) ?? [],
    [groups, id],
  );
  const [group] = holding;
  usePictureColors(
    useMemo(() => (group ? [group] : []), [group]),
    true,
  );
  const disc = collection?.discs.get(id);
  if (!groups) return <LibraryStatus />;
  if (!group || !disc)
    return (
      <section className="empty">
        <h1>No disc here</h1>
        <p>
          It is no longer in DVD Profiler, or hidden by the limits of this profile.{" "}
          <PageLink page="discs">Go to Discs</PageLink>
        </p>
      </section>
    );
  const isOne = holding.length === 1;
  return (
    <article className="title-page">
      <header className="hero">
        <PagePoster item={group} />
        <div>
          <h1 dir="auto">{isOne ? group.name : disc.title}</h1>
          <Facts
            facts={[
              isOne ? group.year : disc.year,
              disc.minutes && formatDuration(disc.minutes * 60),
              ...sortFormats(disc.formats).map((text) => ({ text, isStrong: true })),
            ]}
          />
          {holding.map(({ key, name, year, item, isVideo, tmdb }) => (
            <p key={key}>
              {!isOne && (
                <>
                  <bdi>{name}</bdi> {year && `(${year})`}:{" "}
                </>
              )}
              {isVideo ? "Also a video in your library." : "Only on disc."}{" "}
              {item ? (
                <a href={itemHref(item)}>Open its page</a>
              ) : (
                tmdb && (
                  <a
                    href={`https://www.themoviedb.org/${tmdb.startsWith("t") ? "tv" : "movie"}/${tmdb.slice(1)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in TMDB
                  </a>
                )
              )}
            </p>
          ))}
          <div className="item-actions">
            <EditButton route={route} />
          </div>
        </div>
      </header>
      {group.doubt && !isEdited && <p className="remark">{DOUBTS[group.doubt]}</p>}
      <DiscList
        discs={isOne ? group.discs : group.discs.filter((each) => each.id === id)}
        current={id}
        isEdited={isEdited}
      />
      {isEdited && (
        <WhatIsOnIt
          id={id}
          disc={disc}
          answer={collection!.answers.get(id) ?? null}
          doubt={group.doubt}
        />
      )}
    </article>
  );
}

const MOST_RESULTS = { library: 6, movie: 8, tv: 4 };

const fromLibrary = (id: string, title: TitleEntry, languages: readonly string[]): DiscTitle => ({
  title: title.tmdb ?? `title:${id}`,
  name: shownName(title, languages),
  year: title.year,
  posterPath: title.posterPath?.startsWith("/") ? title.posterPath : null,
});

interface FormWords {
  /** The page of one of them. */
  page: "disc" | "purchase";
  noun: string;
  question: string;
  choose: string;
  doubts: Record<DiscDoubt, string>;
}
const DISC_WORDS: FormWords = {
  page: "disc",
  noun: "disc",
  question: "What is on it?",
  choose: "Choose one, or several for a box",
  doubts: DOUBTS,
};

/** Lets a person say which movies or series are on a disc, or what was bought. */
export function WhatIsOnIt({
  words = DISC_WORDS,
  id,
  disc,
  answer,
  doubt,
}: {
  words?: FormWords;
  id: string;
  disc: Disc;
  answer: DiscTitle[] | null;
  doubt: DiscDoubt | null;
}) {
  const library = useWholeLibrary();
  const { shared } = useWatching();
  const { collection, ...shown } = useDiscs();
  const groups = words.page === "disc" ? shown.groups : shown.purchases;
  const { tmdbKey } = shared;
  const { match } = disc;
  const [name, setName] = useState(disc.title);
  const [online, setOnline] = useState<DiscTitle[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const known = useMemo((): DiscTitle[] => {
    if (answer) return answer;
    if (!match.title || match.doubt) return [];
    const titleId = titleFinder(library.titles)(match.title);
    const title = titleId === null ? undefined : library.titles.get(titleId);
    if (title) return [fromLibrary(titleId!, title, library.languages)];
    const { posterPath } = match;
    return [{ title: match.title, name: disc.title, year: disc.year, posterPath }];
  }, [answer, match, disc, library]);
  const [chosen, setChosen] = useState<DiscTitle[]>(known);

  useEffect(() => {
    if (!tmdbKey || !name.trim()) return;
    let latest = true;
    const timer = setTimeout(() => {
      const tmdb = createTmdb(tmdbKey);
      Promise.all(
        (["movie", "tv"] as const).map(async (type) =>
          (await tmdb.search(type, name.trim())).slice(0, MOST_RESULTS[type]),
        ),
      )
        .then((found) => {
          if (!latest) return;
          setProblem(null);
          setOnline(
            found.flat().map((candidate) => ({
              title: tmdbKeyOf(candidate),
              name: candidate.name,
              year: candidate.year,
              posterPath: candidate.posterPath,
            })),
          );
        })
        .catch((error: unknown) => latest && setProblem(asIdentifyError(error).message));
    }, 400);
    return () => {
      latest = false;
      clearTimeout(timer);
    };
  }, [name, tmdbKey]);

  const choices = useMemo(() => {
    const wanted = normalizeName(name);
    const own = !wanted
      ? []
      : [...library.titles]
          .filter(([, title]) =>
            [title.name, title.originalName, title.englishName, title.listedName].some(
              (each) => each && normalizeName(each).includes(wanted),
            ),
          )
          .slice(0, MOST_RESULTS.library)
          .map(([titleId, title]) => fromLibrary(titleId, title, library.languages));
    const suggested = online.toSorted(
      (a, b) => Number(b.title === match.title) - Number(a.title === match.title),
    );
    const all = [...chosen, ...own, ...suggested];
    return [...new Map(all.toReversed().map((each) => [each.title, each])).values()].toReversed();
  }, [name, library, online, chosen, match.title]);

  const save = (titles: DiscTitle[] | null) => {
    if (!services || !library.uid) return;
    const store = { db: services.db, uid: library.uid };
    const answers = new Map(collection!.answers);
    if (titles) answers.set(id, [...titles]);
    else answers.delete(id);
    saveAnswer(store, id, titles)
      .then(() => removeUnusedTitles(store, library, collection!, { ...collection!, answers }))
      .catch(reportFailure("This change could not be saved. Try again in a moment."));
    const next = doubt ? groups?.find((group) => group.doubt && group.discs[0]!.id !== id) : null;
    const left = (groups?.filter(isShown.check).length ?? 1) - 1;
    notify({
      text: doubt && left > 0 ? `Saved. ${plural(left, words.noun)} left to check.` : "Saved",
    });
    if (next) replace(href(words.page, next.discs[0]!.id, new URLSearchParams({ edit: "1" })));
  };
  const isChosen = (title: DiscTitle) => chosen.some((each) => each.title === title.title);
  const isSame =
    chosen.length === known.length && known.every((title) => isChosen(title)) && !doubt;

  const form = (
    <form
      className="on-it"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen.length > 0 && !isSame) save(chosen);
      }}
    >
      <label className="field">
        Name
        <input dir="auto" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <fieldset className="choices">
        <legend>{words.choose}</legend>
        {choices.length === 0 && <p>Nothing was found under this name.</p>}
        {choices.map((choice) => {
          const poster = posterAddress(choice.posterPath, "small");
          return (
            <label key={choice.title}>
              <input
                type="checkbox"
                checked={isChosen(choice)}
                onChange={() =>
                  setChosen((before) =>
                    isChosen(choice)
                      ? before.filter(({ title }) => title !== choice.title)
                      : [...before, choice],
                  )
                }
              />
              {poster && <img src={poster} alt="" width="32" height="48" loading="lazy" />}
              <span>
                <bdi>{choice.name}</bdi> {choice.year && `(${choice.year})`}
                {choice.title.startsWith("t") && !choice.title.includes(":") && (
                  <small> Series</small>
                )}
                {doubt && choice.title === match.title && <small> Suggested</small>}
              </span>
            </label>
          );
        })}
      </fieldset>
      {problem && <p role="alert">{problem}</p>}
      {!tmdbKey && (
        <p className="hint">Without a TMDB key, only titles in your library are found.</p>
      )}
      <div className="buttons">
        <button className="primary" disabled={chosen.length === 0 || isSame}>
          Save
        </button>
        <button type="button" onClick={() => save([])}>
          None of these
        </button>
        {answer && (
          <button type="button" onClick={() => save(null)}>
            Take back my answer
          </button>
        )}
      </div>
    </form>
  );
  return doubt ? (
    <section>
      <h2>{words.question}</h2>
      <p className="remark">{words.doubts[doubt]}</p>
      {form}
    </section>
  ) : (
    <details open>
      <summary>Wrong title?</summary>
      {form}
    </details>
  );
}
