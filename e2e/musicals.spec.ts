import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

const title = (name: string, fields: object = {}) =>
  titleSchema.parse({
    kind: "movie",
    name,
    source: "claude",
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  });
const titles = new Map([
  ["harbor", title("Harbor", { year: 1999 })],
  ["stage", title("Harbor the Musical", { year: 2008, isMusical: true })],
  ["lamp", title("The Lamplighters", { year: 2016, isConcert: true, performer: "Ada Reed" })],
]); // prettier-ignore
const files = new Map(
  [...titles.keys()].map((id) => [
    `f-${id}`,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId: id, type: "movie", size: 1, modifiedAt: 1, fingerprint: id,
      addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 7200,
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
const kind = (page: Page) => page.locator(".facts").first();
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`,
    });
};

test("staged musicals have a section of their own", async ({ page, isMobile }) => {
  await page.goto("/#/movies?show=wall");
  await expect(cards(page)).toHaveText(["Harbor"]);
  await page.goto("/#/musicals?show=wall");
  await expect(cards(page)).toHaveText(["Harbor the Musical"]);
  await expect(page.getByText("1 musical", { exact: true })).toBeVisible();
  await shot(page, "musicals", isMobile);
  await page.locator("main .card").click();
  await expect(kind(page)).toContainText("Staged musical");
});

test("a person moves a concert to the staged musicals, and undoes it", async ({ page }) => {
  await page.goto("/#/title/lamp?edit=1");
  await expect(page.getByRole("button", { name: "Move to Concerts" })).toBeHidden();
  await page.getByRole("button", { name: "Move to Staged musicals" }).click();
  await expect(kind(page)).toContainText("Staged musical");
  const saved = (await list(`${library}/titles`)).find(({ name }) => name.endsWith("/lamp"))!;
  expect(JSON.stringify(saved.fields.userFields)).toContain("isMusical");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(kind(page)).toContainText("Concert");
  await expect(page.getByRole("main").getByRole("link", { name: "Ada Reed" })).toBeVisible();
});

test("a person says that a movie is a staged musical", async ({ page }) => {
  await page.goto("/#/title/harbor?edit=1");
  await page.getByRole("button", { name: "Change what this is…" }).click();
  const dialog = page.getByRole("dialog", { name: "What is this?" });
  await dialog.getByLabel("Kind").selectOption("Staged musical");
  await expect(dialog.getByLabel("Artist")).toBeHidden();
  await dialog.getByRole("radio", { name: /as typed/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(kind(page)).toContainText("Staged musical");
  await page.goto("/#/musicals?show=wall");
  await expect(cards(page)).toHaveText(["Harbor", "Harbor the Musical"]);
});
