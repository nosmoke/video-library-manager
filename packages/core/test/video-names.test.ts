import { expect, test } from "vitest";
import { dateInName, inListOrder, videoName } from "../src/index.ts";

const NAMES = ["Lantern Reviews", "Told by Otters"];

test.each([
  ["Clips/Lantern Reviews - The Harbor.mp4", "The Harbor"],
  ["Clips/lantern.reviews.the.harbor.mp4", "the harbor"],
  ["Clips/The Harbor (Told by Otters).mp4", "The Harbor"],
  ["Clips/The Harbor, Told by Otters.mp4", "The Harbor"],
  ["Clips/2015-03-24 Lantern Reviews - The Harbor.mp4", "The Harbor"],
  ["Clips/The Harbor (1997).mp4", "The Harbor (1997)"],
  ["Clips/The Harbor [dQw4w9WgXcQ].mp4", "The Harbor"],
  ["Clips/Lantern Reviews.mp4", "Lantern Reviews"],
  ["Clips/Lantern Reviewsmith.mp4", "Lantern Reviewsmith"],
  ["Clips/20150324.mp4", "20150324"],
  ["Clips/הנמל - Told by Otters.mp4", "הנמל"],
])("%s is called %s", (path, name) => expect(videoName(path, NAMES)).toBe(name));

test.each([
  ["a/Show 2015-03-24.mp4", "2015-03-24"],
  ["a/Show.2015.03.24.mp4", "2015-03-24"],
  ["a/20150324 Show.mp4", "2015-03-24"],
  ["a/Show 2015-13-24.mp4", null],
  ["2015-03-24/Show.mp4", null],
  ["a/Show 1201503241.mp4", null],
])("the date in %s is %s", (path, date) => expect(dateInName(path)).toBe(date));

test("videos are in order of date, and then of name", () => {
  const paths = [
    "Z.mp4",
    "Lantern Reviews 10.mp4",
    "2016-01-01 A.mp4",
    "2.mp4",
    "2015-01-01 B.mp4",
  ];
  expect(inListOrder(paths.map((path) => ({ path })), NAMES).map(({ path }) => path)).toEqual(
    ["2015-01-01 B.mp4", "2016-01-01 A.mp4", "2.mp4", "Lantern Reviews 10.mp4", "Z.mp4"],
  ); // prettier-ignore
});
