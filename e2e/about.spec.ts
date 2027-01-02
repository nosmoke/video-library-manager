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
  const reload = page.getByRole("button", { name: "Reload to get" }).first();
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

test("every icon of the website exists", async ({ page, request }) => {
  await page.goto("/");
  const links = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((all) => all.map((link) => link.getAttribute("href")!));
  const manifest = (await (await request.get("/manifest.webmanifest")).json()) as {
    icons: { src: string }[];
  };
  for (const path of [...links, ...manifest.icons.map((icon) => icon.src)])
    expect((await request.get(path)).headers()["content-type"], path).toMatch(/^image\//);
  await expect(page.getByRole("heading", { name: "VoLuMe" })).toBeVisible();
});

// WebKit bug 267810: without an id that is a plain name, the lock screen of an iPhone could open
// this app instead of the one that plays music.
test("the website on the home screen has a plain name as its id", async ({ request }) => {
  const manifest = (await (await request.get("/manifest.webmanifest")).json()) as { id?: string };
  expect(manifest.id).toMatch(/^[a-z-]+$/);
});

test("the sign-in screen is readable in the light theme too", async ({ page }) => {
  const color = () =>
    page
      .getByText("Sign in with the Google account")
      .evaluate((text) => getComputedStyle(text).color);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const inTheDark = await color();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await color()).toBe(inTheDark);
});

test("the sign-in screen is centered", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  const { x, width } = (await page.getByRole("main").boundingBox())!;
  expect(x + width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
});
