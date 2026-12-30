import { expect, test } from "vitest";
import {
  marksAfterMove,
  mayBeEpisode,
  placesOfExtras,
  profileItemSchema,
  type EpisodeInfo,
} from "../../src/index.ts";

const EPISODES = [
  [0, 1, "Around the Pond"],
  [1, 1, "The Lost Otter"],
  [1, 2, "הכירו את הינשוף"],
  [1, 3, "Moon at Noon"],
  [1, 4, "Snowball"],
  [2, 1, "Snowball"],
  [2, 2, "Episode 2"],
].map(([season, episode, name]) => ({
  season, episode, name, airDate: null, overview: null, runtimeMinutes: null,
})) as EpisodeInfo[]; // prettier-ignore

const main = { role: "main", season: 1, episode: 3, episodeEnd: null } as const;
const find = (path: string, videos: Parameters<typeof placesOfExtras>[3] = [main]) => {
  const at = placesOfExtras(["Animal Rescue"], EPISODES, [{ id: "a", path }], videos).get("a");
  return at ? [at.season, at.episode] : null;
};

test("an extra with the whole name of an episode is that episode", () => {
  expect(find("חיות/עונה 1/הכירו את הינשוף (1080p).mp4")).toEqual([1, 2]);
  expect(find("Animal Rescue/Season 1/The Lost Otter.mkv")).toEqual([1, 1]);
  expect(find("Animal Rescue/01 - The Lost Otter.mkv")).toEqual([1, 1]);
  expect(find("Animal Rescue - The Lost Otter 720p.mkv")).toEqual([1, 1]);
});

test("an extra stays one when anything speaks against the episode", () => {
  // It has more words, also in brackets.
  expect(find("The Lost Otter and Friends.mkv")).toBeNull();
  expect(find("The Lost Otter (Commentary).mkv")).toBeNull();
  // Another season, two of one name, a special, a name that says nothing, and one with a video.
  expect(find("Animal Rescue/Season 2/The Lost Otter.mkv")).toBeNull();
  expect(find("Snowball.mkv")).toBeNull();
  expect(find("Around the Pond.mkv")).toBeNull();
  expect(find("Episode 2.mkv")).toBeNull();
  expect(find("Moon at Noon.mkv")).toBeNull();
  // A video with several episodes has all of them. An extra has none.
  expect(find("The Lost Otter.mkv", [{ ...main, episode: 1, episodeEnd: 2 }])).toBeNull();
  expect(find("The Lost Otter.mkv", [{ ...main, role: "featurette", episode: 1 }])).toEqual([1, 1]);
});

test("a name or a folder that says that it is an extra is believed", () => {
  const may = (path: string, role: "main" | "trailer" | "featurette" = "featurette") =>
    mayBeEpisode({ path, role });
  expect(may("Animal Rescue/Season 1/The Lost Otter.mkv")).toBe(true);
  expect(may("Animal Rescue/Featurettes/The Lost Otter.mkv")).toBe(false);
  expect(may("Animal Rescue/Extras/Season 1/The Lost Otter.mkv")).toBe(false);
  expect(may("The Making of The Lost Otter.mkv")).toBe(false);
  expect(may("The Lost Otter.mkv", "trailer")).toBe(false);
  expect(may("The Lost Otter.mkv", "main")).toBe(false);
});

test("what was watched as an extra is watched as an episode", () => {
  const extra = {
    id: "a", path: "a.mkv", titleId: "t", type: "other", role: "featurette",
    season: 1, episode: null, episodeEnd: null, addedAt: 1, missing: false,
  } as const; // prettier-ignore
  const to = { season: 1, episode: 2, episodeEnd: null, type: "episode", role: "main" } as const;
  const item = profileItemSchema.parse({ updatedAt: 1, watched: { "f:a": 5 } });
  expect(marksAfterMove(item, [extra], new Map([["a", to]])).watched).toEqual({ s1e2: 5 });
});
