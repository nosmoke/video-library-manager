/** Turns Claude's answers and TMDB's data into titles and links from files to them. */
import type { TitleEntry } from "../compact-index.ts";
import {
  titleSchema,
  type FileRole,
  type Title,
  type TitleKind,
  type VideoFile,
  type VideoType,
} from "../format.ts";
import { hashedId } from "../ids.ts";
import { seriesGroup, type Answer, type Item, type UnidentifiedFile } from "./claude.ts";
import { nameFromPath, normalizeName, parseEpisode } from "./names.ts";
import {
  chooseMatch,
  tmdbKeyOf,
  type Match,
  type Tmdb,
  type TmdbDetails,
  type TmdbRef,
  type TmdbType,
} from "./tmdb.ts";

/** Below this, a person should look at it. */
export const REVIEW_BELOW = 0.7;

const DAY = 24 * 60 * 60 * 1000;
/** Series gain episodes, so they are refreshed often. The limit for all is six months. */
const REFRESH_AFTER: Record<TmdbType, number> = { movie: 150 * DAY, tv: 30 * DAY };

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
>;

/** What the catalog needs to know about a title; an index entry has all of it. */
export type KnownTitle = Pick<
  TitleEntry,
  "kind" | "name" | "originalName" | "englishName" | "year" | "performer" | "tmdb"
>;

type Named = Pick<KnownTitle, "kind" | "year" | "performer">;
const nameKey = (title: Named, name: string) =>
  [
    title.kind,
    normalizeName(name),
    // Songs are told apart by the artist; their years are unreliable.
    title.kind === "music-video" ? null : title.year,
    title.performer && normalizeName(title.performer),
  ].join("|");

/** Finds titles that are already in the library, so that everything about one shares a page. */
export class Catalog {
  readonly #byTmdb = new Map<string, string>();
  readonly #byName = new Map<string, string>();

  add(id: string, title: KnownTitle): void {
    if (title.tmdb) this.#byTmdb.set(title.tmdb, id);
    // These have a page for each file, so a shared name means nothing.
    if (standsAlone(title.kind, "main")) return;
    for (const name of [title.name, title.originalName, title.englishName])
      if (name) this.#byName.set(nameKey(title, name), id);
  }

  withTmdb(ref: TmdbRef): string | undefined {
    return this.#byTmdb.get(tmdbKeyOf(ref));
  }

  withName(title: Named, name: string): string | undefined {
    return this.#byName.get(nameKey(title, name));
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
export const tmdbTitleId = (ref: TmdbRef): Promise<string> => hashedId("tmdb", tmdbKeyOf(ref));
const namedTitleId = (title: Named, name: string) => hashedId("name", nameKey(title, name));
export const ownTitleId = (fileId: string): Promise<string> => hashedId("file", fileId);

const TYPES: Partial<Record<TitleKind, TmdbType>> = {
  movie: "movie",
  series: "tv",
  short: "movie",
  "stand-up": "movie",
};

/** Looks up an answer in TMDB. The year is only a hint, because Claude can be wrong about it. */
export async function findInTmdb(
  tmdb: Pick<Tmdb, "search">,
  answer: Answer,
): Promise<Match | null> {
  const type = TYPES[answer.kind];
  if (!type) return null;
  const names = [answer.title, ...(answer.originalTitle ? [answer.originalTitle] : [])];
  if (answer.kind === "stand-up" && answer.performer)
    names.unshift(`${answer.performer}: ${answer.title}`);
  const year = answer.year ?? null;
  // From a trailer's name it is hard to tell a movie from a series.
  const types: TmdbType[] =
    answer.role === "main" ? [type] : [type, type === "tv" ? "movie" : "tv"];

  let fallback: Match | null = null;
  for (const wanted of types) {
    for (const name of names) {
      for (const searchYear of year === null ? [undefined] : [year, undefined]) {
        const match = chooseMatch(await tmdb.search(wanted, name, searchYear), names, year);
        if (match?.certain) return match;
        fallback ??= match;
      }
    }
  }
  return fallback;
}

export interface Resolution {
  titleId: string;
  /** Null when the title is already in the library. */
  newTitle: Title | null;
  /** Seasons to fetch the episodes of, for a new series. */
  seasons: number[];
  links: { fileId: string; link: FileLink }[];
}

export function titleFromTmdb(kind: TitleKind, details: TmdbDetails, now: number): Title {
  return titleSchema.parse({
    ...tmdbFields(details, now),
    kind,
    source: "tmdb",
    createdAt: now,
    updatedAt: now,
  });
}

function tmdbFields(details: TmdbDetails, now: number) {
  const { ref, posterPath } = details;
  return {
    name: details.name,
    originalName: details.originalName,
    englishName: details.englishName,
    language: details.language,
    year: details.year,
    genres: details.genres,
    overview: details.overview,
    minimumAge: details.minimumAge,
    ratingLabel: details.ratingLabel,
    tmdb: { ...ref, posterPath, fetchedAt: now, refreshAt: now + REFRESH_AFTER[ref.type] },
  };
}

/** Brings a title up to date, and keeps whatever the person typed. */
export function refreshTitle(title: Title, details: TmdbDetails, now: number): Title {
  const fresh = Object.fromEntries(
    Object.entries(tmdbFields(details, now)).filter(([field]) => !title.userFields.includes(field)),
  );
  return titleSchema.parse({ ...title, ...fresh, updatedAt: now });
}

/** For a title that TMDB removed: its content may not be kept any longer. */
export function withoutTmdb(title: Title, now: number): Title {
  const keep = <K extends keyof Title>(field: K, empty: Title[K]) =>
    title.userFields.includes(field) ? title[field] : empty;
  return {
    ...title,
    genres: keep("genres", []),
    overview: keep("overview", null),
    minimumAge: keep("minimumAge", null),
    ratingLabel: keep("ratingLabel", null),
    tmdb: null,
    updatedAt: now,
  };
}

/** A title known only by its name: the one in the library, or else a new one. */
export async function namedTitle(
  fields: Pick<Title, "kind" | "name" | "year" | "performer" | "source"> & Partial<Title>,
  role: FileRole,
  fileId: string,
  catalog: Catalog,
  now: number,
): Promise<{ titleId: string; newTitle: Title | null }> {
  const alone = standsAlone(fields.kind, role);
  const known = alone ? undefined : catalog.withName(fields, fields.name);
  if (known) return { titleId: known, newTitle: null };
  return {
    titleId: alone ? await ownTitleId(fileId) : await namedTitleId(fields, fields.name),
    newTitle: titleSchema.parse({ ...fields, createdAt: now, updatedAt: now }),
  };
}

export async function resolveItem(
  item: Item,
  answer: Answer,
  catalog: Catalog,
  tmdb: Pick<Tmdb, "search" | "details">,
  country: string,
  now: number,
): Promise<Resolution> {
  const first = item.files[0]!;
  const performer =
    answer.kind === "stand-up" || answer.kind === "music-video" ? (answer.performer ?? null) : null;
  const mustMatch = answer.kind === "movie" || answer.kind === "series";
  let match = await findInTmdb(tmdb, answer);
  // Many specials and shorts are not in TMDB, and a wrong poster is worse than none.
  if (!mustMatch && !match?.certain) match = null;

  let titleId: string | undefined;
  let newTitle: Title | null = null;
  let seasons: number[] = [];
  // An extra can turn out to belong to a series instead of a movie.
  const kind: TitleKind =
    match && mustMatch ? (match.candidate.type === "tv" ? "series" : "movie") : answer.kind;

  if (match) {
    titleId = catalog.withTmdb(match.candidate);
    if (!titleId) {
      const details = await tmdb.details(match.candidate, country);
      if (details) {
        titleId = await tmdbTitleId(match.candidate);
        newTitle = titleFromTmdb(kind, details, now);
        newTitle.performer = performer;
        seasons = details.seasons;
      } else match = null;
    }
  }
  if (!titleId) {
    const alone = standsAlone(kind, answer.role);
    const fields = {
      kind,
      name: (alone && answer.label) || answer.title,
      year: answer.year ?? null,
      performer,
      originalName: answer.originalTitle ?? null,
      language: answer.language ?? null,
      source: answer.confidence === 0 ? "file-name" : "claude",
    } as const;
    ({ titleId, newTitle } = await namedTitle(fields, answer.role, first.id, catalog, now));
  }
  if (newTitle)
    catalog.add(titleId, { ...newTitle, tmdb: newTitle.tmdb && tmdbKeyOf(newTitle.tmdb) });

  const doubtful = answer.confidence < REVIEW_BELOW || (mustMatch && !match?.certain);
  const id = titleId;
  return {
    titleId: id,
    newTitle,
    seasons,
    links: item.files.map((file) => ({
      fileId: file.id,
      link: linkFor(file, id, { ...answer, kind }, item.isSeries, doubtful),
    })),
  };
}

function linkFor(
  file: UnidentifiedFile,
  titleId: string,
  answer: Answer,
  isGroup: boolean,
  doubtful: boolean,
): FileLink {
  const isSeries = answer.kind === "series";
  // The numbers in the name are certain, so they win over Claude's.
  const numbers = isSeries
    ? ((answer.role === "main" ? parseEpisode(file.path) : null) ?? answer)
    : null;
  const isEpisode = isSeries && answer.role === "main";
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
    needsReview: doubtful || (isEpisode && numbers?.episode === undefined),
  };
}

/**
 * New episodes of a series that is already in the library go straight to it.
 * That needs no question, and follows a correction the person made earlier.
 */
export class SeriesFolders {
  readonly #titles = new Map<string, { titleId: string | null; needsReview: boolean }>();

  add(file: Pick<VideoFile, "rootId" | "path" | "titleId" | "type" | "needsReview">): void {
    if (!file.titleId) return;
    const group = seriesGroup(file);
    if (group === null) return;
    const known = this.#titles.get(group);
    // A place whose files belong to different titles says nothing about a new file.
    const same = file.type === "episode" && (!known || known.titleId === file.titleId);
    this.#titles.set(group, {
      titleId: same ? file.titleId : null,
      needsReview: file.needsReview || (known?.needsReview ?? false),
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
    };
  }
}
