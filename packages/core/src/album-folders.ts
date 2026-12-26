/**
 * The album of a music file by its folder, such as "Ada Reed/2002 - Winter (Deluxe)/03 Snow.m4a".
 * Wikipedia knows the album of few songs besides the singles, and a folder has all of them.
 * MusicBrainz then says whether the songs are on that album; see checkAlbum in musicbrainz.ts.
 */
import type { FileEntry, TitleEntry } from "./compact-index.ts";
import { isExtra } from "./format.ts";
import { normalizeName, splitPath } from "./identify/names.ts";
import { withoutGuests } from "./identify/wikipedia.ts";
import { isAudioFile } from "./paths.ts";
import { hashOf, number, pack, text, texts, unpack } from "./packed.ts";
import { albumOfCover } from "./posters.ts";

/** A name of signs only has no simple form. */
export const nameId = (name: string): string => normalizeName(name) || name;
export const performerId = ({ performer }: { performer: string | null }): string | null =>
  performer && nameId(withoutGuests(performer));

/** What the folder of a song says about its album. */
export interface AlbumFolder {
  /** The one with most of the songs. Null when no performer has more than half. */
  performer: string | null;
  /** The number of the album in MusicBrainz, when it is known. */
  releaseGroup: string | null;
  /** The place of the song among the files of the folder. */
  position: number;
}

const DISC = /^(?:cd|dis[ck])[ ._-]*\d+(?!\d)/i;
/** Folders that sort music in some other way than by album. */
const NO_ALBUM = new Set(
  (
    "music,musik,songs,singles,single,tracks,albums,audio,various,various artists,va,soundtrack,soundtracks," +
    "ost,compilations,atmos,dolby atmos,atmos music,music atmos,surround,5 1,7 1,m4a,misc,other,others,new," +
    "unsorted,downloads,playlist,playlists,favorites,live,remixes,covers,collaborations,features"
  ).split(","),
);

const YEAR = String.raw`(?:19|20)\d\d`;
const YEAR_FIRST = new RegExp(String.raw`^(?:[([](${YEAR})[)\]][\s._-]*|(${YEAR})(?:\s*[-_]\s*|\.\s+))(?=\S)`); // prettier-ignore
const YEAR_LAST = new RegExp(String.raw`(?<=\S)\s*[([](${YEAR})[)\]]$`);
/** Signs in square brackets are remarks about the files. In round ones, only these words are. */
const REMARK =
  /(?<=\S)\s*(?:\[[^\]]*\]|\([^)]*\b(?:deluxe|editions?|anniversary|remaster(?:ed)?|remix(?:ed)? \d{4}|\d{4} (?:re)?mix|expanded|bonus|explicit|atmos|surround|5\.1|7\.1|m4a|e-?ac-?3)\b[^)]*\))$/i;
const EDITION = /(?<=\S)\s+-\s+(?:[\w ]+ )?(?:deluxe|edition|remaster(?:ed)?)$/i;

/** The album and the year that the name of a folder gives. */
function readFolder(folder: string, performers: ReadonlySet<string>) {
  let name = folder.trim();
  let year: number | null = null;
  const takeYear = (pattern: RegExp) => {
    const match = pattern.exec(name);
    if (!match) return;
    year ??= Number(match[1] ?? match[2]);
    name = name.replace(pattern, "");
  };
  // Each may hide another: "Winter (Deluxe) (2002) [Atmos]".
  for (let before = ""; before !== name;) {
    before = name;
    takeYear(YEAR_FIRST);
    takeYear(YEAR_LAST);
    name = name.replace(REMARK, "").replace(EDITION, "");
    const [first, ...rest] = name.split(/\s+-\s+/);
    if (rest.length > 0 && performers.has(nameId(first!))) name = rest.join(" - ");
  }
  return { name, year };
}

/** An album can be called "A Film" in one place and "A Film (soundtrack)" in another. */
export const withoutSoundtrack = (name: string): string =>
  name.replace(
    /(?<=\S)[\s:([-]+(?:the )?(?:original )?(?:motion picture |movie |film |television |broadway )?(?:soundtrack|cast recording)(?: album)?[)\]]?$/i,
    "",
  );
export const simpleAlbum = (name: string): string => nameId(withoutSoundtrack(name));

const TRACK = /^(\d{1,2}-\d{1,2}|\d{1,3})(?!\d)|\s-\s(\d{1,3})\s-\s/;
/** The number of the track in a file name, unless it is part of the name of the song. */
function trackOf(stem: string, song: string): string | null {
  const match = TRACK.exec(stem);
  if (!match) return null;
  if (match[1] !== undefined && normalizeName(stem).startsWith(normalizeName(song))) return null;
  return match[1] ?? match[2]!;
}

type SongEntry = Pick<TitleEntry, "name" | "performer" | "album" | "albumYear" | "posterPath">;

interface Song {
  id: string;
  title: SongEntry;
  path: string;
  folders: string[];
  track: string | null;
}

export interface FolderAlbum {
  /** The library folder and the path, by which its check is saved. */
  key: string;
  name: string;
  /** By Wikipedia. */
  year: number | null;
  /** In the name of the folder, which can be that of a later edition. */
  folderYear: number | null;
  /** See AlbumFolder. */
  performer: string | null;
  /** As it is written, for looking it up. */
  performerName: string | null;
  releaseGroup: string | null;
  /** The folder looks like that of an album. Any other counts only when its songs fit. */
  isLikely: boolean;
  /** In the order of their files. */
  songs: Song[];
}

/** What MusicBrainz said about the songs of a folder. Only the index has it, by the key of the folder. */
export interface AlbumCheck {
  /** See albumStamp. Another one means that the folder has changed since. */
  of: string;
  checkedAt: number;
  /** "unknown": there is no such album. "wrong": there is one, and it has other songs. */
  result: "fits" | "unknown" | "wrong";
  releaseGroup: string | null;
  /** When it came out. */
  year: number | null;
  /** The titles of the songs that are not on it. */
  misfits: string[];
}

/** The index stores the position, so only append. */
const RESULTS = ["fits", "unknown", "wrong"] as const;

export const packAlbumCheck = (check: AlbumCheck): string =>
  pack([
    check.of,
    Math.floor(check.checkedAt / 1000),
    RESULTS.indexOf(check.result),
    check.releaseGroup,
    check.year,
    check.misfits.length > 0 ? check.misfits : null,
  ]);

export function unpackAlbumCheck(packed: string): AlbumCheck {
  const at = unpack(packed);
  return {
    of: text(at(0)) ?? "",
    checkedAt: (number(at(1)) ?? 0) * 1000,
    result: RESULTS[number(at(2)) ?? -1] ?? "unknown",
    releaseGroup: text(at(3)),
    year: number(at(4)),
    misfits: texts(at(5)) ?? [],
  };
}

/** What was checked: the album and its songs. */
export const albumStamp = ({ name, performer, songs }: FolderAlbum): string =>
  hashOf(
    JSON.stringify([
      name,
      performer,
      ...songs.map(({ id, title }) => `${id} ${title.name}`).toSorted(),
    ]),
  ).toString(36);

/** The most common one, if more than half have it. */
function mostHave(values: (string | null)[]): string | null {
  const counts = new Map<string | null, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].find(([, count]) => count * 2 > values.length)?.[0] ?? null;
}

function readAlbum(key: string, songs: Song[]): FolderAlbum | null {
  const folders = songs[0]!.folders.filter((folder) => !DISC.test(folder.trim()));
  const folder = folders.at(-1);
  if (folder === undefined) return null;
  const performerIds = songs.map(({ title }) => performerId(title));
  const performers = new Set(performerIds.flatMap((id) => id ?? []));
  const { name, year } = readFolder(folder, performers);
  const simple = simpleAlbum(name);
  if (!simple || NO_ALBUM.has(normalizeName(name))) return null;

  const isOfPerformer = performers.has(nameId(folders.at(-2) ?? ""));
  // An album can have the name of its performer, but a folder with that name is mostly not an album.
  if (performers.has(nameId(name)) && !isOfPerformer && year === null) return null;
  const tracks = songs.flatMap(({ track }) => track ?? []);
  const isNumbered = tracks.length * 2 > songs.length && new Set(tracks).size * 2 >= tracks.length;

  const same = songs.filter(({ title }) => title.album && simpleAlbum(title.album) === simple);
  const known = same.find(({ title }) => albumOfCover(title.posterPath)) ?? same[0];
  const performer = mostHave(performerIds);
  const performerName = songs.find((_, i) => performerIds[i] === performer)?.title.performer;
  return {
    key,
    name: known?.title.album ?? name,
    year: same.find(({ title }) => title.albumYear !== null)?.title.albumYear ?? null,
    folderYear: year,
    performer,
    performerName: performer !== null && performerName ? withoutGuests(performerName) : null,
    releaseGroup: known ? albumOfCover(known.title.posterPath) : null,
    isLikely: isNumbered || isOfPerformer || year !== null,
    songs,
  };
}

const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

type FileOf = Pick<FileEntry, "rootId" | "path" | "role" | "titleId" | "missing">;

/** Every folder of music files that may be an album. Leaves out the ignored and missing files. */
export function folderAlbums(
  titles: ReadonlyMap<string, SongEntry & Pick<TitleEntry, "kind">>,
  files: ReadonlyMap<string, FileOf>,
  ignored: ReadonlySet<string> = new Set(),
): FolderAlbum[] {
  const byFolder = new Map<string, Song[]>();
  for (const [fileId, { rootId, path, role, titleId, missing }] of files) {
    if (!isAudioFile(path) || missing || titleId === null || isExtra(role)) continue;
    const title = titles.get(titleId);
    if (title?.kind !== "music-video" || ignored.has(fileId)) continue;
    const { folders, stem } = splitPath(path);
    const last = folders.at(-1)?.trim() ?? "";
    const disc = DISC.test(last) ? last : null;
    const track = trackOf(stem, title.name);
    const song = { id: titleId, title, path, folders, track: track && `${disc ?? ""}/${track}` };
    const key = [rootId, ...(disc === null ? folders : folders.slice(0, -1))].join("/").toLowerCase(); // prettier-ignore
    const others = byFolder.get(key);
    if (others) others.push(song);
    else byFolder.set(key, [song]);
  }
  return [...byFolder]
    .toSorted(([a], [b]) => order.compare(a, b))
    .flatMap(
      ([key, songs]) =>
        readAlbum(
          key,
          songs.toSorted((a, b) => order.compare(a.path, b.path)),
        ) ?? [],
    );
}

/** What a song in the folder of an album has in place of what Wikipedia says. */
export interface SongAlbum {
  album: string;
  albumYear: number | null;
  albumFolder: AlbumFolder;
  /** Wikipedia names the same album. */
  hasAlbumText: boolean;
}

/**
 * The albums of songs by their folders, by the ID of the title. The folder goes before Wikipedia,
 * because a song can be on several albums. A song that MusicBrainz does not have on it stays out.
 */
export function albumsBySong(
  folders: readonly FolderAlbum[],
  checks: ReadonlyMap<string, AlbumCheck>,
): Map<string, SongAlbum> {
  const found = new Map<string, SongAlbum>();
  for (const folder of folders) {
    const { key, name, year, folderYear, performer, releaseGroup, isLikely, songs } = folder;
    const check = checks.get(key);
    if (check?.result === "wrong" || (!isLikely && check?.result !== "fits")) continue;
    const misfits = new Set(check?.misfits);
    for (const [position, { id, title }] of songs.entries()) {
      if (misfits.has(id)) continue;
      const hasAlbumText = Boolean(title.album) && simpleAlbum(title.album!) === simpleAlbum(name);
      // A song in several folders is on the album that Wikipedia names, or else on the first one.
      const before = found.get(id);
      if (before && (before.hasAlbumText || !hasAlbumText)) continue;
      found.set(id, {
        album: name,
        albumYear: year ?? check?.year ?? folderYear,
        albumFolder: {
          performer,
          releaseGroup: releaseGroup ?? check?.releaseGroup ?? null,
          position,
        },
        hasAlbumText,
      });
    }
  }
  return found;
}

/** MusicBrainz grows, so what it did not have may be there later. */
const CHECK_AGAIN = 90 * 24 * 60 * 60_000;

/** The folders that nobody checked as they are now, and the checks of folders that are gone. */
export function albumsDue(
  folders: readonly FolderAlbum[],
  checks: ReadonlyMap<string, AlbumCheck>,
  now: number,
): { fetch: FolderAlbum[]; remove: string[] } {
  const keys = new Set(folders.map(({ key }) => key));
  return {
    fetch: folders.filter((folder) => {
      const check = checks.get(folder.key);
      if (check?.of !== albumStamp(folder)) return true;
      const isSettled = check.result === "fits" && check.misfits.length === 0;
      return !isSettled && now - check.checkedAt >= CHECK_AGAIN;
    }),
    remove: [...checks.keys()].filter((key) => !keys.has(key)),
  };
}
