import { expect, test, type Page } from "@playwright/test";
import {
  episodeListSchema,
  episodeOutline,
  fileSchema,
  packEpisodeNames,
  titleSchema,
} from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** Two series with an episode of the same name, a movie that has it too, and a web series. */
const listOf = (names: Record<string, string>) =>
  [1, 2, 3].flatMap((season) =>
    Array.from({ length: 12 }, (_, i) => ({
      season,
      episode: i + 1,
      name: names[`${season}x${i + 1}`] ?? `Story ${"abcdefghijkl"[i]} of ${season}`,
      airDate: `200${season}-01-${String(i + 1).padStart(2, "0")}`,
      overview: "A made-up story about people who do not exist. ".repeat(4),
      runtimeMinutes: 45,
    })),
  );
const lists = {
  harbor: listOf({ "3x9": "The Old Mill", "2x4": "Snow Day" }),
  lantern: listOf({ "1x10": "The Old Mill" }),
};
const title = (kind: string, name: string, fields: object = {}) =>
  titleSchema.parse({ kind, name, source: "claude", createdAt: 1, updatedAt: 1, ...fields });
const seriesOf = (name: string, list: ReturnType<typeof listOf>) =>
  title("series", name, {
    overview: "A long text about the series. ".repeat(20),
    outline: episodeOutline(list, true, Date.now()),
    episodeNames: packEpisodeNames(list),
  });
const titles = new Map([
  ["harbor", seriesOf("Harbor", lists.harbor)],
  ["lantern", seriesOf("Lantern", lists.lantern)],
  ["web", title("series", "Reviews", { isWeb: true })],
  ["snow", title("movie", "Snow")],
  ["pond", title("series", "Pond")],
]);
const file = (path: string, titleId: string, fields: object = {}) =>
  fileSchema.parse({
    rootId: "root", path, titleId, type: "episode", size: 1, modifiedAt: 1, fingerprint: path,
    addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 95, ...fields,
  }); // prettier-ignore
const files = new Map([
  ...Object.entries(lists).flatMap(([id, list]) =>
    list.map(({ season, episode }) => {
      // The names are only in the lists.
      const path = `TV/${id}.S0${season}E${String(episode).padStart(2, "0")}.mkv`;
      return [`${id}-${season}-${episode}`, file(path, id, { season, episode })] as const;
    }),
  ),
  ...Array.from(
    { length: 20 },
    (_, i) => [`w${i}`, file(`Web/Reviews - Talk ${i}.mp4`, "web")] as const,
  ),
  ["kite", file("Web/Reviews - The Red Kite.mp4", "web")],
  ["pond", file("TV/Pond - 10x01 - My Return (1080p).mkv", "pond", { season: 10, episode: 1 })],
  ["snow", file("Movies/Snow.mkv", "snow", { type: "movie" })],
]);
const episodes = new Map(
  Object.entries(lists).map(([id, list]) => [
    id,
    episodeListSchema.parse({ episodes: list, updatedAt: 1 }),
  ]),
);

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  const library = await openLibrary(page);
  await fill(library, { titles, files, episodes }, titles.keys());
});
const search = (page: Page, text: string) =>
  page.getByRole("searchbox", { name: "Search", exact: true }).fill(text);
const found = (page: Page) => page.locator(".episode-results li .episode-words");
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`,
    });
};

test("a search for an episode lists each that has the name, and leads to it", async ({
  page,
  isMobile,
}) => {
  await search(page, "old mill");
  await expect(found(page)).toHaveText([
    "The Old MillHarbor · S3 E9",
    "The Old MillLantern · S1 E10",
  ]);
  await expect(page.locator("main .card")).toHaveCount(2);
  await shot(page, "episodes-found", isMobile);
  await found(page).first().click();

  await expect(page.getByRole("heading", { level: 1, name: "Harbor" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Season 3", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const wanted = page.locator(".wanted");
  await expect(wanted).toHaveCount(1);
  await expect(wanted).toContainText("The Old Mill");
  // Also after the texts above it have arrived.
  await expect(page.locator(".art-words")).toContainText("A long text about the series.");
  await expect(wanted).toBeInViewport({ ratio: 1 });
  await shot(page, "episode-opened", isMobile);

  // Scrolling away is not undone, and another season is just that.
  await page.getByRole("button", { name: "Season 1" }).click();
  await expect(wanted).toHaveCount(0);
  expect(page.url()).not.toContain("episode=");

  await page.goBack();
  await expect(found(page)).toHaveCount(2);
  await found(page).nth(1).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lantern" })).toBeVisible();
  await expect(wanted).toContainText("The Old Mill");
  await expect(wanted).toBeInViewport({ ratio: 1 });
});

test("a video without a number is found too", async ({ page }) => {
  await search(page, "red kite");
  await found(page).click();
  await expect(page.locator(".wanted")).toContainText("The Red Kite");
  await expect(page.locator(".wanted")).toBeInViewport({ ratio: 1 });
});

test("many episodes are shown in short, and Back returns to all of them", async ({ page }) => {
  await search(page, "story");
  await expect(found(page)).toHaveCount(6);
  await page.getByRole("button", { name: "Show all 69 episodes" }).click();
  await expect(found(page)).toHaveCount(69);
  await found(page).nth(40).click();
  await expect(page.locator(".wanted")).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(found(page)).toHaveCount(69);
  await search(page, "stor");
  await expect(found(page)).toHaveCount(6);
});

test("with the keyboard, Enter goes to the episode, or to a title with that name", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "a phone has no keys");
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  await search(page, "old mill");
  await expect(found(page)).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect.poll(focused).toContain("Harbor · S3 E9");
  await page.keyboard.press("Enter");
  await expect(page.locator(".wanted")).toContainText("The Old Mill");

  await search(page, "snow");
  await expect(found(page)).toHaveText(["Snow DayHarbor · S2 E4"]);
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).dataset.target))
    .toBe("title_snow");

  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "A title or something to do" }).fill("snow day");
  await page.getByRole("option", { name: /Snow Day.*Harbor · S2 E4/ }).click();
  await expect(page.locator(".wanted")).toContainText("Snow Day");
});

test("an episode that is in no list has the name in its file", async ({ page }) => {
  await search(page, "my return");
  await found(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pond" })).toBeVisible();
  await expect(page.locator(".wanted .file-name")).toHaveText("My Return");
});
