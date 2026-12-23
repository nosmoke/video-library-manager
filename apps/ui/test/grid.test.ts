import type { Shown } from "@vlm/core";
import { expect, test } from "vitest";
import { layOut } from "../src/grid-layout.ts";

const items = (...names: string[]) => names.map((name) => ({ key: name }) as Shown);
const group = (item: Shown) => item.key[0]!;
const places = (names: string[], columns: number) =>
  layOut(items(...names), columns, 100, group).map(({ heading, top, column, from, to }) =>
    heading === null ? `${from}-${to} at ${column},${top}` : `${heading} at ${column},${top}`,
  );

test("short groups share a line while there is room", () => {
  expect(places(["a1", "a2", "b1", "c1", "c2"], 4)).toEqual([
    "a at 0,0",
    "0-2 at 0,56",
    "b at 2,0",
    "2-3 at 2,56",
    "c at 0,156",
    "3-5 at 0,212",
  ]);
});

test("a group longer than a line has its lines to itself", () => {
  expect(places(["a1", "b1", "b2", "b3", "c1"], 2)).toEqual([
    "a at 0,0",
    "0-1 at 0,56",
    "b at 0,156",
    "1-3 at 0,212",
    "3-4 at 0,312",
    "c at 0,412",
    "4-5 at 0,468",
  ]);
});

test("without groups, the lines are full", () => {
  const rows = layOut(items("a", "b", "c"), 2, 100, null);
  expect(rows.map(({ top, from, to }) => [top, from, to])).toEqual([
    [0, 0, 2],
    [100, 2, 3],
  ]);
});
