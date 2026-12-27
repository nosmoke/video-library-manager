import { expect, test, vi } from "vitest";
import {
  createTvdb,
  notInList,
  switchList,
  tvdbChoices,
  type EpisodeInfo,
  type SeriesFile,
} from "../../src/index.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const raw = (seasonNumber: number, number: number, name: string | null, aired = "2020-01-01") => ({
  seasonNumber, number, name, aired, overview: null, runtime: 3,
}); // prettier-ignore

/** Answers by the path, and remembers what was asked. */
function service(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const fetch = vi.fn((url: string, init: RequestInit) => {
    const path = url.replace("https://api4.thetvdb.com/v4/", "");
    asked.push(path);
    if (path === "login") {
      const { apikey } = JSON.parse(init.body as string) as { apikey: string };
      return Promise.resolve(
        apikey === "good"
          ? json({ data: { token: "T" } })
          : json({ message: "InvalidAPIKey" }, 401),
      );
    }
    expect(init.headers).toEqual({ Authorization: "Bearer T" });
    return Promise.resolve(path in answers ? json(answers[path]) : json({}, 404));
  });
  return { asked, tvdb: createTvdb("good", { fetch }), fetch };
}

test("all pages of a list are read with one login, and the token never leaves the headers", async () => {
  const { tvdb, asked } = service({
    "series/7/episodes/default?page=0": {
      data: {
        series: { originalLanguage: "eng" },
        episodes: [raw(1, 1, "The Kite"), { odd: true }],
      },
      links: { next: "more" },
    },
    "series/7/episodes/default?page=1": {
      data: { episodes: [raw(1, 2, "Rain", "soon")] },
      links: { next: null },
    },
  });
  expect(await tvdb.episodes(7)).toEqual([
    { season: 1, episode: 1, name: "The Kite", airDate: "2020-01-01", overview: null, runtimeMinutes: 3 },
    { season: 1, episode: 2, name: "Rain", airDate: null, overview: null, runtimeMinutes: 3 },
  ]); // prettier-ignore
  expect(await tvdb.episodes(8)).toBeNull();
  expect(asked.filter((path) => path === "login")).toHaveLength(1);
});

test("a series in another language gets its English titles where there are some", async () => {
  const { tvdb } = service({
    "series/7/episodes/default?page=0": {
      data: {
        series: { originalLanguage: "swe" },
        episodes: [raw(1, 1, "Draken"), raw(1, 2, "Regn")],
      },
    },
    "series/7/episodes/default/eng?page=0": {
      data: { episodes: [raw(1, 1, "The Kite"), raw(1, 2, null)] },
    },
  });
  expect((await tvdb.episodes(7))!.map(({ name }) => name)).toEqual(["The Kite", "Regn"]);
});

test("a refused key is explained, and a busy service is asked again", async () => {
  const { fetch } = service({});
  await expect(createTvdb("bad", { fetch }).check()).rejects.toMatchObject({
    reason: "key",
    message: expect.stringContaining("did not accept the key") as string,
  });
  const busy = vi
    .fn(() => Promise.resolve(json({ data: { token: "T" } })))
    .mockResolvedValueOnce(json({}, 503));
  await createTvdb("good", { fetch: busy, wait: () => Promise.resolve() }).check();
  expect(busy).toHaveBeenCalledTimes(2);
});

test("a number that another source knows is used, and else only the same name", async () => {
  const result = (tvdb_id: string, name: string, year: string, more = {}) => ({
    tvdb_id,
    name,
    year,
    ...more,
  });
  const { tvdb, asked } = service({
    "search?query=Nine+Minute+Tales&type=series&limit=20": {
      data: [
        result("1", "Nine Minute Tales", "2004"),
        result("2", "Nine Minute Tales Extra", "2004"),
        result("3", "Neun", "1980", { translations: { eng: "Nine Minute Tales" } }),
      ],
    },
  }); // prettier-ignore
  const series = { names: ["Nine Minute Tales", null], year: 2005, isWeb: false };
  expect(await tvdbChoices(tvdb, { ...series, tvdb: [null, 9, 9] })).toEqual([
    { id: 9, isGuess: false, isSameYear: false },
  ]);
  expect(asked).toEqual([]);
  expect(await tvdbChoices(tvdb, { ...series, tvdb: [null] })).toEqual([
    { id: 1, isGuess: true, isSameYear: true },
  ]);
  // When a web series began is a guess.
  expect(await tvdbChoices(tvdb, { ...series, isWeb: true, tvdb: [] })).toHaveLength(2);
});

const episode = (
  season: number,
  number: number,
  name: string | null,
  airDate: string | null = null,
): EpisodeInfo => ({
  season,
  episode: number,
  name,
  airDate,
  overview: null,
  runtimeMinutes: null,
});
const file = (id: string, path: string, more: Partial<SeriesFile> = {}): SeriesFile => ({
  id, path, role: "main", season: null, episode: null, episodeEnd: null, identifiedBy: "claude", status: "present", ...more,
}); // prettier-ignore
const names = ["Nine Minute Tales"];
const old = [episode(1, 1, "The Kite"), episode(1, 2, "Harbor"), episode(1, 3, "Rain")];
const fresh = [
  episode(1, 1, "Harbor"), episode(1, 2, "Snow"), episode(1, 3, "The Kite"), episode(2, 1, "Rain"),
]; // prettier-ignore

test("videos and marks stay with their episodes when another list numbers them differently", () => {
  const change = switchList({
    names, old, fresh,
    files: [
      file("kite", "The Kite.mp4", { season: 1, episode: 1 }),
      file("hand", "something.mp4", { season: 1, episode: 2, identifiedBy: "user" }),
      file("snow", "Snow.mp4"),
      file("left", "Snow, by hand.mp4", { identifiedBy: "user" }),
      file("making", "Making of Rain.mp4", { role: "featurette", season: 1, episode: 3 }),
    ],
    marks: ["s1e1", "s1e2", "s1e3", "f:snow", "main"],
  })!; // prettier-ignore
  const place = (season: number, number: number) => ({ season, episode: number, episodeEnd: null });
  expect(Object.fromEntries(change.places)).toEqual({
    kite: place(1, 3),
    hand: place(1, 1),
    snow: place(1, 2),
    making: place(2, 1),
  });
  expect(["s1e1", "s1e2", "s1e3", "f:snow", "main"].map(change.keyOf)).toEqual([
    "s1e3", "s1e1", "s2e1", "f:snow", "main",
  ]); // prettier-ignore
  expect(change.marksFor.get("snow")).toEqual(["s1e2"]);
});

test("a list is not used when one video, mark or number in a file name would lose its episode", () => {
  const change = (one: Partial<Parameters<typeof switchList>[0]>) =>
    switchList({ names, old, fresh, files: [], marks: [], ...one });
  expect(change({})).not.toBeNull();
  const without = fresh.filter(({ name }) => name !== "Rain");
  expect(change({ fresh: without })).not.toBeNull();
  expect(change({ fresh: without, marks: ["s1e3"] })).toBeNull();
  expect(
    change({ fresh: without, files: [file("a", "x.mp4", { season: 1, episode: 3 })] }),
  ).toBeNull();
  // The name of the file has the number of the old list.
  const named = file("a", "Tales.S01E01.mp4", { season: 1, episode: 1 });
  expect(change({ files: [named] })).toBeNull();
  // Two episodes in one file that are apart in the new list.
  const both = file("a", "x.mp4", { season: 1, episode: 1, episodeEnd: 2 });
  expect(change({ files: [both] })).toBeNull();
  // An episode that the old list lacks has the place that another one would get.
  const unknown = file("a", "x.mp4", { season: 2, episode: 1 });
  expect(change({ files: [unknown], marks: ["s1e3"] })).toBeNull();
});

test("without titles, the day or the same number tells which episode it is", () => {
  const change = (before: EpisodeInfo, after: EpisodeInfo) =>
    switchList({ names, files: [], marks: ["s1e1"], old: [before], fresh: [after] })?.keyOf("s1e1");
  expect(change(episode(1, 1, null, "2020-01-01"), episode(2, 4, "Rain", "2020-01-01"))).toBe("s2e4");
  expect(change(episode(1, 1, "Episode 1"), episode(1, 1, "Rain", "2020-01-01"))).toBe("s1e1");
  expect(change(episode(1, 1, null, "2020-01-01"), episode(1, 1, null, "2021-01-01"))).toBe(undefined);
  expect(change(episode(1, 1, "Kite"), episode(1, 1, "Rain"))).toBe(undefined);
}); // prettier-ignore

test("a video counts as missing from the list by its number, but specials and extras do not", () => {
  const files = [
    file("in", "", { season: 1, episode: 2 }),
    file("beyond", "", { season: 1, episode: 2, episodeEnd: 9 }),
    file("none", ""),
    file("special", "", { season: 0, episode: 4 }),
    file("trailer", "", { role: "trailer" }),
  ];
  expect(notInList(files, old).map(({ id }) => id)).toEqual(["beyond", "none"]);
});
