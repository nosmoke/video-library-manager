import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

const title = (kind: string, name: string, fields: object = {}) =>
  titleSchema.parse({ kind, name, source: "claude", createdAt: 1, updatedAt: 1, ...fields });
const titles = new Map([
  ["harbor", title("movie", "Harbor", { year: 1999 })],
  ["story", title("movie", "The Lanterns Story", { year: 2012 })],
  ["live", title("movie", "Live at the Pier", { year: 2003, isConcert: true, performer: "The Lanterns" })],
  ["reed", title("movie", "Ada Reed in the Park", { year: 2010 })],
  ["rain", title("music-video", "Glass Rain", { year: 1986, performer: "The Lanterns", song: { lookedAt: 1, album: { name: "Harbor Songs" } } })],
  ["snow", title("music-video", "Snow", { performer: "Ada Reed", song: { lookedAt: 1 } })],
]); // prettier-ignore
const files = new Map(
  [...titles].map(([id, { kind }]) => [
    `f-${id}`,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId: id, type: kind, size: 1, modifiedAt: 1, fingerprint: id,
      addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 5400,
    }),
  ]),
); // prettier-ignore

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});
const cards = (page: Page) => page.locator("main .card-name");
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`,
    });
};

test("concerts are in Music videos and on the page of their performer, not in Movies", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/movies?show=wall");
  await expect(cards(page)).toHaveText(["Ada Reed in the Park", "Harbor", "The Lanterns Story"]);
  await page.goto("/#/music?show=wall");
  await expect(page.getByText("2 performers, 3 videos")).toBeVisible();
  const view = page.getByRole("group", { name: "Show" });
  await view.getByRole("button", { name: "Albums" }).click();
  await expect(cards(page)).toHaveText(["Harbor Songs", "Snow"]);
  await view.getByRole("button", { name: "Concerts" }).click();
  await expect(cards(page)).toHaveText(["Live at the Pier"]);
  await expect(page.getByText("1 concert", { exact: true })).toBeVisible();
  await shot(page, "concerts", isMobile);
  await page.locator("main .card").click();
  await expect(page.locator(".facts").first()).toContainText("Concert");
  await page.getByRole("main").getByRole("link", { name: "The Lanterns", exact: true }).click();
  await expect(page.getByText("1 music video")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Concerts" })).toBeVisible();
  await expect(cards(page)).toHaveText(["Live at the Pier"]);
  await shot(page, "performer", isMobile);
});

test("a person moves a movie to the concerts and back", async ({ page }) => {
  await page.goto("/#/title/reed?edit=1");
  await page.getByRole("button", { name: "Move to Concerts" }).click();
  await expect(page.locator(".facts").first()).toContainText("Concert");
  await page.goto("/#/music?view=concerts");
  // By performer, and nobody said yet whose concert the second is.
  await expect(cards(page)).toHaveText(["Live at the Pier", "Ada Reed in the Park"]);
  const saved = (await list(`${library}/titles`)).find(({ name }) => name.endsWith("/reed"))!;
  expect(JSON.stringify(saved.fields.userFields)).toContain("isConcert");
  await page.goto("/#/title/reed?edit=1");
  await page.getByRole("button", { name: "Move to Movies" }).click();
  await expect(page.locator(".facts").first()).toContainText("Movie");
});

test("a person says whose concert it is", async ({ page }) => {
  await page.goto("/#/title/reed?edit=1");
  await page.getByRole("button", { name: "Change what this is…" }).click();
  const dialog = page.getByRole("dialog", { name: "What is this?" });
  await dialog.getByLabel("Kind").selectOption("Concert");
  await dialog.getByLabel("Artist").fill("Ada Reed");
  await dialog.getByRole("radio", { name: /as typed/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".facts").first()).toContainText("Concert");
  await page.getByRole("main").getByRole("link", { name: "Ada Reed", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Concerts" })).toBeVisible();
  await expect(page.getByText("1 music video")).toBeVisible();
});
