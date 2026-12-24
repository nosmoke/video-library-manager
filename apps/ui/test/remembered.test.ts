import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { recall, remember } from "../src/remembered.ts";
import { parseRoute } from "../src/route.ts";

const saved = new Map<string, string>();
beforeEach(() =>
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  }),
);
afterEach(() => {
  saved.clear();
  vi.unstubAllGlobals();
});

const recalled = (address: string) => recall(parseRoute(address)).query.toString();

test("each page has its own last sort, without its filters", () => {
  remember("movies", new URLSearchParams("genre=Drama&sort=year&reverse=1"), "sort");
  remember("series", new URLSearchParams("sort=added"), "sort");
  expect(recalled("#/movies")).toBe("sort=year&reverse=1");
  expect(recalled("#/movies?genre=Comedy")).toBe("genre=Comedy&sort=year&reverse=1");
  expect(recalled("#/series")).toBe("sort=added");
  expect(recalled("#/shorts")).toBe("");

  remember("movies", new URLSearchParams("sort=name"), "sort");
  expect(recalled("#/movies")).toBe("sort=name");
});

test("a sort in the address is kept as it is", () => {
  remember("movies", new URLSearchParams("sort=year&reverse=1"), "sort");
  expect(recalled("#/movies?sort=added")).toBe("sort=added");
});

test("damaged choices are ignored", () => {
  for (const damaged of ["{", "null", '"text"', '{"movies":null}', '{"movies":{"sort":5}}']) {
    saved.set("vlm.pageChoices", damaged);
    expect(() => recalled("#/movies")).not.toThrow();
  }
});
