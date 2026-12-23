import { expect, test } from "vitest";
import {
  readPicks,
  trialFiles,
  trialQuestions,
  type QuestionItem,
  type TrialKind,
  type TrialPick,
  type UnidentifiedFile,
} from "../../src/index.ts";

const file = (path: string, durationSeconds: number | null = null): UnidentifiedFile => ({
  id: path,
  rootId: "r",
  rootName: "Library",
  path,
  durationSeconds,
});
const pick = (kind: TrialKind, name: string, files = 1): TrialPick => ({
  kind,
  item: {
    isSeries: files > 1,
    files: Array.from({ length: files }, (_, n) => file(`${kind}/${name}/${n}`)),
  },
});
const many = (kind: TrialKind, count: number, files = 1) =>
  Array.from({ length: count }, (_, n) => pick(kind, String(n), files));
const count = (ids: string[]) => {
  const counts: Record<string, number> = {};
  for (const id of ids) counts[id.split("/")[0]!] = (counts[id.split("/")[0]!] ?? 0) + 1;
  return counts;
};

test("each question has names of one kind, and small folders are not lost in a large library", () => {
  const files = [
    ...Array.from({ length: 3000 }, (_, n) => file(`Films/Film ${n}.mkv`, 6000)),
    file("Rare/One.mkv", 6000),
    file("Clips/Song.mp4", 200),
    ...Array.from({ length: 30 }, (_, n) => file(`TV/Lost/Lost.S01E${n + 10}.mkv`, 2500)),
  ];
  const questions = trialQuestions(files);
  expect(questions.map((items) => items.length)).toEqual([1, 400, 400, 1]);
  expect(questions[0]![0]!.files).toHaveLength(30);
  expect(questions.flat().some((item) => item.files[0]!.path === "Rare/One.mkv")).toBe(true);
  expect(trialQuestions([])).toEqual([]);
});

test("picks that are malformed, unknown or repeated are left out", () => {
  const items: QuestionItem[] = [file("a"), file("b")].map((one) => ({
    files: [one],
    isSeries: false,
  }));
  const picks = [
    { n: 1, kind: "movie" },
    { n: 1, kind: "short" },
    { n: 2, kind: "movie" },
    { n: -1, kind: "movie" },
    { n: 0, kind: "home-video" },
    "a",
  ];
  expect(readPicks({ picks }, items)).toEqual([{ item: items[1], kind: "movie" }]);
  expect(readPicks(null, items)).toEqual([]);
});

test("250 files are chosen, some of each kind, and several series", () => {
  const chosen = trialFiles([
    many("series", 40, 20),
    many("movie", 100),
    [...many("music-video", 60), ...many("short", 60)],
  ]);
  expect(count(chosen)).toEqual({ series: 80, movie: 80, "music-video": 45, short: 45 });
  expect(new Set(chosen).size).toBe(250);
  expect(new Set(chosen.map((id) => id.split("/").slice(0, 2).join("/"))).size).toBe(10 + 170);
});

test("what one kind lacks is filled up from the others", () => {
  const chosen = trialFiles([many("series", 40, 20), many("movie", 200), many("short", 3)]);
  expect(chosen).toHaveLength(250);
  expect(count(chosen)).toMatchObject({ short: 3 });
  expect(count(chosen)["movie"]).toBeGreaterThan(100);
  expect(trialFiles([many("movie", 5)])).toHaveLength(5);
  expect(trialFiles([])).toEqual([]);
});
