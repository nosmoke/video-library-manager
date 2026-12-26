/** Turns Claude's answers and what the sources know into titles and links from files to them. */
import type { TitleEntry } from "../compact-index.ts";
import {
  titleSchema,
  type FileRole,
  type ReviewReason,
  type Title,
  type TitleKind,
  type VideoFile,
  type VideoType,
} from "../format.ts";
import { hashedId } from "../ids.ts";
import { seriesGroup, type Answer, type QuestionItem, type UnidentifiedFile } from "./claude.ts";
import { findTitle, mustMatch, type Found, type Sources } from "./check.ts";
import { NAME_REASONS } from "./episodes-by-name.ts";
import { nameFromPath, normalizeName, parseEpisode } from "./names.ts";
import { tmdbKeyOf, type TitleDetails, type TmdbType } from "./tmdb.ts";

/** Below this, a person should look at it. */
export const REVIEW_BELOW = 0.7;

const DAY = 24 * 60 * 60 * 1000;
/** Episodes and their dates change while a series runs. The limit for all is six months. */
const REFRESH_AFTER: Record<TmdbType | "running", number> = {
  movie: 150 * DAY,
  tv: 30 * DAY,
  running: 3 * DAY,
};

export type FileLink = Pick<
  VideoFile,
  | "titleId"
  | "type"
  | "role"
  | "edition"
  | "season"
  | "episode"
  | "episodeEnd"
  | "label"
  | "identifiedBy"
  | "confidence"
  | "needsReview"
  | "reviewReason"
>;

/** What the catalog needs to know about a title; an index entry has all of it. */
export type KnownTitle = Pick<
  TitleEntry,
  "kind" | "name" | "originalName" | "englishName" | "year" | "performer" | "tmdb" | "tvmaze"
> & { listedName?: string | null; isWeb?: boolean };

type Named = Pick<KnownTitle, "kind" | "year" | "performer" | "isWeb">;
const isWebSeries = ({ kind, isWeb }: Named) => kind === "series" && isWeb === true;
const nameKey = (title: Named, name: string) =>
  // When a web series began is mostly a guess, so the name alone tells which it is.
  (isWebSeries(title)
    ? ["web-series", normalizeName(name)]
    : [
        title.kind,
        normalizeName(name),
        // Songs are told apart by the artist; their years are unreliable.
        title.kind === "music-video" ? null : title.year,
        // Not for a movie, because its trailers do not always say whose concert it is.
        title.kind === "movie" ? null : title.performer && normalizeName(title.performer),
      ]
  ).join("|");

/** Finds titles that are already in the library, so that everything about one shares a page. */
export class TitleFinder {
  readonly #byTmdb = new Map<string, string>();
  readonly #byTvmaze = new Map<number, string>();
  /** Titles that are linked to a show in TVmaze. */
  readonly #linked = new Set<string>();
  readonly #byName = new Map<string, string>();
  /** Series by name alone, because a person can move one between television and the web. */
  readonly #series = new Map<string, { id: string; isWeb: boolean }>();

  add(id: string, title: KnownTitle): void {
    if (title.tmdb) this.#byTmdb.set(title.tmdb, id);
    if (title.tvmaze) {
      this.#byTvmaze.set(title.tvmaze, id);
      this.#linked.add(id);
    }
    // These have a page for each file, so a shared name means nothing.
    if (standsAlone(title.kind, "main")) return;
    for (const name of [title.name, title.originalName, title.englishName, title.listedName])
      if (name) {
        this.#byName.set(nameKey(title, name), id);
        if (title.kind === "series")
          this.#series.set(normalizeName(name), { id, isWeb: isWebSeries(title) });
      }
  }

  withRefs({ ref, tvmaze }: Pick<TitleDetails, "ref" | "tvmaze">): string | undefined {
    const known = tvmaze && this.#byTvmaze.get(tvmaze.id);
    if (known) return known;
    const id = ref ? this.#byTmdb.get(tmdbKeyOf(ref)) : undefined;
    // TMDB sometimes has two shows as one. Then each keeps its own page.
    return id && tvmaze && this.#linked.has(id) ? undefined : id;
  }

  withName(title: Named, name: string): string | undefined {
    const known = this.#byName.get(nameKey(title, name));
    if (known || title.kind !== "series") return known;
    const other = this.#series.get(normalizeName(name));
    return other && (other.isWeb || isWebSeries(title)) ? other.id : undefined;
  }
}

const standsAlone = (kind: TitleKind, role: FileRole) =>
  role === "main" && (kind === "home-video" || kind === "other");

export function videoTypeOf(kind: TitleKind, role: FileRole): VideoType {
  if (role === "trailer") return "trailer";
  if (role !== "main") return "other";
  return kind === "series" ? "episode" : kind;
}

/** IDs follow from the content, so two PCs that identify the same video make one title. */
export const titleIdFor = ({
  ref,
  tvmaze,
}: Pick<TitleDetails, "ref" | "tvmaze">): Promise<string> =>
  tvmaze ? hashedId("tvmaze", String(tvmaze.id)) : hashedId("tmdb", tmdbKeyOf(ref!));
const namedTitleId = (title: Named, name: string) => hashedId("name", nameKey(title, name));
export const ownTitleId = (fileId: string): Promise<string> => hashedId("file", fileId);

export interface Resolution {
  titleId: string;
  /** Null when the title is already in the library. */
  newTitle: Title | null;
  /** What a new title was made from, to get the episodes of a series. */
  details: TitleDetails | null;
  links: { fileId: string; link: FileLink }[];
}

export function titleFrom(
  kind: TitleKind,
  details: TitleDetails,
  now: number,
  /** Used when TMDB has none. */
  filmSeries?: Title["filmSeries"],
): Title {
  return titleSchema.parse({
    ...sourceFields(details, now, filmSeries),
    kind,
    // Also for TVmaze: apps before 0.7.1 know no other word for "looked up".
    source: "tmdb",
    createdAt: now,
    updatedAt: now,
  });
}

const NO_PEOPLE = { directors: [], writers: [], actors: [] };
const NO_FILM_SERIES = { name: null, tmdbId: null, posterPath: null };

function sourceFields(
  details: TitleDetails,
  now: number,
  filmSeries: Title["filmSeries"] = NO_FILM_SERIES,
) {
  const { ref, posterPath, tvmaze, isEnded = false } = details;
  const type = ref?.type ?? "tv";
  const refreshAt = now + REFRESH_AFTER[type === "tv" && !isEnded ? "running" : type];
  return {
    name: details.name,
    originalName: details.originalName,
    englishName: details.englishName,
    listedName: details.listedName,
    language: details.language,
    year: details.year,
    genres: details.genres,
    overview: details.overview,
    minimumAge: details.minimumAge,
    ratingLabel: details.ratingLabel,
    isEnded,
    people: details.people ?? NO_PEOPLE,
    art: { path: details.artPath ?? null },
    tmdb: ref && { ...ref, posterPath, fetchedAt: now, refreshAt },
    filmSeries: ref?.type === "movie" ? (details.filmSeries ?? filmSeries) : null,
    tvmaze:
      ref?.type === "movie"
        ? null
        : {
            id: tvmaze?.id ?? null,
            posterPath: tvmaze?.posterPath ?? null,
            refreshAt: ref ? null : refreshAt,
          },
  };
}

/** Brings a title up to date, and keeps whatever the person typed. */
export function refreshTitle(title: Title, details: TitleDetails, now: number): Title {
  // What Claude named stays when TMDB still has nothing better.
  const named = title.filmSeries?.name && !title.filmSeries.tmdbId ? title.filmSeries : undefined;
  const fresh = Object.fromEntries(
    Object.entries(sourceFields(details, now, named)).filter(
      ([field]) => !title.userFields.includes(field),
    ),
  );
  return titleSchema.parse({ ...title, ...fresh, updatedAt: now });
}

/** For a title that no source has now. What TMDB removed may not be kept any longer. */
export function withoutDetails(title: Title, now: number): Title {
  const keep = <K extends keyof Title>(field: K, empty: Title[K]) =>
    title.userFields.includes(field) ? title[field] : empty;
  return {
    ...title,
    genres: keep("genres", []),
    overview: keep("overview", null),
    minimumAge: keep("minimumAge", null),
    ratingLabel: keep("ratingLabel", null),
    tmdb: null,
    tvmaze: null,
    filmSeries: title.filmSeries?.tmdbId ? null : title.filmSeries,
    // The list from TheTVDB is still there.
    outline: title.tvdb?.id ? title.outline : null,
    episodeNames: title.tvdb?.id ? title.episodeNames : null,
    people: null,
    art: null,
    isEnded: false,
    updatedAt: now,
  };
}

/** A title known only by its name: the one in the library, or else a new one. */
export async function namedTitle(
  fields: Pick<Title, "kind" | "name" | "year" | "performer" | "source"> & Partial<Title>,
  role: FileRole,
  /** Null for several videos that share a page. */
  fileId: string | null,
  catalog: TitleFinder,
  now: number,
): Promise<{ titleId: string; newTitle: Title | null }> {
  const alone = fileId !== null && standsAlone(fields.kind, role);
  const known = alone ? undefined : catalog.withName(fields, fields.name);
  if (known) return { titleId: known, newTitle: null };
  return {
    titleId: alone ? await ownTitleId(fileId) : await namedTitleId(fields, fields.name),
    newTitle: titleSchema.parse({ ...fields, createdAt: now, updatedAt: now }),
  };
}

/** Looks up one answer and places its files. */
export async function resolveItem(
  item: QuestionItem,
  answer: Answer,
  catalog: TitleFinder,
  sources: Sources,
  country: string,
  now: number,
): Promise<Resolution> {
  return placeItem(item, answer, await findTitle(sources, item, answer, country), catalog, now);
}

const filmSeriesOf = ({ filmSeries: name }: Answer) =>
  name === undefined ? undefined : { name, tmdbId: null, posterPath: null };

/** Links the files of an item to their title, new or already in the library. */
export async function placeItem(
  item: QuestionItem,
  answer: Answer,
  found: Found,
  catalog: TitleFinder,
  now: number,
): Promise<Resolution> {
  const first = item.files[0]!;
  const required = mustMatch(answer);
  // The sources often lack the newest episodes of a web series, but have the right one.
  const isPartial = answer.web === true && found.doubt === "episodes";
  // Many specials, shorts and web series are in no source, and a wrong poster is worse than none.
  const details = required || !found.doubt || isPartial ? found.details : null;

  let titleId: string | undefined;
  let newTitle: Title | null = null;
  // An extra can turn out to belong to a series instead of a movie.
  const kind: TitleKind =
    details && (required || answer.kind === "series")
      ? details.ref?.type === "movie"
        ? "movie"
        : "series"
      : answer.kind;
  const isWeb = kind === "series" && answer.web === true;
  const isMusical = kind === "movie" && answer.musical === true;
  const isConcert = kind === "movie" && answer.concert === true && !isMusical;
  const performer =
    kind === "stand-up" || kind === "music-video" || isConcert ? (answer.performer ?? null) : null;

  if (details) {
    titleId = catalog.withRefs(details);
    // A person may have grouped its first videos before anything was known about it.
    if (!titleId && isWeb)
      titleId = catalog.withName({ kind, isWeb, year: null, performer: null }, answer.title);
    if (!titleId) {
      titleId = await titleIdFor(details);
      newTitle = titleFrom(kind, details, now, filmSeriesOf(answer));
      newTitle.performer = performer;
      newTitle.isWeb = isWeb;
      newTitle.isConcert = isConcert;
      newTitle.isMusical = isMusical;
    }
  }
  if (!titleId) {
    const alone = standsAlone(kind, answer.role);
    const fields = {
      kind,
      isWeb,
      isConcert,
      isMusical,
      name: (alone && answer.label) || answer.title,
      year: answer.year ?? null,
      performer,
      originalName: answer.originalTitle ?? null,
      language: answer.language ?? null,
      filmSeries: kind === "movie" ? (filmSeriesOf(answer) ?? null) : null,
      source: answer.confidence === 0 ? "file-name" : "claude",
    } as const;
    ({ titleId, newTitle } = await namedTitle(fields, answer.role, first.id, catalog, now));
  }
  if (newTitle)
    catalog.add(titleId, {
      ...newTitle,
      tmdb: newTitle.tmdb && tmdbKeyOf(newTitle.tmdb),
      tvmaze: newTitle.tvmaze && (newTitle.tvmaze.id ?? 0),
    });

  const reason: ReviewReason | null =
    (required || isPartial ? found.doubt : null) ??
    (answer.confidence < REVIEW_BELOW ? "unsure" : null);
  const id = titleId;
  return {
    titleId: id,
    newTitle,
    details: newTitle && details,
    links: item.files.map((file) => ({
      fileId: file.id,
      link: linkFor(file, id, { ...answer, kind }, item.isSeries, reason),
    })),
  };
}

function linkFor(
  file: UnidentifiedFile,
  titleId: string,
  answer: Answer,
  isGroup: boolean,
  reason: ReviewReason | null,
): FileLink {
  const isSeries = answer.kind === "series";
  const isWeb = isSeries && answer.web === true;
  // The numbers in the name win over Claude's. The name of the episode wins over both; see
  // episodes-by-name.ts.
  const numbers = isSeries
    ? ((answer.role === "main" ? parseEpisode(file.path) : null) ?? answer)
    : null;
  const isEpisode = isSeries && answer.role === "main";
  const reviewReason =
    reason ??
    // Most web series have no numbers. Their videos are listed by name or date.
    (isEpisode && !isWeb && numbers?.episode === undefined ? ("no-number" as const) : null);
  return {
    titleId,
    type: videoTypeOf(answer.kind, answer.role),
    role: answer.role,
    // For a group these describe only the example that Claude saw.
    edition: isGroup ? null : (answer.edition ?? null),
    label: isGroup
      ? null
      : (answer.label ?? (answer.role === "main" ? null : nameFromPath(file.path))),
    season: numbers?.season ?? null,
    episode: numbers?.episode ?? null,
    episodeEnd: numbers?.episodeEnd ?? null,
    identifiedBy: answer.confidence === 0 ? "file-name" : "claude",
    confidence: answer.confidence,
    needsReview: reviewReason !== null,
    reviewReason,
  };
}

/**
 * New episodes of a series that is already in the library go straight to it.
 * That needs no question, and follows a correction the person made earlier.
 */
export class SeriesFolders {
  readonly #titles = new Map<
    string,
    { titleId: string | null; needsReview: boolean; reviewReason: ReviewReason | null }
  >();

  add(
    file: Pick<VideoFile, "rootId" | "path" | "titleId" | "type" | "needsReview" | "reviewReason">,
  ): void {
    if (!file.titleId) return;
    const group = seriesGroup(file);
    if (group === null) return;
    const known = this.#titles.get(group);
    // A place whose files belong to different titles says nothing about a new file.
    const same = file.type === "episode" && (!known || known.titleId === file.titleId);
    // How the name of one episode differs says nothing about the others.
    const isDoubtful = file.needsReview && !NAME_REASONS.has(file.reviewReason);
    this.#titles.set(group, {
      titleId: same ? file.titleId : null,
      needsReview: isDoubtful || (known?.needsReview ?? false),
      reviewReason: (isDoubtful ? file.reviewReason : null) ?? known?.reviewReason ?? null,
    });
  }

  linkFor(file: UnidentifiedFile): FileLink | null {
    const known = this.#titles.get(seriesGroup(file) ?? "");
    const numbers = parseEpisode(file.path);
    if (!known?.titleId || !numbers) return null;
    return {
      titleId: known.titleId,
      type: "episode",
      role: "main",
      edition: null,
      label: null,
      season: numbers.season,
      episode: numbers.episode,
      episodeEnd: numbers.episodeEnd,
      identifiedBy: "file-name",
      confidence: 1,
      needsReview: known.needsReview,
      reviewReason: known.reviewReason,
    };
  }
}
