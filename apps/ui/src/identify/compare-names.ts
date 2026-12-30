/**
 * Compares names in a worker, because a series with thousands of videos takes a while and the
 * window would not respond meanwhile.
 */
import { nameWork, type NameWork, type Question, type Reply } from "./name-work.ts";

interface Waiting {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

let worker: Worker | null = null;
let lastId = 0;
const waiting = new Map<number, Waiting>();

function start(): Worker {
  const started = new Worker(new URL("./name-worker.ts", import.meta.url), { type: "module" });
  started.addEventListener("message", ({ data }: MessageEvent<Reply>) => {
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) asked?.reject(new Error(data.error));
    else asked?.resolve(data.result);
  });
  started.addEventListener("error", (event) => {
    // The next question starts a new one.
    started.terminate();
    worker = null;
    const problem = new Error(`Names could not be compared. ${event.message ?? ""}`.trim());
    for (const { reject } of waiting.values()) reject(problem);
    waiting.clear();
  });
  return started;
}

function ask<K extends keyof NameWork>(
  work: K,
  ...input: Parameters<NameWork[K]>
): Promise<ReturnType<NameWork[K]>> {
  return new Promise((resolve, reject) => {
    // Unit tests have none.
    if (typeof Worker === "undefined") {
      const run = nameWork[work] as (...input: unknown[]) => ReturnType<NameWork[K]>;
      resolve(run(...input));
      return;
    }
    worker ??= start();
    const id = ++lastId;
    const question: Question = { id, work, input };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- only windows have one
    worker.postMessage(question);
    waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
  });
}

type Video = Parameters<NameWork["placesByName"]>[2][number];
/** Only what is compared, because everything that is sent is copied. */
const only = <T extends Omit<Video, "id">>(video: T) => {
  const { path, season, episode, episodeEnd, durationSeconds, isByHand } = video;
  return { path, season, episode, episodeEnd, durationSeconds, isByHand };
};

/** See episodes-by-name.ts in the core. */
export const placesByName = (...[names, episodes, videos]: Parameters<NameWork["placesByName"]>) =>
  ask("placesByName", names, episodes, videos.map((one) => ({ ...only(one), id: one.id }))); // prettier-ignore

/** See extras-by-name.ts in the core. */
export const placesOfExtras = (
  ...[names, episodes, extras, videos]: Parameters<NameWork["placesOfExtras"]>
) =>
  ask(
    "placesOfExtras",
    names,
    episodes,
    extras.map(({ id, path }) => ({ id, path })),
    videos.map(({ role, season, episode, episodeEnd }) => ({ role, season, episode, episodeEnd })),
  );

/** See tvdb.ts in the core. */
export const hasTitleFrom = (...[episodes, names, videos]: Parameters<NameWork["hasTitleFrom"]>) =>
  ask("hasTitleFrom", episodes, names, videos.map(only));

export const countTitles = (...input: Parameters<NameWork["countTitles"]>) =>
  ask("countTitles", ...input);
