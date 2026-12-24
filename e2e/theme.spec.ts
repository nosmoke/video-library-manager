import { expect, test, type Page } from "@playwright/test";
import { titleSchema } from "@vlm/core";
import { OWNER, clearDatabase, signIn } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

const LIGHT = "oklch(0.975 0.014 275)";
const DARK = "oklch(0.175 0.022 275)";
const ground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

test.beforeEach(clearDatabase);

test("the theme follows the system until one is chosen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  expect(await ground(page)).toBe(LIGHT);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await ground(page)).toBe(DARK);

  const menu = page.getByRole("button", { name: /^Menu/ });
  await menu.click();
  const choice = (name: string) =>
    page
      .getByRole("contentinfo")
      .getByRole("group", { name: "Theme" })
      .getByRole("button", { name });
  await expect(choice("Same as the system")).toHaveAttribute("aria-pressed", "true");
  await choice("Light").click();
  expect(await ground(page)).toBe(LIGHT);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", LIGHT);
  await page.reload();
  await menu.click();
  await expect(choice("Light")).toHaveAttribute("aria-pressed", "true");
  expect(await ground(page)).toBe(LIGHT);

  await page.keyboard.press("Escape");
  await page.keyboard.press("t");
  expect(await ground(page)).toBe(DARK);
  await menu.click();
  await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
  await choice("Same as the system").click();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await ground(page)).toBe(LIGHT);
});

test("a page takes its colors from the poster, and gives them back", async ({ page }) => {
  const library = await openLibrary(page);
  await page.route("https://image.tmdb.org/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="30"><rect width="20" height="30" fill="#b01818"/></svg>',
    }),
  );
  const movie = titleSchema.parse({
    kind: "movie", name: "Lantern", source: "tmdb", createdAt: 1, updatedAt: 1,
    tmdb: { type: "movie", id: 1, fetchedAt: 1, posterPath: "/red.jpg" },
  }); // prettier-ignore
  await fill(library, {
    titles: new Map([["lantern", movie]]),
    files: new Map(),
    episodes: new Map(),
  });
  const color = (name: string) =>
    page.evaluate((key) => document.documentElement.style.getPropertyValue(key), name);

  await page.goto("/#/title/lantern");
  await expect.poll(() => color("--poster-hue")).not.toBe("");
  // Red is between 10 and 45 on this circle of hues.
  const hue = Number(await color("--poster-hue"));
  expect(hue).toBeGreaterThan(10);
  expect(hue).toBeLessThan(45);
  expect(await color("--glow")).toContain("data:image/png");

  await page.goto("/#/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(await color("--poster-hue")).toBe("");
  expect(await ground(page)).toBe(LIGHT);
});
