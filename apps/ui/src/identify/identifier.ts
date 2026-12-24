/** The one runner of this app, connected to Claude Code, TVmaze, TMDB and the database. */
import {
  createTmdb,
  createTvmaze,
  createWikipedia,
  createYoutube,
  LookupError,
  libraryPath,
  noSong,
  rootSchema,
  toLocalPath,
} from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import { services } from "../firebase.ts";
import type { LibraryIndex } from "../library-index.ts";
import { getLocalSettings, useLocalSettings } from "../local-settings.ts";
import { collection, getDocs } from "../metered.ts";
import { can, native } from "../platform.ts";
import { setIdentificationWaits } from "../scanner.ts";
import { readTracks } from "../tracks.ts";
import { usageMeter } from "../usage-meter.ts";
import { askClaude, askClaudeAgain, askWebSeries } from "./ask-claude.ts";
import { IdentifyError } from "./problem.ts";
import { Runner, type Backend } from "./runner.ts";
import {
  readEpisodes,
  saveFilms,
  saveGrouped,
  saveIdentified,
  saveNumbers,
  saveRefreshed,
  saveSongs,
  saveStills,
  saveYoutube,
  setWebSeries,
  titlesToRefresh,
  youtubeToRefresh,
  type Store,
} from "./save.ts";
import { changeSharedSettings, readSharedSettings } from "../shared-settings.ts";

export const identifier = new Runner();
setIdentificationWaits(() => identifier.waits());

const NO_STILL_KEY = "vlm.noStill";

function noStillList(): Backend["noStill"] {
  let ids: Set<string>;
  try {
    ids = new Set(JSON.parse(localStorage.getItem(NO_STILL_KEY) ?? "[]") as string[]);
  } catch {
    ids = new Set();
  }
  return {
    has: (id) => ids.has(id),
    add: (id) => {
      ids.add(id);
      localStorage.setItem(NO_STILL_KEY, JSON.stringify([...ids]));
    },
  };
}

function backendFor(store: Store): Backend {
  // Remembers performers and albums, which many songs share.
  const wikipedia = createWikipedia();
  return {
    async settings() {
      const { tmdbKey, tmdbForClaude, ratingCountry, webSeriesCheckedAt, youtubeKey } =
        await readSharedSettings(store);
      if (!tmdbKey) throw new IdentifyError("tmdb-key", "Add your TMDB key first.");
      return {
        sources: { tmdb: createTmdb(tmdbKey), tvmaze: createTvmaze(), tmdbForClaude },
        country: ratingCountry,
        groupWebSeries: webSeriesCheckedAt === null,
        youtube: youtubeKey === null ? null : createYoutube(youtubeKey),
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
    tracks: (files) => readTracks(files),
    save: (found) => saveIdentified(store, found),
    episodes: (titleId) => readEpisodes(store, titleId),
    saveNumbers: (found) => saveNumbers(store, found),
    async still(file) {
      const location = getLocalSettings().rootLocations[file.rootId];
      if (!location) throw new Error("This folder is not on this PC");
      const still = await native.stillImage(toLocalPath(location, file.path));
      return still && { width: still.width, height: still.height, jpegBase64: still.image };
    },
    saveStills: (stills) => saveStills(store, stills),
    noStill: noStillList(),
    async song(title) {
      try {
        return await wikipedia.song(title);
      } catch (error) {
        if (error instanceof LookupError) throw error;
        // One odd answer must not keep all other songs waiting.
        console.warn("The answer about a song could not be read", error);
        return noSong(Date.now());
      }
    },
    saveSongs: (songs) => saveSongs(store, songs),
    async toRefresh() {
      const { ratingCountryChangedAt } = await readSharedSettings(store);
      return titlesToRefresh(store, 50, ratingCountryChangedAt);
    },
    saveRefreshed: (fresh) => saveRefreshed(store, fresh),
    saveFilms: (lists) => saveFilms(store, lists),
    youtubeDue: () => youtubeToRefresh(store, 50),
    saveYoutube: (titleId, result) => saveYoutube(store, titleId, result, "app"),
    room: () => usageMeter.room(),
  };
}

/** Keeps the runner supplied with the library. Used once, by App. */
export function useIdentifier(library: LibraryIndex, uid: string | null): void {
  const { on } = useLocalSettings().identification;
  useEffect(() => {
    if (!can("identify") || !services || !uid) return;
    identifier.connect(backendFor({ db: services.db, uid }));
    return () => identifier.connect(null);
  }, [uid]);
  useEffect(() => {
    if (can("identify") && uid) identifier.update(library, on);
  }, [library, on, uid]);
}

export const useRunnerState = () => useSyncExternalStore(identifier.subscribe, identifier.getState);
