import { expect, test, vi } from "vitest";
import {
  SECTIONS,
  bestTrailers,
  buildCatalog,
  createTmdb,
  createYoutube,
  findTrailers,
  isTrailerOf,
  packTitle,
  packTrailers,
  titleSchema,
  trailersFor,
  unpackFile,
  unpackTitle,
  unpackTrailers,
  withoutBroken,
  type TrailerFacts,
} from "../src/index.ts";

const [A, B, C, D] = ["a", "b", "c", "d"].map((letter) => letter.repeat(11)) as [string, string, string, string]; // prettier-ignore
const DAY = 24 * 3_600_000;
const facts: TrailerFacts = {
  of: "m1", checkedAt: 5000, ids: [A, B], isFromSearch: true, searchedAt: 4000, broken: [C],
}; // prettier-ignore
const entry = (fields: object = {}) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({
        kind: "movie", name: "Harbor", source: "tmdb", createdAt: 1, updatedAt: 1,
        tmdb: { type: "movie", id: 1, fetchedAt: 1 }, ...fields,
      }),
    ),
  ); // prettier-ignore
const answering = (body: unknown) =>
  vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(JSON.stringify(body))));

test("trailers are the same after packing, and nothing but the ID of a video gets into an address", () => {
  expect(unpackTrailers(packTrailers(facts))).toEqual(facts);
  const none = { ...facts, ids: [], isFromSearch: false, searchedAt: 0, broken: [] };
  expect(unpackTrailers(packTrailers(none))).toEqual(none);
  expect(unpackTrailers(packTrailers({ ...facts, ids: ["../x?y=1234", A] })).ids).toEqual([A]);
});

test("a title has a trailer in YouTube only when it has no trailer file", () => {
  const titles = new Map([
    ["m", entry()],
    ["other", entry({ tmdb: { type: "movie", id: 2, fetchedAt: 1 } })],
  ]);
  const trailers = new Map([
    ["m", facts],
    ["other", facts],
  ]);
  const itemsWith = (role: number, now = 6000) =>
    buildCatalog(
      titles,
      new Map([["f", unpackFile(JSON.stringify(["r", "a.mkv", 1, "m", 0, role]))]]),
      undefined, undefined, undefined, undefined, undefined, trailers, undefined, now,
    ).byKey; // prettier-ignore
  const movie = itemsWith(0).get("title_m")!;
  expect(movie.youtubeTrailers).toEqual([A, B]);
  expect(SECTIONS.trailers(movie)).toBe(true);
  // It was looked up for another title.
  expect(itemsWith(0).get("title_other")!.youtubeTrailers).toEqual([]);
  const withFile = itemsWith(1).get("title_m")!;
  expect(withFile).toMatchObject({ trailers: 1, youtubeTrailers: [] });
  // YouTube allows keeping the results of a search for 30 days.
  expect(itemsWith(0, 5000 + 30 * DAY).get("title_m")!.youtubeTrailers).toEqual([]);
  expect(trailersFor(entry(), { ...facts, isFromSearch: false }, 90 * DAY)).toEqual([A, B]);
});

test("a video that does not play makes room for the next, and the last one for a new look", () => {
  const once = withoutBroken(facts, [A]);
  expect(once).toMatchObject({ ids: [B], checkedAt: 5000, broken: [C, A] });
  expect(withoutBroken(once, [B])).toMatchObject({ ids: [], checkedAt: 0, broken: [C, A, B] });
});

const candidate = (id: string, change: object = {}) => ({
  id, isOfficial: true, isTeaser: false, isEnglish: true, ...change,
}); // prettier-ignore

test("TMDB tells the trailers and teasers in YouTube, and who made the title", async () => {
  const video = (key: string, type: string, iso_639_1: string, official = true, site = "YouTube") =>
    ({ key, type, iso_639_1, official, site }); // prettier-ignore
  const fetch = answering({
    production_companies: [{ name: "Lantern Pictures" }, {}],
    networks: [{ name: "HBO" }],
    videos: {
      results: [
        video(D, "Teaser", "de"),
        video(B, "Trailer", "en", false),
        video(C, "Clip", "en"),
        video("76979871", "Trailer", "en", true, "Vimeo"),
        { key: 5 },
      ],
    },
  });
  const found = await createTmdb("0".repeat(32), { fetch }).trailers({ type: "tv", id: 7 }, "de");
  expect(found).toEqual({
    companies: ["Lantern Pictures", "HBO"],
    videos: [
      candidate(D, { isTeaser: true, isEnglish: false }),
      candidate(B, { isOfficial: false }),
    ],
  });
  const url = new URL(fetch.mock.calls[0]![0]);
  expect(url.pathname).toBe("/3/tv/7");
  expect(url.searchParams.get("include_video_language")).toBe("en,de,null");
});

test("the channel of whoever made the title comes first, then other studios, then what TMDB calls official", () => {
  const on = (channel: string | null, isLimited = false) => ({ channel, isLimited, seconds: 100 });
  const first = (channels: Record<string, string>, videos = [A, B].map((id) => candidate(id))) =>
    bestTrailers(
      videos,
      ["Lantern Pictures", "HBO"],
      new Map(Object.entries(channels).map(([id, channel]) => [id, on(channel)])),
    )[0];
  expect(first({ [A]: "Movie Trailers Today", [B]: "Lantern Pictures UK" })).toBe(B);
  expect(first({ [A]: "Sony Pictures Entertainment", [B]: "Lantern" })).toBe(B);
  expect(first({ [A]: "Movie Trailers Today", [B]: "Warner Bros. Pictures" })).toBe(B);
  // A name that only begins like that of the studio.
  expect(first({ [A]: "Someone", [B]: "Lantern Trailers" })).toBe(A);
  // An official teaser beats a copy of the trailer that somebody else made public.
  const teaser = [candidate(A, { isOfficial: false }), candidate(B, { isTeaser: true })];
  expect(first({ [A]: "Someone", [B]: "HBO" }, teaser)).toBe(B);
  const others = [
    candidate(A, { isOfficial: false }),
    candidate(B, { isEnglish: false }),
    candidate(C, { isTeaser: true }),
    candidate(D),
  ];
  expect(bestTrailers(others, [], undefined)).toEqual([D, B, C]);
  expect(bestTrailers(others, [], new Map([[A, on(null)]]))).toEqual([A]);
});

test("a search takes the studio's own video, even when it is not the first result", async () => {
  const youtube = {
    searchVideos: () =>
      Promise.resolve([
        { id: A, name: "Lantern Hill Official Trailer (1999)" },
        { id: B, name: "Lantern Hill - Trailer" },
        { id: C, name: "Lantern Hill Trailer and the whole movie" },
      ]),
    playable: () =>
      Promise.resolve(
        new Map([
          [A, { channel: "Old Trailers", isLimited: false, seconds: 100 }],
          [B, { channel: "Lantern Films", isLimited: true, seconds: 100 }],
          [C, { channel: "Lantern Films", isLimited: false, seconds: 5000 }],
        ]),
      ),
  };
  const title = entry({ name: "Lantern Hill", year: 1999 });
  expect(await findTrailers(youtube, title, ["Lantern Pictures"])).toEqual([B, A]);
  expect(await findTrailers(youtube, title, ["Lantern Pictures"], [B])).toEqual([A]);
});

test("a video plays only when it is there, for everyone and in other apps", async () => {
  const video = (id: string, status: object = {}, details: object = {}) => ({
    id,
    snippet: { channelTitle: "Lantern" },
    status: { embeddable: true, privacyStatus: "public", ...status },
    contentDetails: { duration: "PT2M31S", ...details },
  });
  const fetch = answering({
    items: [
      video(A),
      video(B, { embeddable: false }),
      video(C, {}, { contentRating: { ytRating: "ytAgeRestricted" } }),
      video(D, { privacyStatus: "unlisted" }, { duration: "PT1H2S", regionRestriction: { blocked: ["DE"] } }),
    ],
  }); // prettier-ignore
  const playable = await createYoutube("key", { fetch }).playable([A, B, C, D, "e".repeat(11), A]);
  expect([...playable]).toEqual([
    [A, { channel: "Lantern", seconds: 151, isLimited: false }],
    [D, { channel: "Lantern", seconds: 3602, isLimited: true }],
  ]);
  expect(new URL(fetch.mock.calls[0]![0]).searchParams.get("id")).toBe(
    [A, B, C, D, "e".repeat(11)].join(),
  );
});

test.each([
  ["Lantern Hill | Official Trailer (HD)", true],
  ["LANTERN HILL Trailer (1999) Dana Finch", true],
  ["Lantern Hill - Teaser Trailer 1998", true],
  ["Studio Films: The Lantern Hill, trailer", true],
  ["Lantern Hill 2024 Trailer", false],
  ["Lantern Hill Trailer Reaction", false],
  ["Lantern Hill - Fan Made Trailer", false],
  ["Lantern Hill full movie", false],
  ["Lantern Trailer", false],
])("%s is a trailer of Lantern Hill: %s", (name, isOne) => {
  expect(isTrailerOf(name, ["Lantern Hill", null], 1999)).toBe(isOne);
});

test("one short word is in many names, so the year must be there too", () => {
  expect(isTrailerOf("Harbor (1999) Official Trailer", ["Harbor"], 1999)).toBe(true);
  expect(isTrailerOf("Harbor Official Trailer", ["Harbor"], 1999)).toBe(false);
  expect(isTrailerOf("Pearl Harbor (1999) Trailer", ["Harbor"], 1999)).toBe(false);
});
