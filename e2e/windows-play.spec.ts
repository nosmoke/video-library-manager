import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearDatabase, signInHere } from "./emulator.ts";
import { openLibrary, write } from "./library.ts";
import { closeMpc, sampleVideo, useMpc, wait } from "./mpc.ts";
import { appPage, coversScreen, programInFront, startApp } from "./windows-app.ts";

/** Presses the Play buttons in the app built for the test database, with a real MPC. */
startApp("VLM_WINDOWS_TEST_APP");
useMpc();
test.setTimeout(120_000);

const episode = (number: number) =>
  JSON.stringify(["root", `Show/e${number}.avi`, 1, "show", 1, null, 1, number]);

test("the Play buttons play in MPC and save what was watched", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vlm-"));
  await clearDatabase();
  const page = appPage();
  page.on("console", (message) => {
    if (message.type() === "error") console.log("In the app:", message.text());
  });
  await page.evaluate((location) => {
    localStorage.setItem(
      "vlm.localSettings",
      JSON.stringify({ rootLocations: { root: location } }),
    );
  }, folder);
  await page.reload();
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
  await expect.poll(coversScreen).toBe(true);
  await page.getByRole("button", { name: "Play S1 E1" }).click();
  await wait(10_000);
  // The player is not behind the app, and the app is as it was afterwards.
  expect(programInFront()).toMatch(/^mpc-hc/);
  await wait(3000);
  closeMpc();
  await expect.poll(programInFront).toBe("video-library-manager");
  expect(await coversScreen()).toBe(true);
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
  await expect(page.getByRole("button", { name: "Play next: S1 E2" })).toBeVisible();

  // The sample is too short to be remembered by itself.
  await write({
    [`${library}/profiles/first/items/title_show`]: {
      watched: { s1e1: 1 },
      stopped: { s1e2: { fileId: "e2", seconds: 17, durationSeconds: 30, at: Date.now() } },
      updatedAt: Date.now(),
      syncedAt: new Date(),
    },
  });
  await page.getByRole("tab", { name: "Resume watching" }).click();
  await page.getByRole("button", { name: "Resume S1 E2 from 0:17" }).click();
  await wait(12_000);
  closeMpc();
  // From the beginning, it would not have come this far.
  await expect(page.getByText("Marked Example Series S1 E2 as watched")).toBeVisible({
    timeout: 15_000,
  });
});
