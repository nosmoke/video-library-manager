import { expect, test } from "vitest";
import {
  discKind,
  fileTitle,
  isDisc,
  isDiscFolder,
  groupItems,
  isInsideDvd,
  isPartOf,
  nameFromPath,
  namedPath,
  parseEpisode,
  partsOfDiscs,
  questionFor,
  type FileEntry,
} from "../src/index.ts";

test("a disc is known by its path and named after its folder", () => {
  const discs = {
    "Movies/Movie.2009/VIDEO_TS": "DVD",
    "Movies/Movie.2009/Video_ts.ifo": "DVD",
    "Movies/Movie.2009/BDMV": "Blu-ray",
  };
  for (const [path, kind] of Object.entries(discs)) {
    expect(discKind(path)).toBe(kind);
    expect(namedPath(path)).toBe("Movies/Movie.2009");
    expect(fileTitle(path)).toBe("Movie.2009");
    expect(nameFromPath(path)).toBe("Movie 2009");
  }
  for (const path of ["VIDEO_TS.mkv", "a/VIDEO_TS/VTS_01_1.VOB", "a/my BDMV", "a/VIDEO_TS.VOB"]) {
    expect(discKind(path)).toBeNull();
    expect(namedPath(path)).toBe(path);
  }
  expect(parseEpisode("Show/Season 1/Show S01E02/VIDEO_TS")).toMatchObject({
    season: 1,
    episode: 2,
  });
});

test("the image of a DVD has a name of its own", () => {
  const path = "Movies/Old/Movie.2009.ISO";
  expect(discKind(path)).toBe("DVD");
  expect([isDisc(path), isDiscFolder(path)]).toEqual([true, false]);
  expect(isDiscFolder("Movies/Movie/VIDEO_TS")).toBe(true);
  expect(namedPath(path)).toBe(path);
  expect(fileTitle(path)).toBe("Movie.2009");
  expect(nameFromPath(path)).toBe("Movie 2009");
  expect(parseEpisode("Show/Show S01E02-E04.iso")).toMatchObject({ episode: 2, episodeEnd: 4 });
  expect(isPartOf("Movies/Old/VTS_01_1.VOB", path)).toBe(false);
});

test("a disc directly in the library folder has only its own name", () => {
  expect(namedPath("VIDEO_TS")).toBe("");
  expect(fileTitle("VIDEO_TS")).toBe("VIDEO_TS");
  expect(nameFromPath("BDMV")).toBe("BDMV");
});

test("Claude is asked about the folder of a disc", () => {
  const files = ["Movie (2009)/VIDEO_TS", "VIDEO_TS"].map((path, index) => ({
    id: String(index),
    rootId: "r",
    rootName: "Films",
    path,
  }));
  const question = JSON.stringify(questionFor(groupItems(files)));
  expect(question).toContain("Films/Movie (2009)");
  expect(question).not.toMatch(/video_ts/i);
});

test("the files of a disc are told from other videos", () => {
  expect(isInsideDvd("a/Video_TS/VTS_01_1.vob")).toBe(true);
  expect(isInsideDvd("VIDEO_TS/movie.VOB")).toBe(true);
  expect(isInsideDvd("a/VTS_01_1.VOB")).toBe(false);
  expect(isPartOf("A/video_ts/VTS_01_1.VOB", "a/VIDEO_TS")).toBe(true);
  expect(isPartOf("A/VIDEO_TS/trailer.mkv", "A/VIDEO_TS")).toBe(false);
  expect(isPartOf("AB/VIDEO_TS/VTS_01_1.VOB", "A/VIDEO_TS")).toBe(false);
  expect(isPartOf("A/VTS_01_1.VOB", "A/VIDEO_TS.IFO")).toBe(true);
  expect(isPartOf("A/holiday.vob", "A/VIDEO_TS.IFO")).toBe(false);
  expect(isPartOf("A/BDMV/STREAM/00001.m2ts", "A/BDMV")).toBe(true);
  expect(isPartOf("A/00001.m2ts", "A/BDMV")).toBe(false);
});

test("known files that are a part of a listed disc are found", () => {
  const entry = (rootId: string, path: string) => ({ rootId, path }) as FileEntry;
  const known = new Map([
    ["part", entry("r", "Up/VIDEO_TS/VTS_01_1.VOB")],
    ["other root", entry("s", "Up/VIDEO_TS/VTS_01_1.VOB")],
    ["no disc", entry("r", "Old/VTS_01_1.VOB")],
    ["still listed", entry("r", "Loose/VTS_01_1.VOB")],
  ]);
  const files = ["Up/VIDEO_TS", "Loose/VIDEO_TS.IFO", "Loose/VTS_01_1.VOB"].map((path) => ({
    path,
    size: 1,
    modifiedAt: 1,
  }));
  expect(partsOfDiscs([{ rootId: "r", files }], known)).toEqual(["part"]);
});
