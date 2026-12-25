import { expect, test } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, openPage, write } from "./library.ts";

/** Adds up a made-up history on the website. */
const title = (kind: string, name: string, genres: string[], actors: string[], more = {}) =>
  titleSchema.parse({
    kind, name, genres, source: "claude", createdAt: 1, updatedAt: 1,
    people: { directors: ["Dana Example"], writers: [], actors }, ...more,
  }); // prettier-ignore
const file = (titleId: string, more: object = {}) =>
  fileSchema.parse({
    rootId: "r", path: `${titleId}.mkv`, titleId, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1,
    updatedAt: 1, type: "movie", durationSeconds: 7200, ...more,
  }); // prettier-ignore

test("the history is added up by year", async ({ page }) => {
  await clearDatabase();
  const library = await openLibrary(page);
  const year = new Date().getFullYear();
  await fill(library, {
    titles: new Map([
      ["harbor", title("movie", "Silent Harbor", ["Drama", "Crime"], ["Ann Example", "Ben Sample"])],
      ["bridge", title("movie", "Velvet Bridge", ["Drama"], ["Ann Example"])],
      ["mills", title("series", "Mills", ["Comedy"], ["Cleo Sample"])],
    ]),
    files: new Map([
      ["harbor", file("harbor")],
      ["bridge", file("bridge")],
      ["m1", file("mills", { type: "episode", season: 1, episode: 1, durationSeconds: 1800 })],
    ]),
    episodes: new Map(),
  }); // prettier-ignore
  const viewings: [string, string, number, number | null, boolean][] = [
    ["harbor", "main", new Date(year, 0, 1, 1).getTime(), 7200, true],
    // The person jumped to the end of this one.
    ["bridge", "main", new Date(year, 0, 1, 0).getTime(), 120, true],
    ["m1", "s1e1", new Date(year - 1, 5, 2, 20).getTime(), 1800, true],
    ["bridge", "main", new Date(year - 1, 5, 3, 20).getTime(), null, true],
  ];
  await write(
    Object.fromEntries(
      viewings.map(([id, watchKey, startedAt, watchedSeconds, completed], index) => [
        `${library}/profiles/first/history/h${index}`,
        { fileId: id, titleId: id === "m1" ? "mills" : id, watchKey, startedAt, watchedSeconds, completed },
      ]),
    ),
  ); // prettier-ignore

  await openPage(page, "History");
  await page.getByRole("link", { name: "Statistics" }).click();
  const main = page.getByRole("main");
  const figure = (name: string) => main.locator(".figures > div", { hasText: name }).locator("dd");
  await expect(figure("Time watched")).toHaveText("2 h 2 min");
  await expect(figure("Movies finished")).toHaveText("1");
  await expect(figure("Episodes finished")).toHaveText("0");
  await expect(main.getByText("January: 2 h 2 min")).toBeAttached();
  // Two minutes of a movie do not make it one of the favorites.
  await expect(main.locator(".card-name")).toHaveText(["Silent Harbor"]);
  await expect(main.getByRole("link", { name: "Ann Example" })).toBeVisible();

  await main.getByRole("link", { name: String(year - 1) }).click();
  await expect(figure("Time watched")).toHaveText("30 min");
  await expect(figure("Episodes finished")).toHaveText("1");
  await expect(main.getByText("1 more video was marked as watched by hand")).toBeVisible();

  await main.getByRole("link", { name: "All years" }).click();
  await expect(figure("Time watched")).toHaveText("2 h 32 min");
  await expect(main.locator(".columns li")).toHaveCount(2);
  expect(await main.evaluate((it) => it.scrollWidth <= it.clientWidth)).toBe(true);

  await main.getByRole("link", { name: "Viewings" }).click();
  await expect(main.locator(".rows li")).toHaveCount(4);
});
