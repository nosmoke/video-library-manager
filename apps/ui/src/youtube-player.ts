/**
 * Talks to YouTube's embedded player by the messages that its own script sends, because that script
 * would otherwise run inside the app. See https://developers.google.com/youtube/iframe_api_reference.
 */

/** The player that remembers nothing about a person until a video plays. */
export const PLAYER = "https://www.youtube-nocookie.com";

export const playerAddress = (id: string, origin: string): string =>
  `${PLAYER}/embed/${encodeURIComponent(id)}?${new URLSearchParams({
    autoplay: "1",
    enablejsapi: "1",
    origin,
    playsinline: "1",
    rel: "0",
  }).toString()}`;

const command = (func: string, ...args: unknown[]) =>
  JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" });

export const playerMessage = {
  listen: JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
  follow: [command("addEventListener", "onStateChange"), command("addEventListener", "onError")],
  play: command("playVideo"),
  pause: command("pauseVideo"),
};
export const skipTo = (seconds: number): string => command("seekTo", Math.max(0, seconds), true);

export interface Heard {
  isReady: boolean;
  state?: "playing" | "ended" | "other";
  seconds?: number;
  /** The video is gone, or may not play in other apps. Any other problem can pass. */
  isUnavailable: boolean;
}

const ENDED = 0;
const PLAYING = 1;
/** Of the IFrame Player API: a wrong ID, removed or private, and not allowed in other apps. */
const UNAVAILABLE = new Set<unknown>([2, 100, 101, 150]);

/** What a message of the player says, or null when it is none. */
export function readPlayer(data: unknown): Heard | null {
  let message: { event?: unknown; info?: unknown } | null;
  try {
    message = typeof data === "string" ? (JSON.parse(data) as typeof message) : null;
  } catch {
    return null;
  }
  if (typeof message?.event !== "string") return null;
  const { event, info } = message;
  const more = (typeof info === "object" ? info : null) as {
    playerState?: unknown;
    currentTime?: unknown;
  } | null;
  const state = event === "onStateChange" ? info : more?.playerState;
  return {
    isReady: event === "onReady" || event === "initialDelivery",
    ...(typeof state === "number" && {
      state: state === ENDED ? "ended" : state === PLAYING ? "playing" : "other",
    }),
    ...(typeof more?.currentTime === "number" && { seconds: more.currentTime }),
    isUnavailable: event === "onError" && UNAVAILABLE.has(info),
  };
}
