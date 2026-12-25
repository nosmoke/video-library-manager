import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** Compares the copies of videos on the review page of the website. */
const GB = 1024 ** 3;
const title = (kind: string, name: string, year: number) =>
  titleSchema.parse({ kind, name, year, source: "claude", createdAt: 1, updatedAt: 1 });
const file = (path: string, titleId: string, size: number, height: number, more: object = {}) =>
  fileSchema.parse({
    rootId: "r", path, titleId, size: size * GB, height, modifiedAt: 1, fingerprint: path, addedAt: 1,
    updatedAt: 1, type: "movie", durationSeconds: 6000, ...more,
  }); // prettier-ignore
const episode = (path: string, number: number, size: number, height: number) =>
  file(path, "mills", size, height, { type: "episode", season: 1, episode: number });

async function openDuplicates(page: Page) {
  await clearDatabase();
  await page.route("https://api.themoviedb.org/**", (route) => route.abort());
  await page.route("https://api.tvmaze.com/**", (route) => route.abort());
  const library = await openLibrary(page);
  const audio = [{ language: "en", channels: 6 }];
  const sample = {
    titles: new Map([
      ["harbor", title("movie", "Silent Harbor", 2007)],
      ["bridge", title("movie", "Velvet Bridge", 2011)],
      ["mills", title("series", "Mills", 2001)],
      ["single", title("movie", "The Paper Lantern", 2015)],
    ]),
    files: new Map([
      ["h1", file("Movies/Silent Harbor (2007).mkv", "harbor", 8, 1080, { audio })],
      ["h2", file("Movies/Silent Harbor 4K.mkv", "harbor", 22.5, 2160, { audio })],
      ["b1", file("Movies/Velvet Bridge.mkv", "bridge", 4, 1080)],
      ["b2", file("Old/Velvet Bridge long.avi", "bridge", 1.5, 480, { durationSeconds: 6900 })],
      ["m1", episode("TV/Mills/Mills S01E01.mkv", 1, 1, 1080)],
      ["m1b", episode("Old/Mills/Mills 1x01.avi", 1, 0.5, 480)],
      ["m2", episode("TV/Mills/Mills S01E02.mkv", 2, 1, 1080)],
      ["m2b", episode("Old/Mills/Mills 1x02.avi", 2, 0.5, 480)],
      ["s1", file("Movies/The Paper Lantern.mkv", "single", 4, 1080)],
    ]),
    episodes: new Map(),
  };
  await fill(library, sample, sample.titles.keys());
  await write(
    Object.fromEntries([...sample.files].map(([id, one]) => [`${library}/files/${id}`, one])),
  );
  await page.goto("/#/review");
  await page.getByRole("link", { name: "Duplicates 3" }).click();
  return library;
}

const itemOf = (page: Page, name: string) =>
  page.locator(".duplicates > li").filter({ has: page.getByRole("heading", { name }) });

test("copies are compared, those with the most to spare first", async ({ page }) => {
  await openDuplicates(page);
  const main = page.getByRole("main");
  await expect(main.getByText("with 4 spare copies that take up 10.5 GB")).toBeVisible();
  await expect(main.getByRole("heading", { level: 2 })).toHaveText([
    "Silent Harbor",
    "Velvet Bridge",
    "Mills",
  ]);
  const harbor = itemOf(page, "Silent Harbor");
  await expect(harbor.getByText("Movie · 2007 · 8 GB could be freed")).toBeVisible();
  await expect(harbor.locator(".copies > li")).toHaveText([/4K22\.5 GB.*4K\.mkv/, /1080p8 GB/]);
  await expect(harbor.getByText("The lengths differ")).toHaveCount(0);

  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/duplicates-${page.viewportSize()!.width}.png`,
    });

  const mills = itemOf(page, "Mills");
  await mills.getByText("Show the 2 episodes").click();
  await expect(mills.getByRole("heading", { level: 3 })).toHaveText([
    "Season 1, episode 1",
    "Season 1, episode 2",
  ]);
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  // The website cannot play, and does not reach the folders.
  await expect(main.getByRole("button", { name: /^(Play|Show .* in its folder)/ })).toHaveCount(0);
});

test("copies that are kept leave the list, and can be brought back", async ({ page }) => {
  const library = await openDuplicates(page);
  await page.getByRole("button", { name: "Keep all copies of Silent Harbor" }).click();
  await expect(page.getByRole("link", { name: "Duplicates 2" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("link", { name: "Duplicates 3" })).toBeVisible();
  await page.getByRole("button", { name: "Keep all copies of Silent Harbor" }).click();
  await expect(page.getByRole("link", { name: "Duplicates 2" })).toBeVisible();
  await expect
    .poll(async () => JSON.stringify(await list(`${library}/settings`)))
    .toContain('"h2":{"stringValue":"harbor"}');
  // Nothing is ignored by that.
  await page.goto("/#/title/harbor");
  await expect(page.getByRole("heading", { name: "2 copies" })).toBeVisible();
});

test("a copy with the name of its edition is no duplicate", async ({ page }) => {
  await openDuplicates(page);
  const bridge = itemOf(page, "Velvet Bridge");
  await expect(bridge.getByText("The lengths differ")).toBeVisible();
  await bridge.getByRole("button", { name: "Change Velvet Bridge long.avi" }).click();
  const dialog = page.getByRole("dialog", { name: "What is this?" });
  await dialog.getByLabel("Edition").fill("Extended");
  await dialog.getByRole("radio", { name: "Velvet Bridge (2011)" }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("link", { name: "Duplicates 2" })).toBeVisible();
  await expect(bridge).toHaveCount(0);
});

test("the tabs fit a small phone, also in a wide font", async ({ page }) => {
  await openDuplicates(page);
  await page.setViewportSize({ width: 360, height: 740 });
  // A phone shows a font of its own until that of the app is there, or with larger letters.
  await page.addStyleTag({ content: ".review-tabs { font-size: 1.25rem; }" });
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Duplicates 3" })).toBeVisible();
  expect(await main.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(360);
});
