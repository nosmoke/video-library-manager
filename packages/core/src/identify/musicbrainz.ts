/**
 * MusicBrainz: which songs are on an album, in all of its editions. It needs no key, its facts may be
 * used freely, and it allows one request a second. See https://musicbrainz.org/doc/MusicBrainz_API.
 */
import { z } from "zod";
import { simpleAlbum, albumStamp, nameId, withoutSoundtrack } from "../album-folders.ts";
import type { AlbumCheck, FolderAlbum } from "../album-folders.ts";
import { normalizeName } from "./names.ts";
import { LookupError, list, maybeText } from "./tmdb.ts";

const groupSchema = z.object({
  id: z.string(),
  title: z.string(),
  "primary-type": maybeText,
  "secondary-types": list(z.string()),
});
const creditSchema = list(z.object({ name: z.string() }));
const recordingsSchema = z.object({
  recordings: list(
    z.object({
      title: z.string(),
      releases: list(
        z.object({ date: maybeText, "artist-credit": creditSchema, "release-group": groupSchema }),
      ),
    }),
  ),
});
const groupsSchema = z.object({ "release-groups": list(groupSchema) });
const releasesSchema = z.object({
  releases: list(z.object({ media: list(z.object({ tracks: list(z.object({ title: z.string() })) })) })),
}); // prettier-ignore

const PAUSE = 1100;
/** It is often busy for a moment. */
const ATTEMPTS = 8;
/** More in one question would push some of them out of the answer. */
const SONGS_AT_ONCE = 12;
const MOST = "100";

const quoted = (name: string) => `"${name.replace(/[\\"]/g, " ").trim()}"`;
const withoutRemarks = (name: string) => name.replace(/\s*[([][^)\]]*[)\]]/g, "").trim() || name;
const formsOf = (name: string) => [...new Set([nameId(name), nameId(withoutRemarks(name))])];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, x] of [...a].entries()) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++)
      next.push(Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + (x === b[j] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** Whether both name one song. A file name can have a typing error, or only the start of the name. */
function isSameSong(a: string, b: string): boolean {
  return formsOf(a).some((x) =>
    formsOf(b).some((y) => {
      if (x === y) return true;
      const [short, long] = x.length < y.length ? [x, y] : [y, x];
      if (short.length < 5) return false;
      return long.startsWith(`${short} `) || distance(x, y) <= long.length / 6;
    }),
  );
}

export function createMusicBrainz({
  fetch: get = (url: string, init: RequestInit) => fetch(url, init),
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
} = {}) {
  let next = 0;
  async function request<T>(schema: z.ZodType<T>, what: string, query: object): Promise<T> {
    const address = `https://musicbrainz.org/ws/2/${what}?${new URLSearchParams({
      fmt: "json",
      limit: MOST,
      ...query,
    }).toString()}`;
    for (let attempt = 1; ; attempt++) {
      const now = Date.now();
      const start = Math.max(now, next);
      next = start + PAUSE;
      if (start > now) await wait(start - now);
      let answer: unknown;
      try {
        const response = await get(address, { signal: AbortSignal.timeout(30_000) });
        // It refuses everything for a while when it is asked too often.
        if (response.status === 403)
          throw new LookupError("offline", "MusicBrainz refused to answer.");
        if (response.status !== 503 && response.status !== 429 && !response.ok)
          throw new LookupError("failed", `MusicBrainz answered with error ${response.status}.`);
        answer = response.ok ? await response.json() : null;
      } catch (error) {
        if (error instanceof LookupError) throw error;
        throw new LookupError("offline", "MusicBrainz could not be reached.");
      }
      if (answer !== null) {
        const read = schema.safeParse(answer);
        if (read.success) return read.data;
        throw new LookupError("failed", "The answer of MusicBrainz could not be read.");
      }
      if (attempt === ATTEMPTS)
        throw new LookupError("offline", "MusicBrainz is too busy to answer.");
      await wait(1000 * attempt);
    }
  }

  interface Candidate {
    id: string;
    title: string;
    isAlbum: boolean;
    isPlain: boolean;
    performers: Set<string>;
    years: number[];
    /** The titles in the library of the songs that are on it. */
    songs: Set<string>;
  }

  /** The albums with this name, and which of the songs each one has. */
  async function candidatesFor({ name, songs }: FolderAlbum): Promise<Candidate[]> {
    const found = new Map<string, Candidate>();
    for (let i = 0; i < songs.length; i += SONGS_AT_ONCE) {
      const part = songs.slice(i, i + SONGS_AT_ONCE);
      const names = new Set(
        part.flatMap(({ title }) => [title.name, withoutRemarks(title.name)].map(quoted)),
      );
      const { recordings } = await request(recordingsSchema, "recording", {
        query: `release:${quoted(withoutSoundtrack(name))} AND (${[...names].map((song) => `recording:${song}`).join(" OR ")})`,
      });
      for (const { title, releases } of recordings) {
        const own = part.filter((song) => isSameSong(song.title.name, title));
        for (const { date, "artist-credit": credit, "release-group": group } of releases) {
          const candidate = found.get(group.id) ?? {
            id: group.id,
            title: group.title,
            isAlbum: group["primary-type"] !== "Single",
            isPlain: group["secondary-types"].every((type) => type === "Soundtrack"),
            performers: new Set<string>(),
            years: [],
            songs: new Set<string>(),
          };
          found.set(group.id, candidate);
          for (const { id } of own) candidate.songs.add(id);
          for (const { name: performer } of credit) candidate.performers.add(nameId(performer));
          const year = Number(/^\d{4}/.exec(date ?? "")?.[0]);
          if (year) candidate.years.push(year);
        }
      }
    }
    return [...found.values()];
  }

  /** Whether the songs of a folder are on the album that it is named after. */
  async function checkAlbum(folder: FolderAlbum, now = Date.now()): Promise<AlbumCheck> {
    const { name, performer, performerName, songs } = folder;
    const all = new Set(songs.map(({ id }) => id));
    const check = {
      of: albumStamp(folder),
      checkedAt: now,
      releaseGroup: null,
      year: null,
      misfits: [],
    };
    const rank = (one: Candidate) =>
      // The most songs, and then the most alike.
      one.songs.size * 16 +
      (one.id === folder.releaseGroup ? 8 : 0) +
      (simpleAlbum(one.title) === simpleAlbum(name) ? 4 : 0) +
      (performer !== null && one.performers.has(performer) ? 2 : 0) +
      (one.isAlbum ? 1 : 0) +
      (one.isPlain ? 0.5 : 0);
    const best = (await candidatesFor(folder)).toSorted((a, b) => rank(b) - rank(a))[0];
    if (best && best.songs.size * 2 >= all.size) {
      let misfits = [...all].filter((id) => !best.songs.has(id));
      if (misfits.length > 0) {
        // The search needs the exact words, so look at the whole list before a song is left out.
        const { releases } = await request(releasesSchema, "release", {
          "release-group": best.id,
          inc: "recordings",
        });
        const names = new Set(
          releases.flatMap(({ media }) => media.flatMap(({ tracks }) => tracks.map(({ title }) => title))),
        ); // prettier-ignore
        const nameOf = new Map(songs.map(({ id, title }) => [id, title.name]));
        misfits = misfits.filter(
          (id) => ![...names].some((one) => isSameSong(nameOf.get(id)!, one)),
        );
      }
      const year = best.years.length > 0 ? Math.min(...best.years) : null;
      return { ...check, result: "fits", releaseGroup: best.id, year, misfits };
    }
    if (performerName === null) return { ...check, result: "unknown" };
    const { "release-groups": groups } = await request(groupsSchema, "release-group", {
      query: `releasegroup:${quoted(withoutSoundtrack(name))} AND artist:${quoted(performerName)}`,
    });
    const isThere = groups.some(({ title }) => normalizeName(title) && simpleAlbum(title) === simpleAlbum(name)); // prettier-ignore
    return { ...check, result: isThere ? "wrong" : "unknown" };
  }

  return { checkAlbum };
}
export type MusicBrainz = ReturnType<typeof createMusicBrainz>;
