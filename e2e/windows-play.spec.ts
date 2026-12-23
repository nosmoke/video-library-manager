import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { emptyDatabase, openLibrary, signInHere, write } from "./library.ts";
import { closeMpc, sampleVideo, useMpc, wait } from "./mpc.ts";
import { appPage, startApp } from "./windows-app.ts";

/**
 * Presses the Play buttons in the real app, with a real MPC. The installed app
 * holds the real Firebase settings, so its window gets the same interface built
 * for the emulators instead (see docs/SETUP.md). The native part is unchanged.
 */
const INTERFACE = "apps/ui/dist/windows-test";
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

startApp();
useMpc();
test.setTimeout(120_000);

const episode = (number: number) =>
  JSON.stringify(["root", `Show/e${number}.avi`, 1, "show", 1, null, 1, number]);

test("the Play buttons play in MPC and save what was watched", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vlm-"));
  await emptyDatabase();
  const page = appPage();
  page.on("console", (message) => {
    if (message.type() === "error") console.log("In the app:", message.text());
  });
  await page.route("http://tauri.localhost/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = join(INTERFACE, path === "/" ? "index.html" : path);
    return existsSync(file)
      ? route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "" })
      : route.fulfill({ status: 404 });
  });
  await page.evaluate((location) => {
    localStorage.setItem(
      "vlm.localSettings",
      JSON.stringify({ rootLocations: { root: location } }),
    );
  }, folder);
  await page.goto("http://tauri.localhost/");
  const library = await openLibrary(page, signInHere);

  mkdirSync(join(folder, "Show"));
  for (const number of [1, 2]) writeFileSync(join(folder, "Show", `e${number}.avi`), sampleVideo());
  await write({
    // The test closes MPC before the middle of the video.
    [`${library}/settings/shared`]: { watchedThreshold: 0.25 },
    [`${library}/index/00`]: {
      titles: { show: JSON.stringify([1, "Example Series"]) },
      files: { e1: episode(1), e2: episode(2) },
      updatedAt: new Date(),
    },
  });

  await page.evaluate(() => (window.location.hash = "#/title/show"));
  await page.getByRole("button", { name: "Play S1 E1" }).click();
  await wait(14_000);
  closeMpc();
  await expect(page.getByText(/^Marked .* as watched$/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Play next: S1 E2" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Watched Episode 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The shortcut plays the next episode, and a short look does not count.
  await page.keyboard.press("n");
  await wait(5000);
  closeMpc();
  await wait(3000);
  await expect(page.getByRole("button", { name: "Watched Episode 2" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.evaluate(() => (window.location.hash = "#/history"));
  await expect(page.locator(".rows li")).toHaveCount(2);
  await page.evaluate(() => (window.location.hash = "#/home"));
  await expect(page.getByRole("button", { name: "Play Example Series S1 E2" })).toBeVisible();
});
