import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema, type VideoFile } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, openPage, write } from "./library.ts";

/** Corrects titles that were identified wrongly but for certain, from their own pages. */
const file = (path: string, titleId: string, fields: Partial<VideoFile> = {}) =>
  fileSchema.parse({
    rootId: "root",
    path,
    titleId,
    size: 1,
    modifiedAt: 1,
    fingerprint: path,
    addedAt: 1,
    updatedAt: 1,
    type: "episode",
    identifiedBy: "claude",
    confidence: 1,
    ...fields,
  });
const title = (kind: string, name: string, year: number) =>
  titleSchema.parse({ kind, name, year, source: "claude", createdAt: 1, updatedAt: 1 });

const files = new Map([
  ["e1", file("TV/Harbor/S01E01.mkv", "wrong", { season: 1, episode: 1 })],
  ["e2", file("TV/Harbor/S01E02.mkv", "wrong", { season: 1, episode: 2 })],
  ["e3", file("TV/Harbor/S02E01.mkv", "wrong", { season: 2, episode: 1 })],
  ["trailer", file("TV/Harbor/trailer.mkv", "wrong", { type: "trailer", role: "trailer" })],
  ["gone", file("TV/Harbor/S02E02.mkv", "wrong", { season: 2, episode: 2, status: "missing" })],
  ["movie", file("Movies/Lantern.mkv", "lantern", { type: "movie" })],
]);
const titles = new Map([
  ["wrong", title("series", "Harbor", 1980)],
  ["right", title("series", "Harbor", 2015)],
  ["lantern", title("movie", "Lantern", 1970)],
]);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await write(Object.fromEntries([...files].map(([id, f]) => [`${library}/files/${id}`, f])));
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

const saved = async () =>
  new Map((await list(`${library}/files`)).map((f) => [f.name.split("/").at(-1)!, f.fields]));
const dialog = (page: Page) => page.getByRole("dialog", { name: "What is this?" });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("a whole series moves to the right title, with its trailer", async ({ page }) => {
  await page.goto("/#/title/wrong");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Change what this is…" }).click();
  await expect(page.getByText("5 of 5 videos chosen")).toBeVisible();
  await page.getByRole("button", { name: "Change…", exact: true }).click();
  await expect(dialog(page).getByLabel("This file is")).toHaveValue("");
  await dialog(page).getByRole("radio", { name: "Harbor (2015)" }).check();
  await dialog(page).getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/#\/title\/right$/);
  await expect(heading(page, "Harbor")).toBeVisible();
  await expect(page.getByText("2 seasons, 3 episodes")).toBeVisible();
  await expect(page.getByRole("heading", { name: /trailers/i })).toBeVisible();
  const after = await saved();
  for (const [id, before] of files) {
    if (id === "movie") continue;
    expect(after.get(id), id).toMatchObject({
      titleId: { stringValue: "right" },
      role: { stringValue: before.role },
      type: { stringValue: before.type },
      identifiedBy: { stringValue: "user" },
    });
  }
  expect(after.get("e3")).toMatchObject({ season: { integerValue: "2" } });
  await expect.poll(async () => (await list(`${library}/titles`)).length).toBe(2);
});

test("some videos of a title are changed, and the others stay", async ({ page }) => {
  await page.goto("/#/title/wrong");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Change what this is…" }).click();
  await page.getByRole("button", { name: "Choose none" }).click();
  await page.getByRole("checkbox", { name: "Choose all of Season 1" }).check();
  await page.getByRole("button", { name: "Season 2" }).click();
  await page.getByRole("checkbox", { name: "Choose episode 1" }).check();
  await expect(page.getByText("3 of 5 videos chosen")).toBeVisible();
  await page.getByRole("checkbox", { name: "Choose episode 1" }).uncheck();
  await page.getByRole("button", { name: "Change…", exact: true }).click();
  await dialog(page).getByRole("radio", { name: "Harbor (2015)" }).check();
  await dialog(page).getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/#\/title\/wrong\?edit=1$/);
  await expect(page.getByText("1 season, 1 episode", { exact: false })).toBeVisible();
  const after = await saved();
  const titleOf = (id: string) => (after.get(id)!.titleId as { stringValue: string }).stringValue;
  expect(["e1", "e2"].map(titleOf)).toEqual(["right", "right"]);
  expect(["e3", "trailer", "gone"].map(titleOf)).toEqual(["wrong", "wrong", "wrong"]);
});

test("a single video is changed from its poster, by keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await page.goto("/#/movies?show=wall");
  await page.locator("[data-target='title_lantern']").focus();
  await page.keyboard.press("c");
  await dialog(page).getByLabel("Title").fill("The Lantern");
  await dialog(page).getByLabel("Year").fill("1971");
  await dialog(page).getByRole("radio", { name: "Use “The Lantern” as typed" }).check();
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("main .card")).toContainText("The Lantern");
});

test("the English name is the heading, and the others are below it", async ({ page }) => {
  const ronja = {
    ...title("series", "Ronja the Robber's Daughter", 2014),
    originalName: "山賊の娘ローニャ",
    englishName: "Ronja the Robber's Daughter",
    listedName: "Sanzoku no Musume Ronja",
  };
  await fill(
    library,
    { titles: new Map([["ronja", ronja]]), files: new Map(), episodes: new Map() },
    ["ronja"],
  );
  await page.goto("/#/title/ronja");
  await expect(heading(page, ronja.name)).toBeVisible();
  await expect(page.locator(".other-name")).toHaveText([ronja.originalName, ronja.listedName]);
});

test("a title in a language on the list in Settings shows its original name first", async ({
  page,
}) => {
  const harbor = {
    ...title("series", "Quiet Harbor", 2020),
    originalName: "הנמל השקט",
    language: "he",
  };
  const queen = {
    ...title("movie", "Red Queen", 2021),
    originalName: "Reina Roja",
    language: "es",
  };
  const both = new Map([
    ["harbor", harbor],
    ["queen", queen],
  ]);
  await fill(library, { titles: both, files: new Map(), episodes: new Map() }, ["harbor", "queen"]);
  await page.goto("/#/title/harbor");
  await expect(heading(page, harbor.originalName)).toBeVisible();
  await expect(page.locator(".other-name")).toHaveText([harbor.name]);
  await page.goto("/#/title/queen");
  await expect(heading(page, queen.name)).toBeVisible();

  await openPage(page, "Settings");
  await page.getByLabel("Add a language").selectOption("Spanish");
  await page.getByRole("button", { name: "Remove Hebrew" }).click();
  await expect(page.getByRole("button", { name: "Remove Spanish" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Hebrew" })).toBeHidden();
  await page.goto("/#/title/queen");
  await expect(heading(page, queen.originalName)).toBeVisible();
  await expect(page.locator(".other-name")).toHaveText([queen.name]);
  await page.goto("/#/title/harbor");
  await expect(heading(page, harbor.name)).toBeVisible();
});
