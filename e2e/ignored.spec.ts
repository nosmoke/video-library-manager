import { expect, test, type Page } from "@playwright/test";
import { episodeListSchema, fileSchema, titleSchema, type VideoFile } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** Ignores videos from every place that offers it, and brings them back. */
const file = (path: string, titleId: string | null, fields: Partial<VideoFile> = {}) =>
  fileSchema.parse({
    rootId: "root",
    path,
    titleId,
    size: 1,
    modifiedAt: 1,
    fingerprint: path,
    addedAt: 1,
    updatedAt: 1,
    ...fields,
  });
const title = (kind: string, name: string) =>
  titleSchema.parse({ kind, name, year: 2001, source: "claude", createdAt: 1, updatedAt: 1 });
const episode = (number: number) =>
  file(`TV/Harbor/S01E0${number}.mkv`, "harbor", { type: "episode", season: 1, episode: number });

const files = new Map([
  ["alder", file("Movies/Alder.mkv", "alder", { type: "movie" })],
  ["birch", file("Movies/Birch.mkv", "birch", { type: "movie", needsReview: true })],
  ["cedar", file("Movies/Cedar.mkv", "cedar", { type: "movie" })],
  ["e1", episode(1)],
  ["e2", episode(2)],
  ["raw1", file("Home/Raw/clip 1.mov", null)],
  ["raw2", file("Home/Raw/Beach/clip 2.mov", null)],
  ["party", file("Home/Party.mov", null)],
]);
const titles = new Map([
  ["alder", title("movie", "Alder")],
  ["birch", title("movie", "Birch")],
  ["cedar", title("movie", "Cedar")],
  ["harbor", title("series", "Harbor")],
]);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await write({ [`${library}/roots/root`]: { name: "Videos", createdAt: 1, updatedAt: 1 } });
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

const main = (page: Page) => page.getByRole("main");
const cards = (page: Page) => page.locator("main .card-name");
const rows = (page: Page) => page.locator("main .files tbody tr");
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });

test("X ignores the poster in focus and moves on, and can be undone", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no keyboard");
  await page.goto("/#/movies?show=wall");
  await page.locator("[data-target='title_alder']").focus();
  await page.keyboard.press("x");
  await expect(cards(page)).toHaveText(["Birch", "Cedar"]);
  await expect(page.locator("[data-target='title_birch']")).toBeFocused();
  await page.keyboard.press("x");
  await expect(cards(page)).toHaveText(["Cedar"]);
  await undo(page).click();
  await expect(cards(page)).toHaveText(["Birch", "Cedar"]);

  await page.keyboard.press("g");
  await page.keyboard.press("x");
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("checkbox").focus();
  await page.keyboard.press("x");
  await expect(page.getByRole("heading", { name: "Nothing is ignored" })).toBeVisible();
});

test("a title is ignored on its page, stays so, and is brought back there", async ({ page }) => {
  await page.goto("/#/title/alder?edit=1");
  await page.getByRole("button", { name: "Ignore", exact: true }).click();
  await expect(main(page).getByText("This video is ignored")).toBeVisible();
  await page.reload();
  await expect(main(page).getByText("This video is ignored")).toBeVisible();
  await page.goto("/#/search?q=alder");
  await expect(cards(page)).toHaveCount(0);
  await page.goto("/#/ignored");
  await page.getByRole("link", { name: "Alder.mkv" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Stop ignoring" }).click();
  await page.goto("/#/search?q=alder");
  await expect(cards(page)).toHaveText(["Alder"]);
});

test("one episode of a series is ignored, and the others stay", async ({ page }) => {
  await page.goto("/#/title/harbor?edit=1");
  await page.getByRole("button", { name: "Ignore…" }).click();
  await page.getByRole("checkbox", { name: "Choose episode 1" }).uncheck();
  await page.getByRole("button", { name: "Ignore", exact: true }).click();
  await expect(main(page).getByText("1 video of this title is ignored.")).toBeVisible();
  await expect(main(page).getByText("1 season, 1 episode", { exact: false })).toBeVisible();
});

test("the message about ignored videos is dismissed for good, with every trace of them", async ({
  page,
}) => {
  const listed = episodeListSchema.parse({
    episodes: [1, 2].map((number) => ({ season: 1, episode: number, name: `Part ${number}` })),
    updatedAt: 1,
  });
  await fill(library, { titles, files, episodes: new Map([["harbor", listed]]) }, titles.keys());
  await write({ [`${library}/settings/ignored`]: { files: { e2: true }, folders: [] } });
  const message = main(page).getByText("1 video of this title is ignored.");
  const dismiss = page.getByRole("button", { name: "Do not show this again for this title" });
  await page.goto("/#/title/harbor");
  await expect(message).toBeVisible();
  await expect(main(page).getByText("Part 2")).toBeVisible();
  await dismiss.click();
  await expect(message).toHaveCount(0);
  await expect(main(page).getByText("Part 1")).toBeVisible();
  await expect(main(page).getByText("Part 2")).toHaveCount(0);
  await undo(page).click();
  await expect(message).toBeVisible();
  await dismiss.click();
  await expect(message).toHaveCount(0);
  await expect
    .poll(async () => JSON.stringify(await list(`${library}/settings`)))
    .toContain('"harbor":{"booleanValue":true}');
  await page.reload();
  await expect(main(page).getByText("Part 1")).toBeVisible();
  await expect(message).toHaveCount(0);
  await expect(main(page).getByText(/ignored/i)).toHaveCount(0);

  // It stays on the page of ignored videos.
  await page.goto("/#/ignored");
  await expect(rows(page)).toHaveCount(1);
});

test("ignored videos are not among those to change", async ({ page }) => {
  const more = new Map([...files, ["e3", episode(3)]]);
  await fill(library, { titles, files: more, episodes: new Map() }, titles.keys());
  await write({ [`${library}/settings/ignored`]: { files: { e3: true }, folders: [] } });
  await page.goto("/#/title/harbor?edit=1");
  await page.getByRole("button", { name: "Change what this is…" }).click();
  await expect(page.getByText("2 of 2 videos chosen")).toBeVisible();
});

test("a guess is ignored from the review list", async ({ page }) => {
  await page.goto("/#/review");
  await page.getByRole("button", { name: "Ignore" }).click();
  await expect(page.getByRole("heading", { name: "Nothing to review" })).toBeVisible();
});

test("many files are ignored at once, and brought back at once", async ({ page }) => {
  await page.goto("/#/files?q=movies");
  await page.getByRole("checkbox", { name: "Choose all 3 files" }).check();
  await page.getByRole("checkbox", { name: "Choose Cedar.mkv" }).uncheck();
  await expect(page.getByText("2 files chosen")).toBeVisible();
  await page.getByRole("button", { name: "Ignore", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.goto("/#/ignored");
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Choose all 2 files" }).check();
  await page.getByRole("button", { name: "Stop ignoring" }).click();
  await expect(page.getByRole("heading", { name: "Nothing is ignored" })).toBeVisible();
});

test("a folder is ignored, except one video in it", async ({ page }) => {
  await page.goto("/#/files");
  await rows(page).filter({ hasText: "clip 1" }).getByRole("link", { name: "Raw" }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Ignore this folder" }).click();
  await expect(rows(page)).toHaveCount(0);

  await page.goto("/#/ignored");
  await expect(page.getByRole("listitem").filter({ hasText: "Raw" })).toContainText("2 videos");
  await page.getByRole("checkbox", { name: "Choose clip 2.mov" }).check();
  await page.getByRole("region", { name: "Chosen files" }).getByRole("button", { name: "Stop ignoring" }).click(); // prettier-ignore
  await expect(rows(page)).toHaveCount(1);
  await page.goto("/#/home-videos?show=wall");
  await page.goto("/#/search?q=clip");
  await expect(cards(page)).toHaveText(["clip 2"]);

  await page.goto("/#/ignored");
  await page.getByRole("button", { name: "Stop ignoring the folder Raw" }).click();
  await expect(page.getByRole("heading", { name: "Nothing is ignored" })).toBeVisible();
  await undo(page).click();
  await expect(rows(page)).toHaveCount(1);
});
