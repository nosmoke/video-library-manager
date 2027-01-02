import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { readFileSync } from "node:fs";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** The picture of a title's page over the whole window. */
const movie = (name: string, id: number, more: object = {}, tmdb: object = {}) =>
  titleSchema.parse({
    kind: "movie", name, year: 2001, source: "tmdb", createdAt: 1, updatedAt: 1, genres: ["Drama"],
    overview: "A made-up story.", tmdb: { type: "movie", id, fetchedAt: 1, ...tmdb }, ...more,
  }); // prettier-ignore
const filmSeries = { name: "The Trees", tmdbId: 7 };
const titles = new Map([
  ["alder", movie("Alder", 1, { filmSeries }, { posterPath: "/poster1.jpg" })],
  ["birch", movie("Birch", 2, { filmSeries, art: { path: "/art2.jpg" } }, { posterPath: "/poster2.jpg" })],
  ["cedar", movie("Cedar", 3)],
]); // prettier-ignore
const files = new Map(
  [...titles.keys()].map((id) => [
    id,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId: id, type: "movie", size: 1, modifiedAt: 1,
      fingerprint: id, addedAt: 1, updatedAt: 1, durationSeconds: 5400,
    }),
  ]),
); // prettier-ignore

/** Real pictures for screenshots, as "poster.jpg" and "art.jpg" in this folder. */
const PICTURES = process.env.VLM_PICTURES;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  await page.route("https://image.tmdb.org/**", (route) => {
    const isWide = route.request().url().includes("/art");
    const headers = { "access-control-allow-origin": "*" };
    if (PICTURES)
      return route.fulfill({
        headers,
        contentType: "image/jpeg",
        body: readFileSync(`${PICTURES}/${isWide ? "art" : "poster"}.jpg`),
      });
    const [width, height] = isWide ? [160, 90] : [40, 60];
    return route.fulfill({
      headers,
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#205a9a"/></svg>`,
    });
  });
  const library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

const opener = (page: Page) => page.getByRole("button", { name: /^Show the picture of/ });
const view = (page: Page) => page.getByRole("dialog", { name: /^Picture of/ });
const shot = async (page: Page, name: string) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${name}-${page.viewportSize()!.width}.png`,
    });
};

test("pressing the poster fills the window with it, and pressing again closes it", async ({
  page,
}) => {
  await page.goto("/#/movies?show=wall");
  await page.goto("/#/title/alder");
  await shot(page, "page");
  await opener(page).click();
  await expect(view(page)).toBeVisible();
  const { width, height } = page.viewportSize()!;
  expect(await view(page).boundingBox()).toEqual({ x: 0, y: 0, width, height });
  const full = view(page).locator("img").last();
  await expect(full).toHaveAttribute("src", "https://image.tmdb.org/t/p/original/poster1.jpg");
  expect(await full.boundingBox()).toEqual({ x: 0, y: 0, width, height });
  await expect(full).toHaveCSS("object-fit", "contain");
  await shot(page, "poster");
  // Anywhere, also beside the picture.
  await page.mouse.click(5, height - 5);
  await expect(view(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/title\/alder$/);
  await expect(page.getByRole("heading", { name: "Alder", level: 1 })).toBeVisible();

  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "page-dark");
  // Esc and Back close it too, and none of this added steps to go back through.
  await opener(page).click();
  await page.keyboard.press("Escape");
  await expect(view(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(view(page)).toBeVisible();
  await page.goBack();
  await expect(view(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/title\/alder$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/movies\?show=wall$/);
});

test("a page with a wide picture opens that one, and a phone its poster", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/title/birch");
  await expect(page.getByRole("heading", { name: "Birch", level: 1 })).toBeVisible();
  await expect(opener(page)).toBeVisible();
  await shot(page, "wide-page");
  // The middle of the upper part of the window, where nothing else can be pressed.
  const { width, height } = page.viewportSize()!;
  if (isMobile) await opener(page).tap();
  else await page.mouse.click(width / 2, height * 0.25);
  await expect(view(page).locator("img").last()).toHaveAttribute(
    "src",
    `https://image.tmdb.org/t/p/original/${isMobile ? "poster2" : "art2"}.jpg`,
  );
  await shot(page, "wide");
  await page.mouse.click(width / 2, height / 2);
  await expect(view(page)).toBeHidden();
  // What lies over the picture still works, and the arrow keys do not stop at the picture.
  await page.keyboard.press("ArrowDown");
  await expect(opener(page)).not.toBeFocused();
  await page.getByRole("link", { name: "Drama" }).click();
  await expect(page).toHaveURL(/genre=Drama/);
});

test("a film series has it too, and a title without a picture has nothing to open", async ({
  page,
}) => {
  await page.goto("/#/title/alder");
  await page.getByRole("link", { name: "The Trees" }).click();
  await expect(page.getByRole("heading", { name: "The Trees", level: 1 })).toBeVisible();
  await opener(page).click();
  await expect(view(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(view(page)).toBeHidden();
  await page.goto("/#/title/cedar");
  await expect(page.getByRole("heading", { name: "Cedar", level: 1 })).toBeVisible();
  await expect(opener(page)).toHaveCount(0);
});

test("a picture that cannot be loaded in full stays as it was", async ({ page }) => {
  await page.route("https://image.tmdb.org/t/p/original/**", (route) => route.abort());
  await page.goto("/#/title/alder");
  await opener(page).click();
  await expect(view(page).locator("img")).toHaveCount(1);
  await expect(view(page).locator("img")).toHaveAttribute("src", /w500\/poster1\.jpg$/);
});
