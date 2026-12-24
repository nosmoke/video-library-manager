import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** Movies of one film series are one poster, which opens a page with each of them. */
const movie = (name: string, year: number, filmSeries: string | null) =>
  titleSchema.parse({
    kind: "movie",
    name,
    year,
    filmSeries: { name: filmSeries, tmdbId: filmSeries ? 7 : null },
    source: "tmdb",
    createdAt: 1,
    updatedAt: 1,
  });
const titles = new Map([
  ["l1", movie("Lantern", 1976, "Lantern")],
  ["l2", movie("Lantern II", 1979, "Lantern")],
  ["l3", movie("Return of the Lantern", 1990, null)],
  ["meadow", movie("Meadow", 1980, "Meadow")],
]);
const files = new Map(
  [...titles.keys()].map((id) => [
    id,
    fileSchema.parse({
      rootId: "root",
      path: `Movies/${id}.mkv`,
      titleId: id,
      type: "movie",
      size: 1,
      modifiedAt: 1,
      fingerprint: id,
      addedAt: 1,
      updatedAt: 1,
    }),
  ]),
);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});
const cards = (page: Page) => page.locator("main .card-name");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("one poster opens the film series, and each movie has its page", async ({ page }) => {
  await page.goto("/#/movies?show=wall");
  await expect(cards(page)).toHaveText(["Lantern", "Meadow", "Return of the Lantern"]);
  await expect(page.getByRole("status").filter({ hasText: "4 movies" })).toBeVisible();
  await page.getByRole("link", { name: "Lantern 1976 to 1979" }).click();
  await expect(heading(page, "Lantern")).toBeVisible();
  await expect(cards(page)).toHaveText(["Lantern", "Lantern II"]);
  await page.getByRole("link", { name: "Lantern II" }).click();
  await expect(heading(page, "Lantern II")).toBeVisible();
  await expect(page.getByText("Movie 2 of 2 in Lantern")).toBeVisible();
  await page.goto("/#/search?q=lantern");
  await expect(cards(page)).toHaveCount(3);
});

test("a person adds a movie to a film series, and takes one out", async ({ page }) => {
  await page.goto("/#/title/l3?edit=1");
  await page.getByRole("button", { name: "Film series…" }).click();
  await page.getByLabel("Name").fill("the lantern");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Movie 3 of 3 in Lantern")).toBeVisible();
  const saved = (await list(`${library}/titles`)).find(({ name }) => name.endsWith("/l3"))!;
  expect(JSON.stringify(saved.fields.userFields)).toContain("filmSeries");
  expect(JSON.stringify(saved.fields.filmSeries)).toContain('"Lantern"');

  await page.goto("/#/title/l1?edit=1");
  await page.getByRole("button", { name: "Film series…" }).click();
  await page.getByRole("button", { name: "Not in a film series" }).click();
  await expect(page.getByText(/^Movie \d of/)).toBeHidden();
  await page.goto("/#/films/lantern");
  await expect(cards(page)).toHaveText(["Lantern II", "Return of the Lantern"]);
});

test("the poster is opened by keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await page.goto("/#/movies?show=wall");
  await expect(cards(page)).toHaveCount(3);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/films\/lantern$/);
});
