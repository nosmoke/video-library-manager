import { expect, test } from "@playwright/test";
import versions from "../versions.json" with { type: "json" };

test("About shows all three versions, and the notes of each", async ({ page }) => {
  await page.goto("/#/about");
  const shown = page.getByRole("region", { name: "Versions" });
  await expect(shown.getByRole("term")).toHaveText(["Website", "Windows app", "Database"]);
  await expect(shown.getByText(versions.windows, { exact: true }).first()).toBeVisible();
  await expect(shown.getByText("Sign in to see it")).toBeVisible();

  const notes = page.getByRole("group", { name: "Show release notes of" });
  const newest = page.getByRole("list").getByRole("heading").first();
  await expect(newest).toHaveText(versions.web);
  await notes.getByRole("button", { name: "Windows app" }).click();
  await expect(newest).toHaveText(versions.windows);
  await notes.getByRole("button", { name: "Database" }).click();
  await expect(newest).toHaveText(String(versions.database));
});

test("About fits narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#/about");
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  expect(await page.evaluate(() => document.querySelector("main")!.scrollWidth)).toBe(320);
});
