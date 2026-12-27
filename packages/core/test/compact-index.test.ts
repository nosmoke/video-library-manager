import { expect, test } from "vitest";
import {
  HDR_KINDS,
  INDEX_SHARDS,
  fileSchema,
  packFile,
  packTitle,
  shardOf,
  titleSchema,
  unpackFile,
  unpackTitle,
} from "../src/index.ts";

const now = 1_798_000_000_000;

const title = titleSchema.parse({
  kind: "series",
  name: "שטיסל",
  originalName: "שטיסל",
  englishName: "Shtisel",
  listedName: "Shtisl",
  language: "he",
  year: 2013,
  genres: ["Drama"],
  minimumAge: 12,
  tmdb: { type: "tv", id: 1, posterPath: "/poster.jpg", fetchedAt: now },
  tvmaze: { id: 526, posterPath: "481/12.jpg" },
  filmSeries: { name: null },
  people: { directors: [], writers: ["Ori Elon"], actors: ["Michael Aloni"] },
  source: "tmdb",
  createdAt: now,
  updatedAt: now,
});

const file = fileSchema.parse({
  rootId: "root-1",
  path: "TV/שטיסל/Season 1/S01E02-E03.mkv",
  size: 1,
  modifiedAt: now,
  fingerprint: "ab",
  durationSeconds: 2700.4,
  height: 1080,
  addedAt: now,
  updatedAt: now,
  titleId: "t1",
  type: "episode",
  season: 1,
  episode: 2,
  episodeEnd: 3,
  needsReview: true,
  reviewReason: "unsure",
  hasThumbnail: true,
});
const track = { language: "he", format: "SRT", title: null, forced: false, hearingImpaired: false };
const tracks = {
  audio: [{ language: "en", codec: "AC-3", channels: 6, title: null, atmos: false }],
  subtitles: [{ ...track, file: null }],
};

test("a title survives packing", () => {
  expect(unpackTitle(packTitle(title))).toEqual({
    album: null,
    albumYear: null,
    isWeb: false,
    isConcert: false,
    isMusical: false,
    isUnrated: false,
    youtube: null,
    tvdb: null,
    picture: null,
    kind: "series",
    name: "שטיסל",
    originalName: null, // same as the shown name
    englishName: "Shtisel",
    listedName: "Shtisl",
    language: "he",
    year: 2013,
    performer: null,
    genres: ["Drama"],
    minimumAge: 12,
    posterPath: "481/12.jpg",
    artPath: null,
    tmdb: "t1",
    tvmaze: 526,
    filmSeries: "",
    filmSeriesPoster: null,
    filmSeriesId: null,
    outline: null,
    episodeNames: null,
    people: { directors: [], writers: ["Ori Elon"], actors: ["Michael Aloni"] },
    addedAt: now,
  });
});

test("the index tells whether there is a wide picture, there is none, or nobody looked", () => {
  const pathOf = (art: object | null) =>
    unpackTitle(packTitle(titleSchema.parse({ ...title, art }))).artPath;
  expect(pathOf({ path: "/wide.jpg" })).toBe("/wide.jpg");
  expect(pathOf({ path: null })).toBe("");
  expect(pathOf(null)).toBeNull();
});

test("a file survives packing", () => {
  expect(unpackFile(packFile(file))).toEqual({
    rootId: "root-1",
    path: "TV/שטיסל/Season 1/S01E02-E03.mkv",
    titleId: "t1",
    type: "episode",
    role: "main",
    season: 1,
    episode: 2,
    episodeEnd: 3,
    durationSeconds: 2700,
    height: 1080,
    addedAt: now,
    modifiedAt: now,
    size: 1,
    missing: false,
    needsReview: true,
    hasThumbnail: true,
    isByHand: false,
    label: null,
    edition: null,
    reviewReason: "unsure",
    audio: null,
    subtitles: null,
    hdr: null,
  });
  const extra = { ...file, label: "Making of", edition: "4K" };
  expect(unpackFile(packFile(extra))).toMatchObject({ label: "Making of", edition: "4K" });
  for (const hdr of HDR_KINDS) expect(unpackFile(packFile({ ...file, hdr })).hdr).toBe(hdr);
  // A kind that only a newer app knows.
  expect(fileSchema.parse({ ...file, hdr: "newer" }).hdr).toBeNull();
});

test("people nobody looked for differ from a title without any", () => {
  const people = (value: typeof title.people) =>
    unpackTitle(packTitle({ ...title, people: value })).people;
  const none = { directors: [], writers: [], actors: [] };
  expect(people(null)).toBeNull();
  expect(people(none)).toEqual(none);
});

test("an entry from before label and edition still opens", () => {
  const older = JSON.stringify(["r", "a.mkv", 1, "t", 0, null, null, null, null, 60, 1080, 4]);
  expect(unpackFile(older)).toMatchObject({ hasThumbnail: true, label: null, edition: null });
});

test("an entry from before the date and size of the file says that they are not known", () => {
  expect(unpackFile(JSON.stringify(["r", "a.mkv", 1]))).toMatchObject({
    modifiedAt: null,
    size: null,
  });
});

test("season 0 and age 0 are kept, not treated as empty", () => {
  expect(unpackFile(packFile({ ...file, season: 0, episode: 0 }))).toMatchObject({
    season: 0,
    episode: 0,
  });
  expect(unpackTitle(packTitle({ ...title, minimumAge: 0 })).minimumAge).toBe(0);
});

test("an entry with fields or values from a newer app still opens", () => {
  const full = packFile({ ...file, label: "Pilot", edition: "4K", ...tracks }); // up to the last field
  const longer = JSON.stringify([...JSON.parse(full), "new field"]);
  expect(unpackFile(longer)).toEqual(unpackFile(full));
  expect(unpackFile(JSON.stringify(["r", "a.mkv", 1, "t", 99, 99]))).toMatchObject({
    type: null,
    role: "other-extra",
  });
});

test("shard numbers never change", () => {
  // These are stored in the database. If this fails, the format has changed.
  expect(["", "a", "t1", "שטיסל"].map(shardOf)).toMatchInlineSnapshot(`
    [
      "05",
      "12",
      "22",
      "01",
    ]
  `);
});

test("20,000 videos fit in 32 records, well below 1 MiB each", () => {
  const sizes = new Map<string, number>();
  const add = (id: string, packed: string) => {
    const bytes = Buffer.byteLength(id) + Buffer.byteLength(packed) + 2;
    sizes.set(shardOf(id), (sizes.get(shardOf(id)) ?? 0) + bytes);
  };
  for (let i = 0; i < 20_000; i++) {
    const path = `TV Shows/סדרה עם שם ארוך ${i % 300}/Season 01/Some.Long.Release.Name.S01E${i}.1080p.WEB-DL.x264-GROUP.mkv`;
    add(`file-id-${i}-abcdefgh`, packFile({ ...file, path, ...tracks }));
  }
  const some = (count: number) => Array.from({ length: count }, (_, i) => `Firstname Lastname${i}`);
  const people = { directors: some(2), writers: some(3), actors: some(15) };
  for (let i = 0; i < 9_000; i++) add(`title-id-${i}-abcdefgh`, packTitle({ ...title, people }));

  expect(sizes.size).toBe(INDEX_SHARDS);
  expect(Math.max(...sizes.values())).toBeLessThan(350_000);
});

test("a web series is marked in the index, and costs nothing for other titles", () => {
  expect(unpackTitle(packTitle({ ...title, isWeb: true })).isWeb).toBe(true);
  expect(packTitle({ ...title, isWeb: false })).toBe(packTitle(title));
  expect(unpackTitle(packTitle({ ...title, isConcert: true })).isConcert).toBe(true);
  expect(unpackTitle(packTitle({ ...title, isMusical: true })).isMusical).toBe(true);
});

test("the index says which list in YouTube a web series has, or why it has none", () => {
  const inIndex = (fields: object) =>
    unpackTitle(packTitle(titleSchema.parse({ ...title, ...fields }))).youtube;
  expect(inIndex({ youtube: { listId: "PL1" } })).toBe("PL1");
  expect(inIndex({ youtube: { listId: null, videos: 3 } })).toBe(3);
  expect(inIndex({ youtube: { listId: null }, userFields: ["youtube"] })).toBe("");
});

test("the index says which series in TheTVDB the episodes are from, or that it had no better list", () => {
  const inIndex = (tvdb: object | null) =>
    unpackTitle(packTitle(titleSchema.parse({ ...title, tvdb }))).tvdb;
  expect(inIndex({ id: 12 })).toBe("12");
  expect(inIndex({ id: null, videos: 3 })).toBe(3);
  expect(inIndex(null)).toBeNull();
});
