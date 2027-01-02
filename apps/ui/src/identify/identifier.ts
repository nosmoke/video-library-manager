/** The one runner of this app, connected to Claude Code, TVmaze, TMDB and the database. */
import {
  createMusicBrainz,
  createOmdb,
  createTmdb,
  createTvdb,
  createTvmaze,
  createWikipedia,
  createYoutube,
  LookupError,
  libraryPath,
  pacificDay,
  mustFindConcerts,
  noSong,
  withCover,
  rootSchema,
  toLocalPath,
  type Cover,
} from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import { isScanNext } from "../automatic-scans.ts";
import { isBackupBusy } from "../backup.ts";
import { services } from "../firebase.ts";
import { catchUp, type LibraryIndex } from "../library-index.ts";
import { getLocalSettings, useLocalSettings } from "../local-settings.ts";
import { collection, getDocs } from "../metered.ts";
import { can, native } from "../platform.ts";
import { readTracks } from "../tracks.ts";
import { usageMeter } from "../usage-meter.ts";
import { findCover } from "./covers.ts";
import {
  askClaude,
  askClaudeAgain,
  askConcerts,
  askPages,
  askPerformers,
  askWebSeries,
} from "./ask-claude.ts";
import { findInVideo, findOnWeb, isReachable } from "./pictures.ts";
import { IdentifyError } from "./problem.ts";
import { Runner, type Backend } from "./runner.ts";
import {
  readEpisodes,
  readSongs,
  saveAlbums,
  saveCovers,
  saveFilms,
  saveGrouped,
  saveIdentified,
  saveNames,
  saveNewTitles,
  saveNumbers,
  savePictures,
  saveRefreshed,
  saveRetried,
  saveOmdb,
  saveTrailers,
  saveSongs,
  saveStills,
  dropTvdb,
  saveTvdb,
  saveYoutube,
  placeMovies,
  savePerformers,
  setWebSeries,
  titlesToRefresh,
  youtubeToRefresh,
  type Store,
} from "./save.ts";
import { changeSharedSettings, readSharedSettings } from "../shared-settings.ts";

export const identifier = new Runner(() => isBackupBusy() || isScanNext());

let lastStep = identifier.getState().working;
identifier.subscribe(() => {
  const { working } = identifier.getState();
  // The next step needs what this one saved.
  if (lastStep !== null && working !== lastStep) catchUp();
  lastStep = working;
});

/** The archive is a free service, and slow. */
const COVERS_TOGETHER = 4;

const NO_STILL_KEY = "vlm.noStill";
const NO_PERFORMER_KEY = "vlm.noPerformer";

/** IDs that this PC remembers. */
function idList(key: string): { has(id: string): boolean; add(id: string): void } {
  let ids: Set<string>;
  try {
    ids = new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]);
  } catch {
    ids = new Set();
  }
  return {
    has: (id) => ids.has(id),
    add: (id) => {
      ids.add(id);
      localStorage.setItem(key, JSON.stringify([...ids]));
    },
  };
}

const COMPARED_KEY = "vlm.comparedNames";
/** The name of an episode can change in the list without anything else. */
const COMPARE_AGAIN = 30 * 24 * 60 * 60 * 1000;

function comparedList(): Backend["comparedNames"] {
  let known: Record<string, { stamp: string; at: number }>;
  try {
    known = JSON.parse(localStorage.getItem(COMPARED_KEY) ?? "{}") as typeof known;
  } catch {
    known = {};
  }
  return {
    has: (titleId, stamp) =>
      known[titleId]?.stamp === stamp && Date.now() - known[titleId].at < COMPARE_AGAIN,
    add: (titleId, stamp) => {
      known[titleId] = { stamp, at: Date.now() };
      localStorage.setItem(COMPARED_KEY, JSON.stringify(known));
    },
  };
}

const SEARCHES_KEY = "vlm.trailerSearches";
/** YouTube allows 100 a day. The others are for web series, and for a person. */
const MOST_SEARCHES = 70;

function trailerSearches(): Backend["trailerSearches"] {
  const today = () => pacificDay(new Date());
  const used = (): number => {
    try {
      const saved = JSON.parse(localStorage.getItem(SEARCHES_KEY) ?? "null") as {
        day: string;
        count: number;
      } | null;
      return saved?.day === today() ? Number(saved.count) || 0 : 0;
    } catch {
      return 0;
    }
  };
  return {
    left: () => MOST_SEARCHES - used(),
    use: () =>
      localStorage.setItem(SEARCHES_KEY, JSON.stringify({ day: today(), count: used() + 1 })),
  };
}

function backendFor(store: Store): Backend {
  // Remembers performers and albums, which many songs share.
  const wikipedia = createWikipedia();
  const musicBrainz = createMusicBrainz();
  let hasMissedCovers = false;
  return {
    async settings() {
      const {
        tmdbKey,
        tmdbForClaude,
        ratingCountry,
        webSeriesCheckedAt,
        coversCheckedAt,
        concertsCheckedAt,
        namesCheckedAt,
        allPairsCheckedAt,
        numberedPairsCheckedAt,
        youtubeKey,
        tvdbKey,
        omdbKey,
      } = await readSharedSettings(store);
      if (!tmdbKey) throw new IdentifyError("tmdb-key", "Add your TMDB key first.");
      const tvdb = tvdbKey === null ? null : createTvdb(tvdbKey);
      return {
        sources: { tmdb: createTmdb(tmdbKey), tvmaze: createTvmaze(), tvdb, tmdbForClaude },
        country: ratingCountry,
        groupWebSeries: webSeriesCheckedAt === null,
        findCovers: coversCheckedAt === null,
        findConcerts: mustFindConcerts(concertsCheckedAt),
        findNames: namesCheckedAt === null,
        findPairs: allPairsCheckedAt === null || (numberedPairsCheckedAt === null && "numbered"),
        youtube: youtubeKey === null ? null : createYoutube(youtubeKey),
        tvdb,
        omdb: omdbKey === null ? null : createOmdb(omdbKey),
      };
    },
    async rootNames() {
      const roots = await getDocs(collection(store.db, libraryPath(store.uid, "roots")));
      return new Map(
        roots.docs.flatMap((record): [string, string][] => {
          const root = rootSchema.safeParse(record.data()).data;
          return root ? [[record.id, root.name]] : [];
        }),
      );
    },
    ask: askClaude,
    askAgain: askClaudeAgain,
    askWebSeries,
    setWebSeries: (titleIds) => setWebSeries(store, titleIds, true, "claude"),
    saveGrouped: (group) => saveGrouped(store, group),
    webSeriesChecked: () => changeSharedSettings(store, { webSeriesCheckedAt: Date.now() }),
    askConcerts,
    placeMovies: (movies) => placeMovies(store, movies, "claude"),
    askPerformers,
    savePerformers: (performers) => savePerformers(store, performers),
    concertsChecked: () => changeSharedSettings(store, { concertsCheckedAt: Date.now() }),
    saveNewTitles: (found) => saveNewTitles(store, found),
    saveNames: (names) => saveNames(store, names),
    namesChecked: () => changeSharedSettings(store, { namesCheckedAt: Date.now() }),
    pairsChecked: () => {
      const now = Date.now();
      return changeSharedSettings(store, { allPairsCheckedAt: now, numberedPairsCheckedAt: now });
    },
    tracks: (files) => readTracks(files),
    save: (found) => saveIdentified(store, found),
    episodes: (titleId) => readEpisodes(store, titleId),
    saveNumbers: (found, files) => saveNumbers(store, found, files),
    saveRetried: (found) => saveRetried(store, found),
    async still(file) {
      const location = getLocalSettings().rootLocations[file.rootId];
      if (!location) throw new Error("This folder is not on this PC");
      const still = await native.stillImage(toLocalPath(location, file.path));
      return still && { width: still.width, height: still.height, jpegBase64: still.image };
    },
    saveStills: (stills) => saveStills(store, stills),
    noStill: idList(NO_STILL_KEY),
    noPerformer: idList(NO_PERFORMER_KEY),
    comparedNames: comparedList(),
    isReachable,
    // With an API key, each search would cost money. A Claude plan includes them.
    findPages: async (titles) => ((await native.hasClaudeApiKey()) ? null : askPages(titles)),
    webPictures: findOnWeb,
    videoPictures: findInVideo,
    savePictures: (found) => savePictures(store, found),
    async song(title) {
      try {
        const details = await wikipedia.song(title);
        try {
          return withCover(details, await findCover(details.covers));
        } catch (error) {
          if (!(error instanceof LookupError)) throw error;
          // The song itself is known. All songs without a cover get another look later.
          if (!hasMissedCovers) await changeSharedSettings(store, { coversCheckedAt: null });
          hasMissedCovers = true;
          return details;
        }
      } catch (error) {
        if (error instanceof LookupError) throw error;
        // One odd answer must not keep all other songs waiting.
        console.warn("The answer about a song could not be read", error);
        return noSong(Date.now());
      }
    },
    saveSongs: (songs) => saveSongs(store, songs),
    async covers(titleIds) {
      const places = [...(await wikipedia.coversOf(await readSongs(store, titleIds)))];
      const covers = new Map<string, Cover>();
      const next = async (): Promise<void> => {
        const [id, some] = places.pop() ?? [];
        if (!id || !some) return;
        const cover = await findCover(some);
        if (cover) covers.set(id, cover);
        return next();
      };
      await Promise.all(Array.from({ length: COVERS_TOGETHER }, next));
      return covers;
    },
    saveCovers: (covers) => saveCovers(store, covers),
    async coversChecked() {
      await changeSharedSettings(store, { coversCheckedAt: Date.now() });
      hasMissedCovers = false;
    },
    checkAlbum: (folder) => musicBrainz.checkAlbum(folder),
    saveAlbums: (found) => saveAlbums(store, found),
    async toRefresh() {
      const { ratingCountryChangedAt } = await readSharedSettings(store);
      return titlesToRefresh(store, 50, ratingCountryChangedAt);
    },
    dropTvdb: (titleId, videos) => dropTvdb(store, titleId, videos),
    saveTvdb: (titleId, list, files) => saveTvdb(store, titleId, list, files),
    saveRefreshed: (fresh) => saveRefreshed(store, fresh),
    saveOmdb: (found) => saveOmdb(store, found),
    saveTrailers: (found) => saveTrailers(store, found),
    trailerSearches: trailerSearches(),
    saveFilms: (lists) => saveFilms(store, lists),
    youtubeDue: () => youtubeToRefresh(store, 50),
    saveYoutube: (titleId, result) => saveYoutube(store, titleId, result, "app"),
    room: () => usageMeter.backgroundRoom(),
  };
}

/** Keeps the runner supplied with the library. Used once, by App. */
export function useIdentifier(library: LibraryIndex, uid: string | null): void {
  const { on } = useLocalSettings().identification;
  useEffect(() => {
    if (!can("identify") || !services || !uid) return;
    identifier.connect(backendFor({ db: services.db, uid, isBackground: true }));
    return () => identifier.connect(null);
  }, [uid]);
  useEffect(() => {
    if (can("identify") && uid) identifier.update(library, on);
  }, [library, on, uid]);
}

export const useRunnerState = () => useSyncExternalStore(identifier.subscribe, identifier.getState);
