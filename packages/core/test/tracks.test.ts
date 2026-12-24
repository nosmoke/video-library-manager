import { expect, test } from "vitest";
import {
  describeTracks,
  fileSchema,
  languageTag,
  matchSubtitles,
  mayHaveAtmos,
  packFile,
  trackLanguages,
  trackNames,
  trackSounds,
  unpackFile,
} from "../src/index.ts";

test.each([
  ["eng", "en"],
  ["heb", "he"],
  ["iw", "he"],
  ["fre", "fr"],
  ["ger", "de"],
  ["en-US", "en"],
  ["pt_BR", "pt"],
  ["English", "en"],
  ["fil", "fil"],
  ["und", "und"],
  ["mul", "und"],
  ["", "und"],
  [null, "und"],
  ["???", "und"],
])("the language %j is stored as %s", (written, tag) => {
  expect(languageTag(written)).toBe(tag);
});

test("a track without a language may name it in its title", () => {
  expect(languageTag("und", "Hebrew (SDH)")).toBe("he");
  expect(languageTag(null, "Director's commentary")).toBe("und");
  expect(languageTag("eng", "Hebrew")).toBe("en");
});

/** The matched subtitle files as "video < file language". */
const match = (videos: string[], subtitles: string[]) =>
  [...matchSubtitles(videos, subtitles)].flatMap(([video, tracks]) =>
    tracks.map(({ file, language }) => `${video} < ${file} ${language}`),
  );

test("subtitle files are matched by name", () => {
  const videos = ["TV/S01E01.mkv", "TV/S01E01 Extra.mkv", "TV/S01E10.mkv"];
  expect(
    match(videos, [
      "TV/s01e01.HEB.srt",
      "TV/S01E01 Extra.en.srt",
      "TV/S01E10.srt",
      "TV/S01E1.he.srt",
      "TV/Subs/S01E10.he.srt",
      "TV/subs/S01E10/2_English.srt",
      "Other/S01E01.en.srt",
    ]),
  ).toEqual([
    "TV/S01E01 Extra.mkv < S01E01 Extra.en.srt en",
    "TV/S01E10.mkv < S01E10.srt und",
    "TV/S01E10.mkv < Subs/S01E10.he.srt he",
    "TV/S01E10.mkv < subs/S01E10/2_English.srt en",
    "TV/S01E01.mkv < s01e01.HEB.srt he",
  ]);
});

test("the only video in a folder gets the subtitles whatever they are called", () => {
  const videos = ["Up (2009)/Up.2009.1080p.mkv"];
  const files = ["English.srt", "It.is.no.fun.srt", "Subs/2_Hebrew.srt", "עברית.srt"];
  expect(
    match(
      videos,
      files.map((name) => `Up (2009)/${name}`),
    ),
  ).toEqual([
    "Up (2009)/Up.2009.1080p.mkv < English.srt en",
    "Up (2009)/Up.2009.1080p.mkv < It.is.no.fun.srt und",
    "Up (2009)/Up.2009.1080p.mkv < Subs/2_Hebrew.srt he",
    "Up (2009)/Up.2009.1080p.mkv < עברית.srt he",
  ]);
  // In the library folder itself too.
  expect(match(["Up.mkv"], ["Subs/en.srt", "Up.fr.srt"])).toEqual([
    "Up.mkv < Subs/en.srt en",
    "Up.mkv < Up.fr.srt fr",
  ]);
  expect(match(["a.mkv", "b.mkv"], ["English.srt"])).toEqual([]);
});

test("file names say what kind of subtitles they are", () => {
  const read = (name: string) => matchSubtitles(["Up.mkv"], [name]).get("Up.mkv")![0];
  expect(read("Up.en.forced.srt")).toMatchObject({ language: "en", forced: true, format: "SRT" });
  expect(read("Up.en.hi.srt")).toMatchObject({ language: "en", hearingImpaired: true });
  expect(read("Up.hi.srt")).toMatchObject({ language: "hi", hearingImpaired: false });
  expect(read("Up.English.SDH.ass")).toMatchObject({ language: "en", hearingImpaired: true });
});

test("a pair of VobSub files counts once", () => {
  expect(match(["Up.mkv"], ["Up.sub", "Up.idx"])).toEqual(["Up.mkv < Up.idx und"]);
  expect(match(["Up.mkv"], ["Up.sub"])).toEqual(["Up.mkv < Up.sub und"]);
});

const audio = (language: string | null, channels: number | null) => ({
  language,
  channels,
  codec: "AAC",
  title: null,
});
const subtitles = (language: string, forced = false) => ({
  language,
  forced,
  format: "SRT",
  title: null,
  hearingImpaired: false,
});
const file = (tracks: object) =>
  fileSchema.parse({
    rootId: "r",
    path: "a.mkv",
    size: 1,
    modifiedAt: 1,
    fingerprint: "x",
    addedAt: 0,
    updatedAt: 0,
    ...tracks,
  });

test("the index holds the languages in short", () => {
  const files = matchSubtitles(["a.mkv"], ["a.en.srt", "a.he.srt"]).get("a.mkv");
  const tracks = describeTracks(
    {
      audio: [audio("eng", 6), audio(null, 2), audio("heb", null), audio("ger", 3)],
      subtitles: [subtitles("heb"), subtitles("heb"), subtitles("fre", true)],
    },
    files,
  );
  const entry = unpackFile(packFile(file(tracks)));
  expect(entry.audio).toEqual(["en 5.1", "und 2.0", "he", "de 3.0"]);
  expect(entry.subtitles).toEqual(["he", "en+"]);
});

test("Dolby Atmos is kept in the record and in the index", () => {
  const tracks = describeTracks({
    audio: [
      { ...audio("eng", 6), atmos: true },
      { ...audio("eng", null), atmos: true },
      { ...audio("heb", 8), atmos: false },
    ],
    subtitles: [],
  });
  expect(tracks.audio?.map(({ atmos }) => atmos)).toEqual([true, true, false]);
  const { audio: short } = unpackFile(packFile(file(tracks)));
  expect(short).toEqual(["en 5.1 Atmos", "en Atmos", "he 7.1"]);
  expect(trackNames({ audio: short, subtitles: null }).audio).toEqual([
    "English 5.1 Atmos",
    "English Atmos",
    "Hebrew 7.1",
  ]);
  expect(trackLanguages(short!)).toEqual(["English", "Hebrew"]);
  expect(trackSounds(short!)).toEqual(["5.1", "Dolby Atmos", "7.1"]);
  expect(trackSounds(["en 2.0", "und", "he 3.0"])).toEqual(["Stereo"]);
});

test("only surround sound can turn out to be Dolby Atmos", () => {
  expect(mayHaveAtmos(["en 2.0", "he 5.1"])).toBe(true);
  // How many channels it has is not known.
  expect(mayHaveAtmos(["en"])).toBe(true);
  for (const known of [null, [], ["en 2.0", "he 1.0"], ["en 5.1 Atmos", "he 5.1"]])
    expect(mayHaveAtmos(known)).toBe(false);
});

test("none is not the same as not known", () => {
  const short = (tracks: object) => {
    const entry = unpackFile(packFile(file(tracks)));
    return [entry.audio, entry.subtitles];
  };
  expect(short({})).toEqual([null, null]);
  expect(short(describeTracks(null))).toEqual([null, null]);
  expect(short(describeTracks({ audio: [], subtitles: [] }))).toEqual([[], []]);
  const files = matchSubtitles(["a.mkv"], ["a.he.srt"]).get("a.mkv");
  expect(short(describeTracks(null, files))).toEqual([null, ["he+"]]);
});
