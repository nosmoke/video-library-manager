/** Lets a person say what one or more files are. Any page can open it. */
import {
  TitleFinder,
  FILE_ROLES,
  TITLE_KINDS,
  CONCERT_LABEL,
  MUSICAL_LABEL,
  WEB_SERIES_LABEL,
  createTmdb,
  createTvmaze,
  episodeKey,
  episodeName,
  episodesFor,
  fetchAgain,
  isExtra,
  namedTitle,
  normalizeName,
  readEpisodeNames,
  showCandidate,
  titleFrom,
  titleIdFor,
  tmdbKeyOf,
  videoTypeOf,
  type Candidate,
  type FileEntry,
  type FileLink,
  type FileRole,
  type SharedSettings,
  type Sources,
  type TitleEntry,
  type TitleKind,
  type TmdbType,
  shownName,
  savedSeason,
  seasonNumber,
  otherNamesOf,
} from "@vlm/core";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { services } from "../firebase.ts";
import { useLibrary, useWholeLibrary, type LibraryIndex } from "../library-index.ts";
import { posterAddress } from "../picture-address.ts";
import { plural } from "../text.ts";
import { asIdentifyError } from "./problem.ts";
import { episodeText } from "./review-parts.tsx";
import {
  correctFiles,
  removeIfUnused,
  placeMovies,
  setWebSeries,
  takeMarksAlong,
  MOVIE_MARKS,
  type Store,
  type Target,
} from "./save.ts";
import { useSharedSettings } from "../shared-settings.ts";

const KIND_NAMES: Record<TitleKind, string> = {
  movie: "Movie",
  series: "TV series",
  short: "Short film",
  "music-video": "Music video",
  "stand-up": "Stand-up",
  "home-video": "Home video",
  other: "Other",
};
export const ROLE_NAMES: Record<FileRole, string> = {
  main: "The video itself",
  trailer: "Trailer",
  featurette: "Featurette",
  "behind-the-scenes": "Behind the scenes",
  "deleted-scene": "Deleted scene",
  "other-extra": "Other extra",
};
const TMDB_TYPE: Partial<Record<TitleKind, TmdbType>> = {
  movie: "movie",
  short: "movie",
  "stand-up": "movie",
  series: "tv",
};

/** Web series are stored as series, concerts and staged musicals as movies, but a person chooses between them. */
const WEB = "web-series";
const CONCERT = "concert";
const MUSICAL = "musical";
type KindChoice = TitleKind | typeof WEB | typeof CONCERT | typeof MUSICAL;
const KIND_CHOICES = TITLE_KINDS.flatMap((kind): KindChoice[] =>
  kind === "series" ? [kind, WEB] : kind === "music-video" ? [kind, CONCERT, MUSICAL] : [kind],
);
const CHOICE_NAMES: Record<KindChoice, string> = {
  ...KIND_NAMES,
  [WEB]: WEB_SERIES_LABEL,
  [CONCERT]: CONCERT_LABEL,
  [MUSICAL]: MUSICAL_LABEL,
};

/** How a choice is stored. */
type Stored = Pick<TitleEntry, "kind" | "isWeb" | "isConcert" | "isMusical">;
const storedAs = (choice: KindChoice): Stored => ({
  kind: choice === WEB ? "series" : choice === CONCERT || choice === MUSICAL ? "movie" : choice,
  isWeb: choice === WEB,
  isConcert: choice === CONCERT,
  isMusical: choice === MUSICAL,
});
const choiceOf = ({ kind, isWeb, isConcert, isMusical }: Stored): KindChoice =>
  isWeb ? WEB : isMusical ? MUSICAL : isConcert ? CONCERT : kind;
/** What a title is, in the words of this dialog. */
export const kindNameOf = (title: Stored): string => CHOICE_NAMES[choiceOf(title)];
/** The marks that a person decides with this kind. */
const marksOf = (kind: TitleKind): string[] =>
  kind === "series" ? ["isWeb"] : kind === "movie" ? [...MOVIE_MARKS] : [];

type Choice =
  | { from: "library"; id: string; title: TitleEntry }
  | { from: "tmdb" | "tvmaze"; candidate: Candidate }
  | { from: "typed" };

function inLibrary(library: LibraryIndex, choice: KindChoice, text: string): Choice[] {
  const wanted = normalizeName(text);
  if (!wanted) return [];
  return [...library.titles]
    .filter(
      ([, title]) =>
        choiceOf(title) === choice &&
        [title.name, title.originalName, title.englishName, title.listedName, title.performer].some(
          (name) => name && normalizeName(name).includes(wanted),
        ),
    )
    .slice(0, 8)
    .map(([id, title]) => ({ from: "library", id, title }));
}

/** Without a key, series are still found, only without what TVmaze lacks. */
const tmdbWith = (key: string | null): Sources["tmdb"] =>
  key
    ? createTmdb(key)
    : {
        search: () => Promise.resolve([]),
        details: () => Promise.resolve(null),
        episodes: () => Promise.resolve([]),
        findSeries: () => Promise.resolve(null),
        films: () => Promise.resolve([]),
        imdbId: () => Promise.resolve(null),
        trailers: () => Promise.resolve({ videos: [], companies: [] }),
      };

type Online = Extract<Choice, { candidate: Candidate }>;

/** Series come from TVmaze, and from TMDB only those that TVmaze does not show. */
async function searchOnline(
  type: TmdbType,
  name: string,
  year: number | null,
  key: string | null,
): Promise<Online[]> {
  const [shows, others] = await Promise.all([
    type === "tv" ? createTvmaze().search(name) : [],
    tmdbWith(key).search(type, name, year ?? undefined),
  ]);
  const nameOf = (title: { name: string; year: number | null }) =>
    `${normalizeName(title.name)}|${title.year}`;
  const known = new Set(shows.map(nameOf));
  return [
    ...shows
      .toSorted((a, b) => Number(b.year === year) - Number(a.year === year))
      .slice(0, 6)
      .map((show): Online => ({ from: "tvmaze", candidate: showCandidate(show) })),
    ...others
      .filter((candidate) => !known.has(nameOf(candidate)))
      .slice(0, type === "tv" ? 3 : 8)
      .map((candidate): Online => ({ from: "tmdb", candidate })),
  ];
}

async function targetFor(
  choice: Choice,
  typed: Stored & {
    name: string;
    year: number | null;
    performer: string | null;
  },
  role: FileRole,
  /** Null for several videos that share a page. */
  fileId: string | null,
  library: LibraryIndex,
  settings: SharedSettings,
): Promise<Target> {
  if (choice.from === "library") return { titleId: choice.id, newTitle: null, episodes: null };
  const catalog = new TitleFinder();
  for (const [id, title] of library.titles) catalog.add(id, title);
  const now = Date.now();
  if (choice.from === "typed") {
    const userFields = ["name", "year", "performer", ...marksOf(typed.kind)];
    const fields = { ...typed, source: "user" as const, userFields };
    const named = await namedTitle(fields, role, fileId, catalog, now);
    // A group with this name keeps its picture and all else that is known about it.
    const isKnown = fileId === null && library.titles.has(named.titleId);
    return { ...named, ...(isKnown ? { newTitle: null } : {}), episodes: null };
  }
  const { candidate } = choice;
  const sources = {
    tmdb: tmdbWith(settings.tmdbKey),
    tvmaze: createTvmaze(),
    tmdbForClaude: false,
  };
  const isShow = choice.from === "tvmaze";
  const refs = isShow
    ? { tmdb: null, tvmaze: { id: candidate.id } }
    : { tmdb: candidate, tvmaze: null };
  const details = await fetchAgain(sources, refs, [], settings.ratingCountry);
  if (!details) throw new Error("This title was removed there. Choose another one.");
  const known = catalog.withRefs(details);
  if (known) return { titleId: known, newTitle: null, episodes: null };
  const newTitle = titleFrom(typed.kind, details, now);
  newTitle.performer = typed.performer;
  newTitle.isWeb = typed.isWeb;
  newTitle.isConcert = typed.isConcert;
  newTitle.isMusical = typed.isMusical;
  newTitle.userFields = marksOf(typed.kind);
  return {
    titleId: await titleIdFor(details),
    newTitle,
    episodes: await episodesFor(sources, details),
  };
}

const NONE: Online[] = [];
const numberOrNull = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : null);

export function CorrectDialog({
  fileIds,
  asSeries = false,
  onSaved,
  onClose,
}: {
  fileIds: string[];
  /** To group videos into one web series, so nothing that they are now is filled in. */
  asSeries?: boolean;
  /** Called with the title that the files have now, before onClose. */
  onSaved?: (titleId: string) => void;
  onClose: () => void;
}) {
  const library = useLibrary();
  // What this profile may not see still counts when titles are matched or removed.
  const whole = useWholeLibrary();
  const uid = services?.auth.currentUser?.uid ?? null;
  const store = useMemo<Store | null>(
    () => (services && uid ? { db: services.db, uid } : null),
    [uid],
  );
  const settings = useSharedSettings(store);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => dialog.current?.showModal(), []);

  const first = library.files.get(fileIds[0]!);
  const current = first?.titleId ? library.titles.get(first.titleId) : undefined;
  const [kindChoice, setKind] = useState<KindChoice>(
    asSeries ? WEB : current ? choiceOf(current) : "movie",
  );
  const { kind, isWeb, isConcert, isMusical } = storedAs(kindChoice);
  const performs = kind === "music-video" || kind === "stand-up" || isConcert;
  const roles = new Set(fileIds.map((id) => library.files.get(id)?.role ?? "main"));
  // A series with its trailers, for example: each file stays what it is.
  const isMixed = roles.size > 1;
  const [role, setRole] = useState<FileRole | null>(isMixed ? null : (first?.role ?? "main"));
  const [name, setName] = useState(
    asSeries || !current ? "" : shownName(current, library.languages),
  );
  const [year, setYear] = useState(asSeries ? "" : (current?.year?.toString() ?? ""));
  const [performer, setPerformer] = useState(current?.performer ?? "");
  const [season, setSeason] = useState(
    first?.season == null ? "" : String(seasonNumber(first.season)),
  );
  const [episode, setEpisode] = useState(first?.episode?.toString() ?? "");
  const [label, setLabel] = useState(first?.label ?? "");
  const [edition, setEdition] = useState(first?.edition ?? "");
  const [results, setResults] = useState<{ search: string; found: Online[] } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const type = TMDB_TYPE[kind];
  const tmdbKey = settings?.tmdbKey ?? null;
  const search = [type, name.trim(), year].join("|");
  const found = results?.search === search ? results.found : NONE;
  useEffect(() => {
    if (!type || !settings || !name.trim()) return;
    let latest = true;
    const timer = setTimeout(() => {
      searchOnline(type, name.trim(), numberOrNull(year), tmdbKey)
        .then((all) => latest && setResults({ search, found: all }))
        .catch((failure: unknown) => latest && setError(asIdentifyError(failure).message));
    }, 400);
    return () => {
      latest = false;
      clearTimeout(timer);
    };
  }, [type, settings, tmdbKey, name, year, search]);

  const choices = useMemo(() => {
    const own = inLibrary(library, kindChoice, name);
    const ownKeys = new Set(
      own.flatMap((choice) =>
        choice.from === "library" ? [choice.title.tmdb, `tvmaze${choice.title.tvmaze}`] : [],
      ),
    );
    const others = found.filter((choice) => !ownKeys.has(keyOf(choice)));
    return [...own, ...others, ...(name.trim() ? [{ from: "typed" } as const] : [])];
  }, [library, kindChoice, name, found]);
  const selected = choices.find((choice) => keyOf(choice) === chosen);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !store || !settings) return;
    setBusy(true);
    setError(null);
    try {
      const typed = {
        kind,
        isWeb,
        isConcert,
        isMusical,
        name: name.trim(),
        year: numberOrNull(year),
        performer: (performs && performer.trim()) || null,
      };
      // Videos on one page of Other are different ones, while those of a movie are its copies.
      const mainIds = fileIds.filter((id) => (role ?? whole.files.get(id)?.role) === "main");
      const joined = selected.from === "library" ? selected.id : null;
      const isGrouped =
        kind === "other" &&
        mainIds.length > 0 &&
        (mainIds.length > 1 ||
          [...whole.files].some(
            ([id, file]) =>
              joined !== null &&
              file.titleId === joined &&
              file.role === "main" &&
              !mainIds.includes(id),
          ));
      const target = await targetFor(
        selected,
        typed,
        role ?? (roles.has("main") ? "main" : first!.role),
        isGrouped ? null : fileIds[0]!,
        whole,
        settings,
      );
      const single = fileIds.length === 1;
      await correctFiles(store, fileIds, target, (file): Partial<FileLink> => ({
        type:
          isGrouped && (role ?? file.role) === "main"
            ? "episode"
            : videoTypeOf(kind, role ?? file.role),
        role: role ?? file.role,
        ...(kind === "series"
          ? single
            ? {
                season: savedSeason(season),
                episode: numberOrNull(episode),
                episodeEnd: numberOrNull(episode) === file.episode ? file.episodeEnd : null,
              }
            : {}
          : { season: null, episode: null, episodeEnd: null }),
        ...(single ? { label: label.trim() || null, edition: edition.trim() || null } : {}),
      }));
      const known = target.newTitle ? undefined : whole.titles.get(target.titleId);
      if (known?.kind === "series" && known.isWeb !== isWeb)
        await setWebSeries(store, [target.titleId], isWeb, "user");
      if (
        known?.kind === "movie" &&
        // A trailer says nothing about where its movie belongs.
        (role ?? "main") === "main" &&
        (known.isConcert !== isConcert ||
          known.isMusical !== isMusical ||
          (typed.performer ?? known.performer) !== known.performer)
      ) {
        const place = isMusical ? "musicals" : isConcert ? "concerts" : "movies";
        const { performer: named } = typed;
        await placeMovies(store, new Map([[target.titleId, { place, performer: named }]]), "user");
      }
      if (kind === "series" || isGrouped) {
        // Of videos that had a page each; a series that was wrong keeps its marks by episode.
        const from = fileIds.flatMap((id): [string, string][] => {
          const old = whole.files.get(id)?.titleId;
          return old && whole.titles.get(old)?.kind !== "series" ? [[id, old]] : [];
        });
        if (from.length > 0)
          await takeMarksAlong(
            store,
            from.map(([id]) => id),
            new Map(from),
          );
      }
      const moved = new Set(fileIds);
      const left = new Set(fileIds.map((id) => whole.files.get(id)?.titleId));
      for (const id of left) {
        if (!id || id === target.titleId) continue;
        const used = [...whole.files].some(([f, file]) => file.titleId === id && !moved.has(f));
        if (!used) await removeIfUnused(store, id);
      }
      onSaved?.(target.titleId);
      onClose();
    } catch (failure) {
      setError(asIdentifyError(failure).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="correct" aria-labelledby={heading} onClose={onClose}>
      <form onSubmit={(event) => void save(event)}>
        <h2 id={heading}>{asSeries ? "Group into a series" : "What is this?"}</h2>
        <p className="path">
          <bdi>{first?.path}</bdi>
          {fileIds.length > 1 && ` and ${fileIds.length - 1} more`}
        </p>
        {asSeries && <CurrentTitles fileIds={fileIds} library={library} />}
        <div className="fields">
          <label>
            Kind
            <select value={kindChoice} onChange={(e) => setKind(e.target.value as KindChoice)}>
              {KIND_CHOICES.map((value) => (
                <option key={value} value={value}>
                  {CHOICE_NAMES[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            This file is
            <select
              value={role ?? ""}
              onChange={(e) => setRole((e.target.value || null) as FileRole | null)}
            >
              {isMixed && <option value="">Keep as it is</option>}
              {FILE_ROLES.map((value) => (
                <option key={value} value={value}>
                  {ROLE_NAMES[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            {role && isExtra(role) ? "Belongs to" : "Title"}
            <input dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Year
            <input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
          </label>
          {performs && (
            <label>
              {kind === "stand-up" ? "Comedian" : "Artist"}
              <input dir="auto" value={performer} onChange={(e) => setPerformer(e.target.value)} />
            </label>
          )}
          {fileIds.length === 1 && (
            <>
              {kind === "series" && (
                <>
                  <label>
                    Season
                    <input
                      inputMode="decimal"
                      value={season}
                      onChange={(e) => setSeason(e.target.value)}
                    />
                  </label>
                  <label>
                    Episode
                    <input
                      inputMode="numeric"
                      value={episode}
                      onChange={(e) => setEpisode(e.target.value)}
                    />
                  </label>
                </>
              )}
              {role && isExtra(role) ? (
                <label>
                  Name of the extra
                  <input dir="auto" value={label} onChange={(e) => setLabel(e.target.value)} />
                </label>
              ) : (
                <label>
                  Edition
                  <input dir="auto" value={edition} onChange={(e) => setEdition(e.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        <fieldset className="choices">
          <legend>Choose the title</legend>
          {choices.map((choice) => (
            <label key={keyOf(choice)}>
              <input
                type="radio"
                name="title"
                checked={keyOf(choice) === chosen}
                onChange={() => setChosen(keyOf(choice))}
              />
              <ChoiceText choice={choice} name={name} languages={library.languages} />
            </label>
          ))}
        </fieldset>
        {type === "movie" && settings && !tmdbKey && (
          <p className="hint">Add a TMDB key in the Windows app to search for movies here.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="primary" disabled={!selected || busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Enough to recognize a wrong choice, while the fields below stay in view. */
const MOST_CURRENT = 5;

/** What the files are identified as now, because grouping fills in nothing of it. */
function CurrentTitles({ fileIds, library }: { fileIds: string[]; library: LibraryIndex }) {
  const filesOf = new Map<string | null, FileEntry[]>();
  for (const id of fileIds) {
    const file = library.files.get(id);
    if (!file) continue;
    const titleId = file.titleId && library.titles.has(file.titleId) ? file.titleId : null;
    filesOf.set(titleId, [...(filesOf.get(titleId) ?? []), file]);
  }
  const groups = [...filesOf].toSorted(([, a], [, b]) => b.length - a.length);
  const left = groups.slice(MOST_CURRENT).reduce((sum, [, files]) => sum + files.length, 0);
  return (
    <section className="current" aria-label="Identified now as">
      <p>Identified now as</p>
      <ul>
        {groups.slice(0, MOST_CURRENT).map(([titleId, files]) => {
          const title = titleId === null ? undefined : library.titles.get(titleId);
          const facts = [
            title && kindNameOf(title),
            ...(fileIds.length === 1
              ? title
                ? factsOf(files[0]!, title)
                : []
              : [plural(files.length, "file")]),
            title && files.some((file) => file.needsReview) && "Not certain",
          ].filter(Boolean);
          return (
            <li key={titleId}>
              {title ? (
                <strong>
                  <bdi>{shownName(title, library.languages)}</bdi>
                  {title.year && ` (${title.year})`}
                </strong>
              ) : (
                "Nothing yet"
              )}
              {facts.map((fact) => (
                <span key={String(fact)}>
                  {" · "}
                  <bdi>{fact}</bdi>
                </span>
              ))}
            </li>
          );
        })}
        {left > 0 && <li>and {plural(left, "more file")}</li>}
      </ul>
    </section>
  );
}

/** Which part of its title a single file is. */
function factsOf(file: FileEntry, title: TitleEntry): (string | null)[] {
  if (isExtra(file.role)) return [ROLE_NAMES[file.role], file.label];
  const { season, episode } = file;
  if (title.kind !== "series" || season === null || episode === null) return [episodeText(file)];
  const listed = readEpisodeNames(title.episodeNames ?? []).get(episodeKey({ season, episode }));
  const number = `Episode ${episode}`;
  const name = episodeName(listed?.name, episode, file.path, [
    title.name,
    ...otherNamesOf(title, title.name),
  ]);
  return [episodeText(file), name === number ? null : name];
}

function keyOf(choice: Choice): string {
  if (choice.from === "library") return choice.id;
  if (choice.from === "typed") return "typed";
  return choice.from === "tmdb" ? tmdbKeyOf(choice.candidate) : `tvmaze${choice.candidate.id}`;
}

function ChoiceText({
  choice,
  name,
  languages,
}: {
  choice: Choice;
  name: string;
  languages: readonly string[];
}) {
  if (choice.from === "typed")
    return (
      <span>
        Use “<bdi>{name.trim()}</bdi>” as typed
      </span>
    );
  const title = choice.from === "library" ? choice.title : choice.candidate;
  const shown = choice.from === "library" ? shownName(choice.title, languages) : title.name;
  const other =
    choice.from === "library"
      ? otherNamesOf(choice.title, shown)[0]
      : title.originalName !== shown && title.originalName;
  const poster = posterAddress(title.posterPath, "small");
  return (
    <>
      {poster && <img src={poster} alt="" width="32" height="48" loading="lazy" />}
      <span>
        <bdi>{shown}</bdi> {title.year && `(${title.year})`}
        {other && (
          <>
            {" "}
            · <bdi>{other}</bdi>
          </>
        )}
        {choice.from === "library" && <small> In your library</small>}
      </span>
    </>
  );
}
