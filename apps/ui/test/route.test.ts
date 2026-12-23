import { expect, test } from "vitest";
import { href, parseRoute } from "../src/route.ts";

test("an address survives being written and read", () => {
  const address = href("title", "a/b ש", new URLSearchParams([["genre", "Sci-Fi & Fantasy"]]));
  const route = parseRoute(address);
  expect(route).toMatchObject({ page: "title", id: "a/b ש" });
  expect(route.query.getAll("genre")).toEqual(["Sci-Fi & Fantasy"]);
});

test("empty and damaged addresses do not fail", () => {
  expect(parseRoute("")).toMatchObject({ page: "", id: null });
  expect(parseRoute("#/title/%")).toMatchObject({ page: "title", id: "%" });
});
