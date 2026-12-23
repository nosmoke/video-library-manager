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

test("the website notices a newer version and reloads to get it", async ({ page }) => {
  let published = versions.web;
  await page.route("/version.json", (route) => route.fulfill({ json: { version: published } }));
  await page.goto("/#/about");
  const check = page.getByRole("button", { name: "Check for updates" });
  await expect(page.getByText("You have the newest version.")).toBeVisible();

  published = "999.0.0";
  await check.click();
  await expect(page.getByText("Version 999.0.0 is ready.")).toBeVisible();
  const reload = page.getByRole("contentinfo").getByRole("button", { name: "Reload to get" });
  const loaded = page.waitForEvent("load");
  await reload.click();
  await loaded;

  // Found by itself, and offered outside About too.
  await page.goto("/#/home");
  await expect(reload).toBeVisible();
});

test("the build publishes its own version", async ({ request }) => {
  expect(await (await request.get("/version.json")).json()).toEqual({ version: versions.web });
});
