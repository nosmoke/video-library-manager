/** The page of one title with everything that belongs to it, or of one unidentified file. */
import {
  describeAge,
  episodeKey,
  episodeListSchema,
  fileTitle,
  heldEpisodes,
  inListOrder,
  isAudioFile,
  isExtra,
  isGroup,
  kindLabel,
  musicOf,
  isOut as isReleased,
  preferredCopy,
  readOutline,
  describeQuality,
  seasonNumber,
  seriesView,
  episodeName,
  marksOf,
  targetKey,
  videoFinder,
  videoName,
  videoWatchedAt,
  videosByYear,
  videosIn,
  watchKey,
  youtubeAddress,
  youtubeListSchema,
  youtubeVideoAddress,
  isCurrent,
  dateInName,
  titleSchema,
  type CatalogFile,
  type EpisodeInfo,
  type FileRole,
  type Item,
  type ItemTarget,
  type SectionId,
  type Song,
  type SeriesEpisode,
  type SeriesSeason,
  type TitleKind,
  type YoutubeList,
} from "@vlm/core";
import { Fragment, useMemo, type ReactNode } from "react";
import { useOpenItem } from "./actions.ts";
import { Art, showsArt } from "./art.tsx";
import { useCatalog, useRecord } from "./catalog.ts";
import { useHiddenPages } from "./categories.tsx";
import { Choose, CorrectButtons, CorrectionArea } from "./correct-title.tsx";
import { DiscFormats, PhysicalCopies } from "./discs-page.tsx";
import { PurchasedCopies } from "./purchases-page.tsx";
import { EditButton, useEditButtons } from "./editing-parts.tsx";
import { AUDIO_ONLY, Facts, type Fact } from "./facts.tsx";
import { PagePoster } from "./full-picture.tsx";
import { FilmSeriesButton, PartOf } from "./film-series.tsx";
import { WhoSeesThis } from "./limits.tsx";
import { SeriesNote, TvdbCredit } from "./releases.tsx";
import { formatDay, formatPartialDay, formatDuration, plural } from "./text.ts";
import { dismissIgnored, toggleIgnored, videosOf } from "./ignored.ts";
import { ICONS } from "./icons.ts";
import { PictureButton } from "./identify/change-picture.tsx";
import { placeMovies, setWebSeries, type MoviePlace } from "./identify/save.ts";
import { services } from "./firebase.ts";
import { notify, reportFailure } from "./notices.tsx";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { toggleOnlyOwned, useOnlyOwned } from "./only-owned.ts";
import { usePosterColors } from "./page-colors.ts";
import { musicHref } from "./poster.tsx";
import { href, replace, type Route } from "./route.ts";
import { OmdbPlot, ScoreList, Success } from "./scores.tsx";
import { Icon, useIsPhone } from "./shell.tsx";
import { episodeLabel, fileName, itemName, localDay, useWatching } from "./watching.ts";
import {
  AbsentEpisodeActions,
  FileActions,
  ItemActions,
  SeasonActions,
} from "./watching-parts.tsx";
import { useWantedEpisode, withoutEpisode, type Wanted } from "./wanted-episode.ts";
import { MoreSubtitles, SHOWN_SUBTITLES, useTrackNames } from "./track-names.tsx";
import { YoutubeTrailer } from "./trailer.tsx";
import { YoutubeButton } from "./youtube-dialog.tsx";

const SECTION_OF: Record<TitleKind, SectionId> = {
  movie: "movies",
  series: "series",
  short: "shorts",
  "music-video": "music",
  "stand-up": "stand-up",
  "home-video": "home-videos",
  other: "other",
};

const EXTRA_LABELS: Record<Exclude<FileRole, "main">, { one: string; many: string }> = {
  trailer: { one: "Trailer", many: "Trailers" },
  featurette: { one: "Featurette", many: "Featurettes" },
  "behind-the-scenes": { one: "Behind the scenes", many: "Behind the scenes" },
  "deleted-scene": { one: "Deleted scene", many: "Deleted scenes" },
  "other-extra": { one: "Extra", many: "Other extras" },
};

export function TitlePage({ route }: { route: Route }) {
  const library = useLibrary();
  const catalog = useCatalog();
  const type = route.page === "file" ? "file" : "title";
  const target = { type, id: route.id ?? "" } as const;
  const item = catalog.byKey.get(targetKey(target));
  const isIgnored = videosOf(target, library).some((id) => library.ignored.has(id));
  useOpenItem(item || isIgnored ? target : null);
  if (item) return <Details key={item.key} item={item} route={route} />;
  if (isIgnored) return <IgnoredItem target={target} route={route} />;
  return (
    <>
      <LibraryStatus />
      {library.ready && (
        <section className="empty">
          <h1>Not in your library</h1>
          <p>
            This page is about something that was removed, identified as something else, or hidden
            by the limits of this profile. <a href={href("home")}>Go to Home</a>
          </p>
        </section>
      )}
    </>
  );
}

/** The page of a title or file that is ignored, so that a mistake can be seen and undone. */
function IgnoredItem({ target, route }: { target: ItemTarget; route: Route }) {
  const isEdited = useEditButtons(route);
  const library = useLibrary();
  const whole = useWholeLibrary();
  const files = videosOf(target, library).map((id) => ({ ...library.files.get(id)!, id }));
  const [only] = files;
  const isOne = files.length === 1;
  return (
    <article className="title-page">
      <h1 dir="auto">{isOne ? fileName(library, only!) : itemName(library, target)}</h1>
      <p className="remark">
        {isOne ? "This video is" : `These ${plural(files.length, "video")} are`} ignored, and left
        out of browsing, search, Review and identification.
      </p>
      <div className="item-actions">
        {isEdited && (
          <button className="primary" onClick={() => toggleIgnored(whole, target)}>
            Stop ignoring
          </button>
        )}
        <EditButton route={route} />
      </div>
      <FileList title={isOne ? "Video" : "Videos"}>
        {files.map((file) => (
          <FileRow key={file.id} file={file} name={fileTitle(file.path)} />
        ))}
      </FileList>
      <p>
        <a href={href("ignored")}>Show everything that is ignored</a>
      </p>
    </article>
  );
}

function Details({ item, route }: { item: Item; route: Route }) {
  const isEdited = useEditButtons(route);
  const library = useLibrary();
  const { files: allFiles, ignored, ignoredMarks } = library;
  const ignoredCount = useMemo(
    () => videosOf(item.target, library).filter((id) => ignored.has(id)).length,
    [item, library, ignored],
  );
  const catalog = useCatalog();
  const { filesOf } = catalog;
  const performer = musicOf(catalog).performerOf.get(item.key);
  const isTitle = item.target.type === "title";
  const record = useRecord("titles", isTitle ? item.target.id : null, titleSchema);
  const song = record?.song;
  const isSeries = item.kind === "series";
  const list = useRecord("episodes", isSeries ? item.target.id : null, episodeListSchema);
  const listId = isSeries && library.titles.get(item.target.id)?.youtube;
  const inYoutube = useRecord(
    "youtube",
    listId && typeof listId === "string" ? item.target.id : null,
    youtubeListSchema,
  );
  const youtube = inYoutube && isCurrent(inYoutube, Date.parse(localDay())) ? inYoutube : null;
  const files = useMemo((): CatalogFile[] => {
    if (isTitle) return filesOf.get(item.target.id) ?? [];
    const file = allFiles.get(item.target.id);
    return file ? [{ ...file, id: item.target.id }] : [];
  }, [isTitle, item, filesOf, allFiles]);

  const hasArt = showsArt(item, useIsPhone());
  usePosterColors(
    useMemo(() => [item], [item]),
    true,
  );

  const section = item.isWeb
    ? "web-series"
    : item.isMusical
      ? "musicals"
      : item.isConcert
        ? "music"
        : item.kind && SECTION_OF[item.kind];
  const isSectionHidden = useHiddenPages().has(section ?? "");
  const inSection = (genre: string) =>
    new URLSearchParams({ genre, ...(item.isConcert ? { view: "concerts" } : {}) });
  const picture = describeQuality(item);
  // The record can arrive after the list.
  const age =
    record?.minimumAge === item.minimumAge && record.ratingLabel
      ? record.ratingLabel
      : record?.minimumAge === null && item.minimumAge !== null && item.omdb?.ratingLabel
        ? item.omdb.ratingLabel
        : item.minimumAge !== null && describeAge(item.minimumAge);
  const facts = [
    kindLabel(item) ?? "Not identified yet",
    item.isAudioOnly && ({ text: AUDIO_ONLY, isStrong: true } satisfies Fact),
    item.year,
    item.durationSeconds && formatDuration(item.durationSeconds),
    item.kind === "series" &&
      item.episodes > 0 &&
      `${plural(item.seasons, "season")}, ${plural(item.episodes, "episode")}`,
    videosIn(item) > 0 && plural(videosIn(item), "video"),
    picture && ({ text: picture, isStrong: true } satisfies Fact),
    age && ({ text: age, isStrong: true } satisfies Fact),
  ];

  return (
    <CorrectionArea target={item.target} route={route}>
      <article className="title-page">
        <header
          className={["hero", item.kind === "music-video" && "shape-square", hasArt && "with-art"]
            .filter(Boolean)
            .join(" ")}
        >
          {hasArt ? (
            <div className="backdrop">
              <Art item={item} canOpen />
            </div>
          ) : (
            <div data-art={item.key}>
              <PagePoster item={item} />
            </div>
          )}
          <div className="art-words">
            <h1 dir="auto">{item.name}</h1>
            {item.otherNames.map((name) => (
              <p key={name} className="other-name" dir="auto">
                {name}
              </p>
            ))}
            <Facts facts={facts} />
            <ScoreList item={item} />
            <DiscFormats item={item} />
            {item.purchased && <Facts facts={["Purchased on YouTube"]} />}
            <PartOf item={item} />
            <ItemActions target={item.target} episodes={list?.episodes}>
              <EditButton route={route} />
            </ItemActions>
            {isEdited && (
              <CorrectButtons
                target={item.target}
                first={<WhoSeesThis target={item.target} name={item.name} />}
              >
                <FilmSeriesButton item={item} />
                <MoveButtons item={item} />
                <YoutubeButton item={item} files={files} />
                {isTitle && <PictureButton item={item} files={files} />}
              </CorrectButtons>
            )}
            {!item.owned && (
              <p className="remark">
                Not in your library.{" "}
                {item.extras > 0 ? `You have only ${plural(item.extras, "extra")} for it.` : ""}
              </p>
            )}
            {(item.performer || (section && item.genres.length > 0)) && (
              <div className="chips">
                {item.performer && (
                  <a
                    href={
                      performer
                        ? musicHref(performer)
                        : href("search", null, new URLSearchParams({ q: item.performer }))
                    }
                  >
                    <bdi>{item.performer}</bdi>
                  </a>
                )}
                {section &&
                  item.genres.map((genre) =>
                    isSectionHidden ? (
                      <span key={genre}>{genre}</span>
                    ) : (
                      <a key={genre} href={href(section, null, inSection(genre))}>
                        {genre}
                      </a>
                    ),
                  )}
              </div>
            )}
            {item.isAudioOnly && (
              <p className="remark">This is a music file with audio only, so there is no video.</p>
            )}
            {song?.isCover && <p className="remark">About the original song:</p>}
            {record?.overview ? (
              <Article text={record.overview} page={song?.page ?? null} />
            ) : (
              record && item.omdb?.plot && <OmdbPlot plot={item.omdb.plot} />
            )}
          </div>
        </header>
        {isSeries && <SeriesNote item={item} isEnded={record?.isEnded ?? false} />}
        <People item={item} song={song} />
        {ignoredCount > 0 && !ignoredMarks.dismissed[item.target.id] && (
          <div className="remark with-close">
            <p>
              {plural(ignoredCount, "video")} of this title {ignoredCount === 1 ? "is" : "are"}{" "}
              <a href={href("ignored")}>ignored</a>.
            </p>
            <button
              aria-label="Do not show this again for this title"
              title="Do not show this again for this title"
              onClick={() => dismissIgnored(library, item.target.id, item.name)}
            >
              ✕
            </button>
          </div>
        )}
        <PhysicalCopies item={item} isEdited={isEdited} />
        <PurchasedCopies item={item} isEdited={isEdited} />
        {isSeries ? (
          <Series
            files={files}
            known={list?.episodes}
            youtube={youtube}
            item={item}
            route={route}
          />
        ) : (
          <>
            {isGroup(files) ? (
              <Group files={files.filter((file) => !isExtra(file.role))} item={item} />
            ) : (
              <Copies files={files.filter((file) => !isExtra(file.role))} />
            )}
            <YoutubeTrailer item={item} title="Trailers" />
            <Extras files={files.filter((file) => isExtra(file.role))} />
            {song && <AboutSong song={song} />}
          </>
        )}
      </article>
    </CorrectionArea>
  );
}

type Place = MoviePlace | "series" | "web-series";
const PLACE_NAMES: Record<Place, string> = {
  movies: "Movies",
  concerts: "Concerts",
  musicals: "Staged musicals",
  series: "TV series",
  "web-series": "Web series",
};

/**
 * Moves a series to the web and back, or a movie to the concerts or the staged musicals. Identification
 * leaves it there.
 */
function MoveButtons({ item }: { item: Item }) {
  const { uid } = useLibrary();
  const isSeries = item.kind === "series";
  if (!isSeries && item.kind !== "movie") return null;
  const places: Place[] = isSeries ? ["series", "web-series"] : ["movies", "concerts", "musicals"];
  const current: Place = isSeries
    ? item.isWeb
      ? "web-series"
      : "series"
    : item.isMusical
      ? "musicals"
      : item.isConcert
        ? "concerts"
        : "movies";
  const move = (from: Place, to: Place) => {
    if (!services || !uid) return;
    const { id } = item.target;
    const store = { db: services.db, uid };
    (to === "series" || to === "web-series"
      ? setWebSeries(store, [id], to === "web-series", "user")
      : placeMovies(store, new Map([[id, { place: to, performer: null }]]), "user")
    ).catch(reportFailure("This change could not be saved. Try again in a moment."));
    notify({
      text: `Moved ${item.name} to ${PLACE_NAMES[to]}`,
      actions: [{ label: "Undo", run: () => move(to, from) }],
    });
  };
  return places
    .filter((place) => place !== current)
    .map((place) => (
      <button key={place} onClick={() => move(current, place)}>
        Move to {PLACE_NAMES[place]}
      </button>
    ));
}

const IGNORED = "Ignored";
const NOT_HERE = "Not in your library";

/** When a song came out, and on which album. */
function SongFacts({ item, song }: { item: Item; song: Song | null | undefined }) {
  const released = song?.released;
  // The folder of a music file can name another album than Wikipedia, or the only one.
  const album = item.album ?? song?.album?.name;
  const page = musicOf(useCatalog()).albumOf.get(item.key);
  return (
    <>
      {released && (
        <>
          <dt>Released</dt>
          <dd>{formatPartialDay(released)}</dd>
        </>
      )}
      {album && (
        <>
          <dt>Album</dt>
          <dd>
            <a
              href={
                page ? musicHref(page) : href("search", null, new URLSearchParams({ q: album }))
              }
            >
              <bdi>{album}</bdi>
            </a>
          </dd>
        </>
      )}
    </>
  );
}

/** A text, and where it is from. The license of Wikipedia asks for the link. */
export function Article({ text, page }: { text: string; page: string | null }) {
  return (
    <>
      {text.split("\n").map((paragraph, index) => (
        <p key={index} dir="auto">
          {paragraph}
        </p>
      ))}
      {page && (
        <p className="hint">
          <a href={page} target="_blank" rel="noreferrer">
            More on Wikipedia
          </a>
        </p>
      )}
    </>
  );
}

function AboutSong({ song: { artist, album } }: { song: Song }) {
  return [
    artist && { ...artist, released: null },
    // An album without a text is named above already.
    album,
  ].map(
    (about) =>
      about?.text && (
        <section key={about.page ?? about.name} className="about-song">
          <h2>
            <bdi>{about.name}</bdi>
            {about.released && <small> Album, {formatPartialDay(about.released)}</small>}
          </h2>
          <Article text={about.text} page={about.page} />
        </section>
      ),
  );
}

/** Who made it. Each name searches for everything with that person. */
function People({ item, song }: { item: Item; song: Song | null | undefined }) {
  const { directors, writers, actors } = item;
  const roles = [
    [directors.length > 1 ? "Directors" : "Director", directors],
    [item.kind === "series" ? "Created by" : writers.length > 1 ? "Writers" : "Writer", writers],
    ["Cast", actors],
  ] as const;
  const isEmpty = roles.every(([, names]) => names.length === 0);
  const hasSuccess = item.omdb?.awards != null || item.omdb?.boxOffice != null;
  if (isEmpty && !hasSuccess && !song?.released && !song?.album && !item.album) return null;
  return (
    <dl className="people">
      <SongFacts item={item} song={song} />
      {roles.map(
        ([role, names]) =>
          names.length > 0 && (
            <Fragment key={role}>
              <dt>{role}</dt>
              <dd>
                {names.map((name) => (
                  <a key={name} href={href("search", null, new URLSearchParams({ q: name }))}>
                    <bdi>{name}</bdi>
                  </a>
                ))}
              </dd>
            </Fragment>
          ),
      )}
      <Success item={item} />
    </dl>
  );
}

const copyName = (file: CatalogFile): string => file.edition ?? fileTitle(file.path);

function Copies({ files }: { files: CatalogFile[] }) {
  const [first] = files;
  if (!first) return null;
  const one = isAudioFile(first.path) ? "Music file" : "Video";
  return (
    <FileList title={files.length === 1 ? one : `${files.length} copies`}>
      {files.map((file) => (
        <FileRow key={file.id} file={file} name={copyName(file)} />
      ))}
    </FileList>
  );
}

/** Different videos that a person put on one page. */
function Group({ files, item }: { files: CatalogFile[]; item: Item }) {
  const names = [item.name, ...item.otherNames];
  return (
    <FileList title="Videos">
      {inListOrder(files, names).map((file) => (
        <FileRow
          key={file.id}
          file={file}
          name={videoName(file.path, names)}
          date={dateInName(file.path)}
        />
      ))}
    </FileList>
  );
}

function Extras({ files, about }: { files: CatalogFile[]; about?: string }) {
  return (Object.keys(EXTRA_LABELS) as (keyof typeof EXTRA_LABELS)[]).map((role) => {
    const matching = files.filter((file) => file.role === role);
    if (matching.length === 0) return null;
    const { one, many } = EXTRA_LABELS[role];
    return (
      <FileList key={role} title={about ? `${about}: ${many.toLowerCase()}` : many}>
        {matching.map((file) => (
          <FileRow key={file.id} file={file} name={file.label ?? one} />
        ))}
      </FileList>
    );
  });
}

const FileList = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="file-list">
    <h2>{title}</h2>
    <ul>{children}</ul>
  </section>
);

/** Each part keeps its own direction, so that Hebrew folders stay in order. */
const FilePath = ({ path }: { path: string }) => (
  <span className="path selectable">
    {path.split("/").map((part, index) => (
      <Fragment key={index}>
        {index > 0 && "/"}
        <bdi>{part}</bdi>
      </Fragment>
    ))}
  </span>
);

/** The audio and subtitles of one file. What is not known is left out. */
function Tracks({ file }: { file: CatalogFile }) {
  const { audio, subtitles } = useTrackNames(file);
  const kinds = [
    ["Audio", ICONS.audio, audio, audio, "No audio"],
    ["Subtitles", ICONS.subtitles, subtitles, subtitles?.slice(0, SHOWN_SUBTITLES), "No subtitles"],
  ] as const;
  return (
    (audio || subtitles) && (
      <span className="tracks">
        {kinds.map(
          ([label, icon, names, shown, none]) =>
            names && (
              <span key={label} role="group" aria-label={label} title={label}>
                <Icon path={icon} />
                {names.length > 0 ? shown!.map((name) => <span key={name}>{name}</span>) : none}
                {names === subtitles && <MoreSubtitles names={names} />}
              </span>
            ),
        )}
      </span>
    )
  );
}

function FileRow({
  file,
  name,
  kind = null,
  date = null,
  isWanted = false,
  series,
  isUnwatched = false,
}: {
  file: CatalogFile;
  name: string;
  /** What it is, where no heading says so. */
  kind?: string | null;
  date?: string | null;
  /** Whether a search led here. */
  isWanted?: boolean;
  /** The series of which this is an episode without a number. */
  series?: ItemTarget;
  /** Whether it stands out, because others of the series were watched. */
  isUnwatched?: boolean;
}) {
  const facts = [
    kind && { text: kind, isStrong: true },
    date && formatDay(date),
    isAudioFile(file.path) && AUDIO_ONLY,
    file.durationSeconds && formatDuration(file.durationSeconds),
    describeQuality(file),
    isUnwatched && NOT_WATCHED,
  ];
  return (
    <li className={classes({ wanted: isWanted, unwatched: isUnwatched })}>
      <Choose files={[file]} name={name} />
      <span className="file-name" dir="auto">
        {name}
      </span>
      <Facts facts={facts} />
      <FileActions file={file} name={name} star={series} />
      <Tracks file={file} />
      <FilePath path={file.path} />
    </li>
  );
}

const NOT_OUT = "Not out yet";
const NOT_WATCHED: Fact = { text: "Not watched", isStrong: true };

const classes = (all: Record<string, boolean>): string | undefined =>
  Object.keys(all)
    .filter((name) => all[name])
    .join(" ") || undefined;

/** Which episodes of a series are listed. */
type Show = "all" | "unwatched" | "favorites";

/** What the profile has done with the episodes of a series. */
interface EpisodeMarks {
  /** When an episode was last watched, or null. */
  seenAt: (episode: SeriesEpisode) => number | null;
  /** Whether it is here or on a disc, not watched, and others of the series are. */
  isUnwatched: (episode: SeriesEpisode) => boolean;
}

/** Extras count too, because they would otherwise be hidden with their episode. */
const isHere = ({ files, extras }: SeriesEpisode) => files.length > 0 || extras.length > 0;

/** "Season 2", "Season 1.5: Shorts", or only "Shorts" for those before the first season. */
function seasonName({ season, label }: SeriesSeason, isYear = false): string {
  if (isYear) return String(season);
  if (season === 0) return label ?? "Specials";
  return [`Season ${seasonNumber(season)}`, label].filter(Boolean).join(": ");
}

/** The same on a button, beside the word "Season". */
const shortSeasonName = ({ season, label }: SeriesSeason): string =>
  season === 0 ? (label ?? "Specials") : [seasonNumber(season), label].filter(Boolean).join(" ");

function Series({
  files,
  known,
  youtube,
  item,
  route,
}: {
  files: CatalogFile[];
  known: EpisodeInfo[] | undefined;
  youtube: YoutubeList | null;
  item: Item;
  route: Route;
}) {
  const {
    target: { id: titleId },
    isWeb,
    physical,
  } = item;
  const names = useMemo(() => [item.name, ...item.otherNames], [item]);
  const find = useMemo(() => youtube && videoFinder(names, youtube.videos), [names, youtube]);
  const numbered = useMemo(() => seriesView(files, known), [files, known]);
  const byYear = useMemo(
    // Seasons from another source are better than years.
    () =>
      find && numbered.seasons.length === 0 ? videosByYear(files, youtube!.videos, find) : null,
    [find, numbered, files, youtube],
  );
  const library = useLibrary();
  // A profile with limits gets no links to what is not in the library.
  const isLimited = useWholeLibrary() !== library;
  const notOut = useMemo(() => {
    const today = localDay();
    return new Set(
      readOutline(library.titles.get(titleId)?.outline ?? [])
        .filter(({ date }) => !isReleased(date, today))
        .map(episodeKey),
    );
  }, [library, titleId]);
  const ignored = useMemo(() => {
    const all = videosOf({ type: "title", id: titleId }, library)
      .filter((id) => library.ignored.has(id))
      .map((id) => [id, library.files.get(id)!] as const);
    if (byYear)
      return new Set(all.flatMap(([, { path }]) => byYear.placeOf(path) ?? []).map(episodeKey));
    return heldEpisodes(new Map(all)).get(titleId) ?? new Set<string>();
  }, [library, titleId, byYear]);
  // Once the message about them is dismissed, the page has no trace of the ignored ones.
  const isDismissed = library.ignoredMarks.dismissed[titleId] === true;
  const view = useMemo(() => {
    const all = byYear ?? numbered;
    if (!isDismissed || ignored.size === 0) return all;
    const seasons = all.seasons
      .map((each) => ({
        ...each,
        episodes: each.episodes.filter((one) => isHere(one) || !ignored.has(episodeKey(one))),
      }))
      .filter((each) => each.episodes.length > 0 || each.extras.length > 0);
    return { ...all, seasons };
  }, [byYear, numbered, isDismissed, ignored]);
  const episodes = view.seasons.flatMap((each) => each.episodes);
  // With all of them or none, there is nothing to choose.
  const isPartial = episodes.some(isHere) && !episodes.every(isHere);
  const onlyOwned = useOnlyOwned() && isPartial;
  const wanted = useWantedEpisode(route);
  const owned = onlyOwned
    ? view.seasons.filter(
        (each) =>
          each.extras.length > 0 ||
          each.episodes.some((one) => isHere(one) || wanted.isEpisode(one)),
      )
    : view.seasons;
  const { items } = useWatching();
  const own = items.get(targetKey(item.target));
  const today = localDay();
  const isOnDisc = ({ season }: { season: number }) => physical?.seasons.includes(season) ?? false;
  // All other episodes that are out can be marked too when the series has no videos, or a disc that
  // does not say which seasons it has.
  const canMarkAbsent =
    byYear === null &&
    (!files.some((file) => !isExtra(file.role)) || physical?.seasons.length === 0);
  const absence = (episode: SeriesEpisode) => {
    if (episode.files.length > 0) return null;
    if (ignored.has(episodeKey(episode))) return IGNORED;
    const isLater = notOut.has(episodeKey(episode)) || (episode.info?.airDate ?? "") > today;
    return isLater ? NOT_OUT : isOnDisc(episode) ? "On disc" : NOT_HERE;
  };
  const markKeyOf = (episode: SeriesEpisode) => {
    const why = absence(episode);
    // The numbers of a year are only places in the list.
    const canMark = byYear === null && (why === "On disc" || (canMarkAbsent && why === NOT_HERE));
    return canMark
      ? watchKey({ type: "episode", season: episode.season, episode: episode.episode })
      : null;
  };
  const seenAt = (episode: SeriesEpisode): number | null => {
    const key = watchKey({ type: "episode", season: episode.season, episode: episode.episode });
    const times = episode.files.flatMap((file) => videoWatchedAt(items, file) ?? []);
    if (byYear === null && own?.watched[key] !== undefined) times.push(own.watched[key]);
    return times.length > 0 ? Math.max(...times) : null;
  };
  const isStarted =
    episodes.some((one) => seenAt(one) !== null) ||
    view.unplaced.some((file) => videoWatchedAt(items, file) !== null);
  const marks: EpisodeMarks = {
    seenAt,
    isUnwatched: (episode) =>
      isStarted &&
      seenAt(episode) === null &&
      (episode.files.some(({ missing }) => !missing) || absence(episode) === "On disc"),
  };
  const isFileUnwatched = (file: CatalogFile) =>
    isStarted && !file.missing && videoWatchedAt(items, file) === null;
  const isFavorite = (key: string | null | undefined) =>
    key != null && own?.favoriteEpisodes[key] !== undefined;
  const isStarred = (episode: SeriesEpisode) =>
    isFavorite(episode.files[0] ? marksOf(episode.files[0]).keys[0] : markKeyOf(episode));
  const favorites = {
    episodes: episodes.filter(isStarred),
    files: view.unplaced.filter((file) => isFavorite(marksOf(file).keys[0])),
  };
  const favoriteCount = favorites.episodes.length + favorites.files.length;
  // Also those that are not in the library, unless they cannot be watched anywhere yet.
  const isLeft = (episode: SeriesEpisode) => {
    const why = absence(episode);
    return seenAt(episode) === null && why !== IGNORED && why !== NOT_OUT;
  };
  const left = {
    seasons: view.seasons
      .map((each) => ({
        ...each,
        episodes: each.episodes.filter((one) => isLeft(one) && (!onlyOwned || isHere(one))),
        extras: [],
      }))
      .filter((each) => each.episodes.length > 0),
    files: view.unplaced.filter((file) => videoWatchedAt(items, file) === null),
  };
  const leftCount = left.seasons.reduce((sum, each) => sum + each.episodes.length, left.files.length); // prettier-ignore
  const asked = route.query.get("show");
  // A search leads to an episode in its season.
  const isSearched = route.query.has("episode") || route.query.has("file");
  const show: Show =
    !isSearched && (asked === "unwatched" || asked === "favorites") ? asked : "all";
  const openShow = (next: Show) => {
    const query = withoutEpisode(route.query);
    if (next === "all") query.delete("show");
    else query.set("show", next);
    replace(href("title", route.id, query));
  };
  const nameOfFile = (file: CatalogFile) =>
    find?.(file.path)?.name ?? (isWeb ? videoName(file.path, names) : fileTitle(file.path));
  const unplacedRow = (file: CatalogFile) => (
    <FileRow
      key={file.id}
      file={file}
      name={nameOfFile(file)}
      date={find?.(file.path)?.date ?? (isWeb ? dateInName(file.path) : null)}
      isWanted={wanted.isFile(file)}
      series={item.target}
      isUnwatched={isFileUnwatched(file)}
    />
  );
  const seasons = show === "unwatched" ? left.seasons : owned;
  const unplaced = show === "unwatched" ? left.files : view.unplaced;
  const chosen = route.query.get("season");
  const season =
    seasons.find((each) => each.episodes.some(wanted.isEpisode)) ??
    seasons.find((each) => String(each.season) === chosen) ??
    // Once all of a season is watched, the next one that is not.
    (show === "unwatched" && chosen !== null
      ? seasons.find((each) => each.season > Number(chosen))
      : undefined) ??
    // Without a choice, the first season there is something of.
    seasons.find((each) => each.episodes.some((episode) => episode.files.length > 0)) ??
    seasons[0];
  return (
    <>
      {(isStarted || favoriteCount > 0 || show !== "all") && (
        <div className="chips seasons" role="group" aria-label="Show">
          <span aria-hidden="true">Show</span>
          {(
            [
              ["all", byYear ? "All videos" : "All episodes"],
              ["unwatched", `Not watched (${leftCount})`],
              ["favorites", `Favorites (${favoriteCount})`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} aria-pressed={show === id} onClick={() => openShow(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {show === "favorites" && (
        <section className="file-list">
          <h2>Favorite episodes</h2>
          {favoriteCount === 0 && <p>Press the star beside an episode, and it is listed here.</p>}
          <ol className="episodes">
            {favorites.episodes.map((episode) => (
              <Episode
                key={episodeKey(episode)}
                episode={episode}
                absence={absence(episode)}
                target={item.target}
                seriesNames={names}
                markKey={markKeyOf(episode)}
                hasLink={!isLimited}
                isWanted={false}
                marks={marks}
                isApart
              />
            ))}
            {favorites.files.map(unplacedRow)}
          </ol>
        </section>
      )}
      {show !== "favorites" && isPartial && (
        <div className="chips seasons">
          <button aria-pressed={onlyOwned} onClick={toggleOnlyOwned}>
            Only {byYear ? "videos" : "episodes"} I have
          </button>
        </div>
      )}
      {show === "unwatched" && leftCount === 0 && (
        <p>You have watched everything that is {onlyOwned ? "here" : "out"}.</p>
      )}
      {show !== "favorites" && seasons.length > 1 && (
        <div className="chips seasons" role="group" aria-label={byYear ? "Years" : "Seasons"}>
          <span aria-hidden="true">{byYear ? "Year" : "Season"}</span>
          {seasons.map((each) => (
            <button
              key={each.season}
              aria-label={seasonName(each, byYear !== null)}
              aria-pressed={each === season}
              onClick={() => {
                const query = withoutEpisode(route.query);
                query.set("season", String(each.season));
                replace(href("title", route.id, query));
              }}
            >
              {shortSeasonName(each)}
            </button>
          ))}
        </div>
      )}
      {show !== "favorites" && season && (
        <Season
          target={item.target}
          seriesNames={names}
          season={season}
          absence={absence}
          markKeyOf={markKeyOf}
          isDismissed={isDismissed}
          isOnDisc={isOnDisc(season)}
          marks={marks}
          onlyOwned={onlyOwned}
          onlyUnwatched={show === "unwatched"}
          isYear={byYear !== null}
          hasLinks={!isLimited}
          wanted={wanted}
        />
      )}
      {show !== "favorites" && unplaced.length > 0 && (
        <FileList
          title={!isWeb ? "Episode not known" : view.seasons.length > 0 ? "Other videos" : "Videos"}
        >
          {(isWeb ? inListOrder(unplaced, names) : unplaced).map(unplacedRow)}
        </FileList>
      )}
      <YoutubeTrailer
        item={item}
        title={view.seasons.length > 0 ? "Whole series: trailers" : "Trailers"}
      />
      <Extras files={view.extras} about={view.seasons.length > 0 ? "Whole series" : undefined} />
      {typeof library.titles.get(titleId)?.tvdb === "string" && <TvdbCredit />}
      {youtube && (
        <p className="hint">
          Titles and dates from YouTube:{" "}
          {isLimited ? (
            <bdi>{youtube.name}</bdi>
          ) : (
            <a href={youtubeAddress(youtube.id)} target="_blank" rel="noreferrer">
              <bdi>{youtube.name}</bdi>
            </a>
          )}
          {youtube.channel !== youtube.name && (
            <>
              {" "}
              by <bdi>{youtube.channel}</bdi>
            </>
          )}
        </p>
      )}
    </>
  );
}

function Season({
  target,
  seriesNames,
  season,
  absence,
  markKeyOf,
  isDismissed,
  isOnDisc,
  onlyOwned,
  onlyUnwatched,
  isYear,
  marks,
  hasLinks,
  wanted,
}: {
  target: ItemTarget;
  seriesNames: readonly string[];
  season: SeriesSeason;
  /** Why an episode has no video. Null for one that is here. */
  absence: (episode: SeriesEpisode) => string | null;
  /** Null for an episode that has a video, or that nobody can have watched here. */
  markKeyOf: (episode: SeriesEpisode) => string | null;
  /** Whether nothing may say that an episode is ignored. One with extras is still listed. */
  isDismissed: boolean;
  /** Whether a DVD or Blu-ray has this season. */
  isOnDisc: boolean;
  onlyOwned: boolean;
  /** Whether the season has only the episodes that were not watched. */
  onlyUnwatched: boolean;
  /** These are the videos of one year, which have no numbers. */
  isYear: boolean;
  marks: EpisodeMarks;
  /** Whether videos that are not here lead to YouTube. */
  hasLinks: boolean;
  wanted: Wanted;
}) {
  const what = isYear ? "video" : "episode";
  const name = seasonName(season, isYear);
  const out = season.episodes.filter((episode) =>
    [null, "On disc", NOT_HERE].includes(absence(episode)),
  );
  const part = {
    target,
    name,
    // A file with several episodes is in each of them.
    files: [...new Set(season.episodes.flatMap(({ files }) => files))],
    keys: season.episodes.flatMap((episode) => markKeyOf(episode) ?? []),
  };
  const owned = isOnDisc ? out.length : out.filter((episode) => episode.files.length > 0).length;
  return (
    <section className="file-list">
      <div className="season-heading">
        <h2>
          <Choose
            files={[
              ...season.episodes.flatMap(({ files, extras }) => [...files, ...extras]),
              ...season.extras,
            ]}
            name={`all of ${name}`}
          />
          {name}{" "}
          <small>
            {onlyUnwatched
              ? `${season.episodes.length} not watched`
              : owned === out.length
                ? plural(owned, what)
                : `${owned} of ${plural(out.length, what)}`}
          </small>
        </h2>
        <SeasonActions season={part} />
      </div>
      <ol className="episodes">
        {season.episodes
          .filter((each) => !onlyOwned || isHere(each) || wanted.isEpisode(each))
          .map((episode) => (
            <Episode
              key={episode.videoId ?? episode.episode}
              episode={episode}
              absence={isDismissed && absence(episode) === IGNORED ? null : absence(episode)}
              target={target}
              seriesNames={seriesNames}
              markKey={markKeyOf(episode)}
              hasLink={hasLinks}
              isWanted={wanted.isEpisode(episode)}
              marks={marks}
            />
          ))}
      </ol>
      <Extras files={season.extras} about={name} />
    </section>
  );
}

function Episode({
  episode,
  absence,
  target,
  seriesNames,
  markKey,
  hasLink,
  isWanted,
  marks,
  isApart = false,
}: {
  episode: SeriesEpisode;
  absence: string | null;
  target: ItemTarget;
  seriesNames: readonly string[];
  /** To mark it as watched without a video. Null when it cannot be marked. */
  markKey: string | null;
  hasLink: boolean;
  /** Whether a search led here. */
  isWanted: boolean;
  marks: EpisodeMarks;
  /** Whether it is listed without its season. */
  isApart?: boolean;
}) {
  const { info, files, extras, videoId } = episode;
  const [first] = files;
  const best = preferredCopy(files);
  const name = videoId
    ? (info?.name ?? `Episode ${episode.episode}`)
    : episodeName(info?.name, episode.episode, first?.path, seriesNames);
  const seenAt = marks.seenAt(episode);
  const isUnwatched = marks.isUnwatched(episode);
  const facts = [
    info?.airDate && formatDay(info.airDate),
    first?.durationSeconds && formatDuration(first.durationSeconds),
    files.length > 1
      ? files.map((file) => file.edition ?? describeQuality(file) ?? "Copy").join(", ")
      : first && describeQuality(first),
    first?.episodeEnd &&
      first.episode !== null &&
      first.episodeEnd > first.episode &&
      `One file for ${first.episode} to ${first.episodeEnd}`,
    absence && { text: absence, isStrong: true },
    seenAt !== null && `Watched ${formatDay(localDay(new Date(seenAt)))}`,
    isUnwatched && NOT_WATCHED,
  ];
  return (
    <li
      className={classes({
        absent: !first,
        wanted: isWanted,
        unwatched: isUnwatched,
        apart: isApart,
      })}
    >
      {!videoId && (
        <span className="episode-number">{isApart ? episodeLabel(episode) : episode.episode}</span>
      )}
      {files.length === 1 && (
        <Choose files={files} name={videoId ? name : `episode ${episode.episode}`} />
      )}
      <span className="file-name" dir="auto">
        {videoId && !first && hasLink ? (
          <a href={youtubeVideoAddress(videoId)} target="_blank" rel="noreferrer">
            {name}
          </a>
        ) : (
          name
        )}
      </span>
      <Facts facts={facts} />
      {best && <FileActions file={best} copies={files} name={name} star={target} />}
      {markKey && <AbsentEpisodeActions target={target} markKey={markKey} name={name} />}
      {info?.overview && <p dir="auto">{info.overview}</p>}
      {files.map((file) => (
        <Fragment key={file.id}>
          {files.length > 1 && (
            <span className="copy">
              <Choose files={[file]} name={file.path} />
              <FileActions file={file} name={`${name}: ${copyName(file)}`} />
              <span dir="auto">{copyName(file)}</span>
            </span>
          )}
          <Tracks file={file} />
          <FilePath path={file.path} />
        </Fragment>
      ))}
      {extras.length > 0 && (
        <ul>
          {extras.map((file) => {
            const kind = EXTRA_LABELS[file.role as keyof typeof EXTRA_LABELS].one;
            return (
              <FileRow
                key={file.id}
                file={file}
                name={file.label ?? kind}
                // Without it, an extra looks like a second copy of the episode.
                kind={file.label === null ? null : kind}
              />
            );
          })}
        </ul>
      )}
    </li>
  );
}
