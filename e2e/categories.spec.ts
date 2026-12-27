import { expect, test, type Page } from "@playwright/test";
import { clearDatabase } from "./emulator.ts";
import { openLibrary, openPage, write } from "./library.ts";

/** Each profile chooses its categories in the Settings. */
const TITLES = {
  boats: [0, "Paper Boats", null, null, "en", 2001, null, ["Animation"], 0],
  signal: [0, "Quiet Signal", null, null, "en", 2002, null, ["Drama"], 7],
  tales: [1, "Harbor Tales", null, null, "en", 2004, null, ["Drama"], 7],
};
const FILES = {
  f1: ["root", "Movies/boats.mkv", 1, "boats", 0],
  f2: ["root", "Movies/signal.mkv", 1, "signal", 0],
  e1: ["root", "Series/tales 1.mkv", 1, "tales", 1, null, 1, 1],
  e2: ["root", "Series/tales 2.mkv", 1, "tales", 1, null, 1, 2],
};
const pack = (all: Record<string, unknown[]>) =>
  Object.fromEntries(Object.entries(all).map(([id, entry]) => [id, JSON.stringify(entry)]));
const go = (page: Page, address: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), address);
const main = (page: Page) => page.getByRole("main");
const names = (page: Page) => page.locator("main .card-name");
/** The row that is open says its place too: "Favorites 1 of 2". */
const row = (page: Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}( \\d|$)`) });
const category = (page: Page, name: string) =>
  page.getByRole("group", { name: "Categories" }).getByRole("checkbox", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  const library = await openLibrary(page);
  const now = Date.now();
  const mark = { favoriteAt: now, wishlistAt: now, updatedAt: now, syncedAt: new Date() };
  const profile = `${library}/profiles/first`;
  await write({
    [`${library}/index/00`]: { titles: pack(TITLES), files: pack(FILES), updatedAt: new Date() },
    [`${library}/roots/root`]: { name: "Media", createdAt: now, updatedAt: now },
    [`${library}/profiles/ben`]: {
      name: "Ben",
      color: "#4fb286",
      createdAt: now + 60_000,
      updatedAt: now,
    },
    [`${profile}/items/title_boats`]: { ...mark, watched: {} },
    [`${profile}/items/title_tales`]: { ...mark, watched: { s1e1: now } },
    [`${profile}/history/h`]: {
      fileId: "e1",
      titleId: "tales",
      watchKey: "main",
      startedAt: now,
      watchedSeconds: 600,
      completed: true,
    },
  });
  await expect(page.locator(".front-row")).toBeVisible();
});

async function hide(page: Page, ...labels: string[]) {
  await openPage(page, "Settings");
  for (const label of labels) {
    await category(page, label).click();
    await expect(category(page, label)).not.toBeChecked();
  }
}

test("a hidden category is gone from the menu, Home, the lists and search, and comes back", async ({
  page,
}) => {
  await expect(row(page, "TV series")).toHaveCount(1);
  await expect(row(page, "Continue watching")).toHaveCount(1);
  await hide(page, "TV series");

  await page.getByRole("button", { name: /^Menu/ }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu.getByRole("link", { name: "Movies", exact: true })).toBeVisible();
  await expect(menu.getByRole("link", { name: "TV series", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await go(page, "home");
  await expect(row(page, "Favorites")).toHaveCount(1);
  await expect(row(page, "TV series")).toHaveCount(0);
  await expect(row(page, "Continue watching")).toHaveCount(0);
  await expect(main(page)).not.toContainText("Harbor Tales");
  for (const list of ["favorites", "wishlist"]) {
    await go(page, list);
    await expect(names(page)).toHaveText(["Paper Boats"]);
  }
  await go(page, "search?q=harbor");
  await expect(main(page).getByRole("heading", { level: 1 })).toBeVisible();
  await expect(names(page)).toHaveCount(0);

  // An old link leads to Home. The history still has all, and its links work.
  await go(page, "series?show=wall");
  await expect(page).toHaveURL(/#\/home$/);
  await go(page, "history");
  await main(page)
    .getByRole("link", { name: /Harbor Tales/ })
    .click();
  await expect(main(page).getByRole("heading", { name: "Harbor Tales" })).toBeVisible();
  await expect(main(page).getByText("Drama", { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Drama", exact: true })).toHaveCount(0);

  await page.reload();
  // With two profiles, the app asks at the next start.
  await page.locator(".profile-choice", { hasText: "Me" }).click();
  await openPage(page, "Settings");
  await expect(category(page, "TV series")).not.toBeChecked();
  await category(page, "TV series").click();
  await expect(category(page, "TV series")).toBeChecked();
  await go(page, "favorites");
  await expect(names(page)).toHaveCount(2);
  await openPage(page, "TV series");
  await expect(main(page)).toContainText("Harbor Tales");
});

test("each profile has its own categories", async ({ page }) => {
  await hide(page, "Movies", "Discs");
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice", { hasText: "Ben" }).click();
  await expect(category(page, "Movies")).toBeChecked();
  await expect(category(page, "Discs")).toBeChecked();
  await openPage(page, "Movies");
  await expect(page).toHaveURL(/#\/movies/);

  // The page that is open is hidden in the other profile.
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice").first().click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(main(page)).not.toContainText(/Paper Boats|Quiet Signal/);
});

test("Home says why it is empty when all categories are hidden", async ({ page }) => {
  await hide(page, "Movies", "TV series");
  await go(page, "home");
  await expect(main(page)).toContainText("Nothing to see in this profile");
  await main(page).getByRole("link", { name: "Settings" }).click();
  await expect(category(page, "Movies")).not.toBeChecked();
});

test("the shortcut of a hidden category does nothing", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  const { keyboard } = page;
  await go(page, "favorites");
  await expect(names(page)).toHaveCount(2);
  await keyboard.press("g");
  await keyboard.press("m");
  await expect(page).toHaveURL(/#\/movies/);
  await hide(page, "Movies");

  // The Settings keep the keys, so that nothing else takes them.
  await expect(main(page).getByText("Go to Movies", { exact: true })).toBeVisible();
  await go(page, "favorites");
  await expect(names(page)).toHaveText(["Harbor Tales"]);
  await keyboard.press("g");
  await keyboard.press("m");
  // M alone would open the menu.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/favorites$/);

  await keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toContainText("Go to TV series");
  await expect(help).not.toContainText("Go to Movies");
  await keyboard.press("Escape");
  await keyboard.press("Control+k");
  await keyboard.type("go movies");
  await expect(page.getByRole("dialog")).toContainText("Search for");
  await expect(page.getByRole("dialog")).not.toContainText("Go to Movies");
});
