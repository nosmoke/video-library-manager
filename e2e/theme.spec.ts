import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, signIn } from "./emulator.ts";

const LIGHT = "rgb(243, 245, 249)";
const DARK = "rgb(17, 20, 27)";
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

  await page.goto("/#/settings");
  const choice = (name: string) =>
    page.getByRole("group", { name: "Theme" }).getByRole("button", { name });
  await expect(choice("Same as the system")).toHaveAttribute("aria-pressed", "true");
  await choice("Light").click();
  expect(await ground(page)).toBe(LIGHT);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", LIGHT);
  await page.reload();
  await expect(choice("Light")).toHaveAttribute("aria-pressed", "true");
  expect(await ground(page)).toBe(LIGHT);

  await page.keyboard.press("t");
  expect(await ground(page)).toBe(DARK);
  await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
  await choice("Same as the system").click();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await ground(page)).toBe(LIGHT);
});
