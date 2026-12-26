/**
 * YouTube: which videos a web series has. Its rules ask that what it says is fetched again or deleted
 * within 30 days, and nothing from it goes to Claude; see "Settled choices" in ROADMAP.md. Every
 * request here costs 1 of the 10,000 units of a day, but only 100 searches a day are allowed.
 */
import { z } from "zod";
import type { YoutubeList, YoutubeVideo } from "../format.ts";
import { dateInName, videoName } from "../video-names.ts";
import { fileKeys, showsFrom, titleKeys } from "./episode-titles.ts";
import { normalizeName } from "./names.ts";
import { LookupError, dayFrom, list, maybeText, remembering } from "./tmdb.ts";
import { plainText } from "./tvmaze.ts";

const DAY = 24 * 60 * 60 * 1000;
/** Often enough to notice new videos, and long before the 30 days are over. */
const REFRESH_AFTER = 7 * DAY;
const KEEP = 30 * DAY;

/** Whether it may still be shown. What is older has to be fetched again, or deleted. */
export const isCurrent = ({ fetchedAt }: Pick<YoutubeList, "fetchedAt">, now: number): boolean =>
  now - fetchedAt < KEEP;

/** Those of a channel have a fixed form, and those of playlists begin differently. */
export const isChannel = (id: string): boolean => /^UC[\w-]{22}$/.test(id);

export const youtubeAddress = (id: string): string =>
  isChannel(id)
    ? `https://www.youtube.com/channel/${id}`
    : `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`;
export const youtubeVideoAddress = (id: string): string =>
  `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;

/** A search result. */
export interface YoutubeChoice {
  id: string;
  name: string;
  channel: string;
}
export type YoutubeContent = Pick<YoutubeList, "id" | "name" | "channel" | "videos"> & {
  /** Whoever made the list also made nearly all of its videos. */
  isOfficial: boolean;
  /** False when there are more videos than were asked for. */
  isWhole: boolean;
};

export const youtubeRecord = (
  { id, name, channel, videos }: YoutubeContent,
  now: number,
): YoutubeList => ({
  id,
  name,
  channel,
  videos,
  fetchedAt: now,
  refreshAt: now + REFRESH_AFTER,
});

/** What an address of a playlist or channel names, or null for any other text. */
export function readYoutubeAddress(text: string): { id: string } | { handle: string } | null {
  const typed = text.trim();
  if (/^@[^\s/]+$/.test(typed)) return { handle: typed };
  const address = /^https?:/i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (!/^(?:(?:www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(url.hostname)) return null;
  const listId = url.searchParams.get("list");
  if (listId) return { id: listId };
  const [first = "", second = ""] = url.pathname.split("/").filter(Boolean);
  if (first === "channel" && isChannel(second)) return { id: second };
  return first.startsWith("@") ? { handle: decodeURIComponent(first) } : null;
}

const pageSchema = z.object({
  items: list(z.unknown()),
  nextPageToken: maybeText,
});
const infoSchema = z.object({
  id: z.string(),
  snippet: z.object({ title: maybeText, channelTitle: maybeText, channelId: maybeText }),
  contentDetails: z
    .object({ relatedPlaylists: z.object({ uploads: maybeText }).nullish() })
    .nullish(),
});
const itemSchema = z.object({
  snippet: z.object({ title: maybeText, videoOwnerChannelId: maybeText }),
  // Private and deleted videos have no date.
  contentDetails: z.object({ videoId: z.string().min(1), videoPublishedAt: maybeText }),
});
const resultSchema = z.object({
  id: z.object({ playlistId: maybeText, channelId: maybeText }),
  snippet: z.object({ title: maybeText, channelTitle: maybeText }),
});
const videoResultSchema = z.object({
  id: z.object({ videoId: z.string().min(1) }),
  snippet: z.object({ title: maybeText }),
});
const stateSchema = z.object({
  id: z.string(),
  snippet: z.object({ channelTitle: maybeText }).nullish(),
  status: z.object({ embeddable: z.boolean().nullish(), privacyStatus: maybeText }),
  contentDetails: z.object({
    duration: maybeText,
    regionRestriction: z.unknown().optional(),
    contentRating: z.object({ ytRating: maybeText }).nullish(),
  }),
});
const problemSchema = z.object({
  error: z.object({
    errors: list(z.object({ reason: maybeText })),
    details: list(z.object({ reason: maybeText })),
  }),
});

/** "PT2M31S" */
function secondsOf(duration: string | null): number {
  const [, hours, minutes, seconds] =
    /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(duration ?? "") ?? [];
  return Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
}

/** A video that other apps may play. */
export interface PlayableVideo {
  /** The name of the channel that published it. */
  channel: string | null;
  seconds: number;
  /** Not in every country. */
  isLimited: boolean;
}

const PER_PAGE = 50;
/** 5,000 videos. The newest ones of a channel come first. */
const MOST_PAGES = 100;

export type Youtube = ReturnType<typeof createYoutube>;

/** Remembers what it was asked, so use a new one for each piece of work. */
export function createYoutube(
  key: string,
  {
    fetch: get = (url: string, init: RequestInit) => fetch(url, init),
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  } = {},
) {
  /** Null when YouTube does not have it. */
  async function request(path: string, parameters: Record<string, string>) {
    const url = `https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(parameters).toString()}`;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await get(url, {
          headers: { "X-Goog-Api-Key": key },
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new LookupError("offline", "YouTube could not be reached.");
      }
      if (response.ok) return pageSchema.parse(await response.json());
      if (response.status === 404) return null;
      if (response.status >= 500 && attempt < 3) {
        await wait(2 ** attempt * 1000);
        continue;
      }
      throw problemFrom(response.status, await response.json().catch(() => null));
    }
  }

  async function info(filter: Record<string, string>, isOfChannel: boolean) {
    const page = await request(isOfChannel ? "channels" : "playlists", {
      part: isOfChannel ? "snippet,contentDetails" : "snippet",
      ...filter,
    });
    return infoSchema.safeParse(page?.items[0]).data ?? null;
  }

  async function videosOf(playlistId: string, pages: number) {
    const videos: YoutubeVideo[] = [];
    const owners: (string | null)[] = [];
    let pageToken: string | null = null;
    for (let i = 0; i < pages; i++) {
      const page = await request("playlistItems", {
        part: "snippet,contentDetails",
        maxResults: String(PER_PAGE),
        playlistId,
        ...(pageToken ? { pageToken } : {}),
      });
      // Null for a playlist that is gone, and for a channel without videos.
      if (!page) return null;
      for (const raw of page.items) {
        const { snippet, contentDetails } = itemSchema.safeParse(raw).data ?? {};
        const date = dayFrom(contentDetails?.videoPublishedAt?.slice(0, 10) ?? null);
        if (!snippet?.title || !contentDetails || !date) continue;
        videos.push({ id: contentDetails.videoId, name: snippet.title, date });
        owners.push(snippet.videoOwnerChannelId);
      }
      pageToken = page.nextPageToken;
      if (!pageToken) break;
    }
    // A playlist can have a video twice.
    const once = [...new Map(videos.map((video) => [video.id, video])).values()];
    return { videos: once, owners, isWhole: !pageToken };
  }

  async function load(
    wanted: { id: string } | { handle: string },
    pages: number,
  ): Promise<YoutubeContent | null> {
    const isOfChannel = "handle" in wanted || isChannel(wanted.id);
    const found = await info(
      "handle" in wanted ? { forHandle: wanted.handle } : { id: wanted.id },
      isOfChannel,
    );
    const playlistId = isOfChannel ? found?.contentDetails?.relatedPlaylists?.uploads : found?.id;
    if (!found?.snippet.title || !playlistId) return null;
    const content = await videosOf(playlistId, pages);
    if (!content) return null;
    const { videos, owners, isWhole } = content;
    const own = owners.filter((owner) => owner === found.snippet.channelId).length;
    return {
      id: found.id,
      name: found.snippet.title,
      channel: (isOfChannel ? null : found.snippet.channelTitle) ?? found.snippet.title,
      videos,
      isOfficial: isOfChannel || own >= owners.length * 0.8,
      isWhole,
    };
  }

  /** Playlists and channels with this name. A day has only 100 of these. */
  async function search(name: string): Promise<YoutubeChoice[]> {
    const page = await request("search", {
      part: "snippet",
      type: "playlist,channel",
      maxResults: "15",
      q: name,
    });
    return (page?.items ?? []).flatMap((raw): YoutubeChoice[] => {
      const { id, snippet } = resultSchema.safeParse(raw).data ?? {};
      const listId = id?.playlistId ?? id?.channelId;
      // Only here, names have entities such as "&amp;".
      const title = plainText(snippet?.title ?? null);
      if (!listId || !title) return [];
      return [{ id: listId, name: title, channel: plainText(snippet!.channelTitle) ?? title }];
    });
  }

  /** Videos with this name that other apps may play. It counts as a search too. */
  async function searchVideos(name: string): Promise<{ id: string; name: string }[]> {
    const page = await request("search", {
      part: "snippet",
      type: "video",
      videoEmbeddable: "true",
      maxResults: "10",
      q: name,
    });
    return (page?.items ?? []).flatMap((raw) => {
      const { id, snippet } = videoResultSchema.safeParse(raw).data ?? {};
      const title = plainText(snippet?.title ?? null);
      return id && title ? [{ id: id.videoId, name: title }] : [];
    });
  }

  /** Which of these are still there and play in other apps, for everyone. */
  async function playable(ids: readonly string[]): Promise<Map<string, PlayableVideo>> {
    const found = new Map<string, PlayableVideo>();
    const all = [...new Set(ids)];
    for (let i = 0; i < all.length; i += PER_PAGE) {
      const page = await request("videos", {
        part: "snippet,status,contentDetails",
        id: all.slice(i, i + PER_PAGE).join(","),
        maxResults: String(PER_PAGE),
      });
      for (const raw of page?.items ?? []) {
        const { id, snippet, status, contentDetails } = stateSchema.safeParse(raw).data ?? {};
        if (!id || !status?.embeddable || status.privacyStatus === "private") continue;
        // These ask to sign in on YouTube's own page.
        if (contentDetails!.contentRating?.ytRating === "ytAgeRestricted") continue;
        found.set(id, {
          channel: snippet?.channelTitle ?? null,
          seconds: secondsOf(contentDetails!.duration),
          isLimited: Boolean(contentDetails!.regionRestriction),
        });
      }
    }
    return found;
  }

  const once = remembering();
  return {
    search: (name: string) => once(`search ${name}`, () => search(name)),
    load: (wanted: { id: string } | { handle: string }, pages = MOST_PAGES) =>
      once(`load ${pages} ${JSON.stringify(wanted)}`, () => load(wanted, pages)),
    searchVideos,
    playable,
    /** Fails when YouTube does not accept the key. */
    check: async () => void (await request("channels", { part: "id", forHandle: "@YouTube" })),
  };
}

function problemFrom(status: number, body: unknown): LookupError {
  const { errors = [], details = [] } = problemSchema.safeParse(body).data?.error ?? {};
  const reasons = [...errors, ...details].map(({ reason }) => reason);
  const has = (...any: string[]) => any.some((reason) => reasons.includes(reason));
  if (has("quotaExceeded", "dailyLimitExceeded", "RATE_LIMIT_EXCEEDED"))
    return new LookupError("failed", "Today’s free YouTube limit is used up.");
  if (has("accessNotConfigured", "SERVICE_DISABLED"))
    return new LookupError(
      "key",
      "YouTube Data API v3 is not turned on in the Google Cloud project of this key.",
    );
  if (has("API_KEY_SERVICE_BLOCKED"))
    return new LookupError("key", "This key is not allowed to use YouTube Data API v3.");
  if (has("API_KEY_HTTP_REFERRER_BLOCKED", "API_KEY_IP_ADDRESS_BLOCKED"))
    return new LookupError("key", "This key only works from certain addresses. Remove that limit.");
  if (has("API_KEY_INVALID", "keyInvalid", "keyExpired"))
    return new LookupError("key", "YouTube did not accept the key.");
  return new LookupError("failed", `YouTube answered with error ${status}.`);
}

const VIDEO_ID = /\[([\w-]{11})\]$/;

/** Finds the video that a file is, by the ID that some download tools add, or else by its title. */
export function videoFinder(
  names: readonly (string | null)[],
  videos: readonly YoutubeVideo[],
): (path: string) => YoutubeVideo | null {
  const known = names.filter((name) => name !== null);
  const shows = showsFrom(known);
  const byId = new Map(videos.map((video) => [video.id, video]));
  const forms = {
    exact: new Map<string, YoutubeVideo[]>(),
    loose: new Map<string, YoutubeVideo[]>(),
  };
  for (const video of videos) {
    const keys = titleKeys(video.name, shows);
    for (const form of ["exact", "loose"] as const)
      forms[form].set(keys[form], [...(forms[form].get(keys[form]) ?? []), video]);
  }
  return (path) => {
    const stem = path.replace(/\.[a-z0-9]{2,5}$/i, "");
    const own = byId.get(VIDEO_ID.exec(stem)?.[1] ?? "");
    if (own) return own;
    const date = dateInName(path);
    const wanted = [...fileKeys(path, shows), ...fileKeys(videoName(path, known), shows)];
    for (const key of new Set(wanted))
      for (const form of ["exact", "loose"] as const) {
        const same = forms[form].get(key) ?? [];
        if (same.length === 1) return same[0]!;
        // Two with one title are told apart by the date, or not at all.
        if (same.length > 1) return same.find((video) => video.date === date) ?? null;
      }
    return null;
  };
}

/** How many results are compared with the files. */
const MOST_TRIED = 5;
/** 1,000 videos are enough to tell whether it is the right one. */
const PAGES_TO_COMPARE = 20;

const plainName = (name: string) => normalizeName(name).replaceAll(" ", "").replace(/s$/, "");

/**
 * The playlist or channel of a web series. The search only proposes. What counts is that its videos
 * have the titles of at least half of the files, and that they belong to whoever made the list.
 */
export async function findYoutubeList(
  youtube: Pick<Youtube, "search" | "load">,
  names: readonly [string, ...(string | null)[]],
  paths: readonly string[],
): Promise<YoutubeContent | null> {
  const wanted = new Set(names.flatMap((name) => (name ? [plainName(name)] : [])));
  let best: { content: YoutubeContent; matches: number } | null = null;
  for (const { id } of (await youtube.search(names[0])).slice(0, MOST_TRIED)) {
    const content = await youtube.load({ id }, PAGES_TO_COMPARE);
    if (!content?.isOfficial) continue;
    // A channel can also have much that is not this series.
    if (isChannel(id) && !wanted.has(plainName(content.name))) continue;
    const find = videoFinder(names, content.videos);
    const matches = paths.filter((path) => find(path)).length;
    if (matches === 0 || matches * 2 < paths.length) continue;
    const isBetter =
      !best ||
      matches > best.matches ||
      (matches === best.matches && content.videos.length > best.content.videos.length);
    if (isBetter) best = { content, matches };
  }
  if (!best) return null;
  return best.content.isWhole ? best.content : youtube.load({ id: best.content.id });
}
