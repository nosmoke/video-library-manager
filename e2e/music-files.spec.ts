import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, ownerId } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

const song = (name: string) =>
  titleSchema.parse({
    kind: "music-video", name, performer: "Ada Reed", year: 2021, source: "claude",
    song: { lookedAt: 1, album: { name: "Winter" } }, createdAt: 1, updatedAt: 1,
  }); // prettier-ignore
const file = (titleId: string, path: string, fields: object = {}) =>
  fileSchema.parse({
    rootId: "root", path, titleId, type: "music-video", size: 1, modifiedAt: 1, fingerprint: path,
    addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 215,
    subtitles: [], ...fields,
  }); // prettier-ignore
const atmos = { audio: [{ language: "en", codec: "E-AC-3", channels: 6, atmos: true }] };
const titles = new Map([
  ["snow", song("Snow")],
  ["rain", song("Rain")],
]);
const files = new Map([
  ["f-snow", file("snow", "Ada Reed/Winter/01 Snow.m4a", atmos)],
  ["f-rain", file("rain", "Ada Reed/Winter/02 Rain.m4a", atmos)],
  ["f-video", file("rain", "Ada Reed - Rain.mkv", { height: 1080 })],
]);

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  const library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});
const notice = (page: Page) => page.getByText("This is a music file with audio only");

test("a music file is a music video, and its page says that it is audio only", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/music?show=wall&view=videos");
  await expect(page.locator("main .card-name")).toHaveText(["Rain", "Snow"]);
  await page.locator("main .card").last().click();
  await expect(page.locator(".facts").first()).toContainText("Music videoAudio only");
  await expect(notice(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Music file" })).toBeVisible();
  await expect(page.getByText("English 5.1 Atmos")).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/music-file-${isMobile ? "phone" : "desktop"}.png`,
    });
  await page.getByRole("main").getByRole("link", { name: "Winter" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Snow" })).toContainText("Audio only");
});

test("a remark at the top of a page can be read in the light theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/title/snow");
  const look = await notice(page).evaluate((element) => {
    const { color, backgroundColor } = getComputedStyle(element);
    return { color, backgroundColor };
  });
  // The page behind it is dark, and so is the color that lies over it.
  expect(look).toEqual({ color: "rgb(255, 255, 255)", backgroundColor: "rgba(10, 6, 16, 0.36)" });
});

test("with a video of the same song, only the music file is marked", async ({ page }) => {
  await page.goto("/#/title/rain");
  await expect(page.getByRole("heading", { name: "2 copies" })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator(".facts").first()).not.toContainText("Audio only");
  await expect(page.locator(".file-list li", { hasText: "02 Rain.m4a" })).toContainText(
    "Audio only",
  );
});

test("songs without a known album are on that of their folder", async ({ page, isMobile }) => {
  const unknown = (name: string) =>
    titleSchema.parse({ ...song(name), song: { lookedAt: 1, album: null } });
  const own = new Map([
    ["fog", unknown("Fog")],
    ["hail", unknown("Hail")],
    ["wind", unknown("Wind")],
  ]);
  const folder = "Ada Reed/2002 - Harbor (Deluxe)";
  const songs = new Map([
    ["f-fog", file("fog", `${folder}/2. Fog.m4a`, atmos)],
    ["f-hail", file("hail", `${folder}/1. Hail.m4a`, atmos)],
    ["f-wind", file("wind", "Ada Reed - Wind.mkv")],
  ]);
  await fill(
    `libraries/${await ownerId()}`,
    { titles: own, files: songs, episodes: new Map() },
    own.keys(),
  );
  await page.goto("/#/music?show=wall&view=albums");
  await expect(page.locator("main .card-name")).toHaveText(["Harbor", "Wind"]);
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/album-folder-${isMobile ? "phone" : "desktop"}.png`,
    });
  await page.locator("main .card").first().click();
  await expect(page.locator(".facts").first()).toContainText("2002");
  await expect(page.locator(".file-list .file-name")).toHaveText(["Hail", "Fog"]);
  await page.locator(".file-list .file-name").first().click();
  await page.locator("dl.people").getByRole("link", { name: "Harbor" }).click();
  await expect(page.getByRole("heading", { name: "Harbor", level: 1 })).toBeVisible();
});
