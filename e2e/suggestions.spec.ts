import { expect, test, type Page } from "@playwright/test";
import { clearDatabase, list } from "./emulator.ts";
import { openLibrary, write } from "./library.ts";

/** Watch again and Recommendations on Home, and the thumbs that they listen to. */
const movie = (name: string, year: number, ...genres: string[]) => [
  0, name, null, null, "en", year, null, genres, 0,
]; // prettier-ignore
const TITLES = {
  signal: movie("Quiet Signal", 2002, "Crime", "Drama"),
  boats: movie("Paper Boats", 2001, "Animation"),
  harbor: movie("Night Harbor", 2005, "Crime", "Drama"),
  kites: movie("Red Kites", 2008, "Animation"),
  desert: movie("Long Desert", 2011, "Western"),
};
const pack = (all: Record<string, unknown[]>) =>
  Object.fromEntries(Object.entries(all).map(([id, entry]) => [id, JSON.stringify(entry)]));
const go = (page: Page, address: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), address);
const row = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
const title = (page: Page) => page.locator(".front-row h2");
const thumb = (page: Page, which: "up" | "down") =>
  page.locator(".item-actions").getByRole("button", { name: `Thumbs ${which}` });
let library = "";

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  const now = Date.now();
  const files = Object.fromEntries(
    Object.keys(TITLES).map((id) => [`f-${id}`, ["root", `Movies/${id}.mkv`, 1, id, 0]]),
  );
  const watched = (at: number) => ({
    watched: { main: at, [`f:x`]: at },
    updatedAt: at,
    syncedAt: new Date(),
  });
  await write({
    [`${library}/index/00`]: { titles: pack(TITLES), files: pack(files), updatedAt: new Date() },
    [`${library}/profiles/first/items/title_signal`]: watched(Date.UTC(2026, 2, 3, 12)),
    [`${library}/profiles/first/items/title_boats`]: watched(now),
  });
  await expect(page.locator(".front-row")).toBeVisible();
});

test("Home suggests what to watch again and what is like it, and thumbs change both", async ({
  page,
}) => {
  await row(page, "Watch again").click();
  await expect(row(page, "Watch again")).toContainText("1 of 2");
  await expect(title(page)).toHaveText(/Paper Boats/);
  await row(page, "Recommendations").click();
  await expect(row(page, "Recommendations")).toContainText("1 of 2");
  await expect(page.locator(".front-row .facts")).toContainText("Because you watched");

  await go(page, "title/signal");
  await thumb(page, "up").click();
  await expect(thumb(page, "up")).toHaveAttribute("aria-pressed", "true");
  await go(page, "title/boats");
  await thumb(page, "up").click();
  await thumb(page, "down").click();
  await expect(thumb(page, "up")).toHaveAttribute("aria-pressed", "false");
  await expect(thumb(page, "down")).toHaveAttribute("aria-pressed", "true");

  await go(page, "home");
  await row(page, "Watch again").click();
  await expect(row(page, "Watch again")).toContainText("1 of 1");
  await expect(title(page)).toHaveText(/Quiet Signal/);
  await expect(page.getByText("Watched on 3 Mar 2026")).toBeVisible();
  // What is like the one with the thumbs down is not recommended.
  await row(page, "Recommendations").click();
  await expect(row(page, "Recommendations")).toContainText("1 of 1");
  await expect(title(page)).toHaveText(/Night Harbor/);
  await expect(page.getByText("Because you like Quiet Signal")).toBeVisible();

  await page.reload();
  await go(page, "title/boats");
  await expect(thumb(page, "down")).toHaveAttribute("aria-pressed", "true");
  const ratings = async () =>
    (await list(`${library}/profiles/first/items`)).map(({ fields }) => fields.rating);
  await expect.poll(ratings).toEqual([{ integerValue: "1" }, { integerValue: "10" }]);
  await go(page, "movies?show=wall&marked=Thumbs+down");
  await expect(page.locator("main .card-name")).toHaveText(["Paper Boats"]);
});

test("after a thumbs down the next recommendation takes its place, and Undo brings it back", async ({
  page,
}) => {
  await row(page, "Recommendations").click();
  await expect(row(page, "Recommendations")).toContainText("1 of 2");
  const first = (await title(page).textContent())!.trim();
  await thumb(page, "down").click();
  await expect(row(page, "Recommendations")).toContainText("1 of 1");
  await expect(title(page)).not.toHaveText(first);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Recommendations")).toContainText("of 2");
  await expect(title(page)).toHaveText(first);
});

test("the thumbs are icons without words on the page of a title", async ({ page }) => {
  await go(page, "title/signal");
  for (const which of ["up", "down"] as const) {
    await expect(thumb(page, which)).toHaveText("");
    await expect(thumb(page, which)).toHaveAttribute("title", `Thumbs ${which}`);
  }
  await expect(page.locator(".item-actions").getByRole("button", { name: "Favorite" })).toHaveText(
    "Favorite",
  );
});

test("the buttons of a title fit the screen", async ({ page }) => {
  for (const place of ["home", "title/signal"]) {
    await go(page, place);
    await expect(thumb(page, "down")).toBeInViewport({ ratio: 1 });
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  }
  await go(page, "home");
  await expect(page.locator(".now-buttons").getByText("About")).toBeInViewport({ ratio: 1 });
});
