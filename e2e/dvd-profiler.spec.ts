import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, enter, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** Updates the discs, with a stand-in for DVD Profiler and TMDB. */
const profile = (id: string, title: string, year: number, more = "") =>
  `<DVD><ID>${id}</ID><MediaTypes><DVD>false</DVD><BluRay>true</BluRay></MediaTypes>
   <CollectionType IsPartOfOwnedCollection="true">Owned</CollectionType><Title>${title}</Title>
   <ProductionYear>${year}</ProductionYear><RunningTime>100</RunningTime>
   <PurchaseInfo><PurchasePrice>1234.5</PurchasePrice></PurchaseInfo>${more}</DVD>`;
let profiles: string[];
let problem: string | null;
let exported: string[];
let searches: number;
let isOpen: boolean;
let isUnused: boolean;

let changedAt: number;
const collections = () => [
  { name: "Mine", folder: "C:\\Discs\\Mine\\", changedAt },
  { name: "Other", folder: "C:\\Discs\\Other\\", changedAt: 6 },
];
const xml = () => [
  ...Buffer.from(
    `<?xml version="1.0" encoding="windows-1252"?><Collection>${profiles.join("")}</Collection>`,
    "latin1",
  ),
];

let library: string;
test.beforeEach(async ({ page }) => {
  profiles = [profile("1", "Lantern", 1976), profile("2", "Caf\u00e9 Compass", 1990)];
  problem = null;
  exported = [];
  searches = 0;
  isOpen = false;
  isUnused = true;
  changedAt = 5;
  await clearDatabase();
  await standInForNative(page, () => null, {
    find_dvd_profiler: () => ({ isInstalled: true, isOpen, collections: collections() }),
    export_dvd_profiler: ({ folder }: { folder: string }) => {
      if (problem) throw new Error(problem);
      exported.push(folder);
      return xml();
    },
    pick_dvd_export: xml,
    is_unused: () => isUnused,
  });
  await page.route("https://api.themoviedb.org/3/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.includes("/search/")) searches++;
    const compass = {
      id: 20, title: "Caf\u00e9 Compass", release_date: "1990-01-01", vote_count: 99, runtime: 100, genres: [],
    }; // prettier-ignore
    if (pathname.endsWith("/movie/20")) return route.fulfill({ json: compass });
    return route.fulfill({ json: { results: pathname.endsWith("/movie") ? [compass] : [] } });
  });
  library = await openLibrary(page);
  const base = { source: "tmdb", createdAt: 1, updatedAt: 1 };
  const tmdb = { type: "movie", id: 1, fetchedAt: 1 };
  const lantern = titleSchema.parse({ ...base, kind: "movie", name: "Lantern", year: 1976, tmdb });
  const file = fileSchema.parse({
    rootId: "root", path: "a.mkv", titleId: "lantern", type: "movie", size: 1, modifiedAt: 1, fingerprint: "a", addedAt: 1, updatedAt: 1,
  }); // prettier-ignore
  await fill(library, {
    titles: new Map([["lantern", lantern]]),
    files: new Map([["a", file]]),
    episodes: new Map(),
  });
  await write({ [`${library}/settings/shared`]: { tmdbKey: "a".repeat(32) } });
  await page.goto("/#/discs");
  await page.getByRole("link", { name: "Get them from DVD Profiler" }).click();
});

const update = (page: Page) => page.getByRole("button", { name: "Update from DVD Profiler" });

test("shows the counts first, and saves only when asked", async ({ page }) => {
  await expect(update(page)).toBeDisabled();
  await page.getByLabel("Collection").selectOption("Mine");
  await update(page).click();
  const result = page.getByRole("region", { name: "Update" });
  await expect(result).toContainText("2 discs found. Nothing is saved yet.");
  await expect(result).toContainText("Also a video in your library1 title");
  await expect(result).toContainText("Only on disc1 title");
  await expect(result).toContainText("2 added, 0 changed, 0 removed");
  expect(exported).toEqual(["C:\\Discs\\Mine\\"]);
  expect(await list(`${library}/discs`)).toEqual([]);
  await result.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("2 discs from DVD Profiler are in your library now.");
  await expect(page.getByText("The collection has not changed since.")).toBeVisible();
  const stored = JSON.stringify(await list(`${library}/discs`));
  expect(stored).toContain("Caf\u00e9 Compass");
  expect(stored).not.toContain("1234.5");
  await result.getByRole("link", { name: "Show the discs" }).click();
  await expect(page.locator("main .card-name")).toHaveText(["Caf\u00e9 Compass"]);

  // Later: one disc was sold, and one is new.
  profiles = [profile("1", "Lantern", 1976), profile("3", "Nobody knows", 2001)];
  await page.getByRole("button", { name: "Update from DVD Profiler" }).click();
  await update(page).click();
  await expect(result).toContainText("1 added, 0 changed, 1 removed");
  await expect(result).toContainText("To check1 disc");
  await result.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("are in your library now");
  expect(JSON.stringify(await list(`${library}/discs`))).not.toContain("Compass");
});

test("says what to do when DVD Profiler is open, and takes a file instead", async ({ page }) => {
  problem = "dvd-profiler-open";
  await page.getByLabel("Collection").selectOption("Mine");
  await update(page).click();
  await expect(page.getByRole("alert")).toContainText("Close it, and try again.");
  await page.getByRole("button", { name: "Choose an exported file" }).click();
  await expect(page.getByText("2 discs found.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await list(`${library}/discs`)).toEqual([]);
});

test("saves when only background work must wait, and keeps the result when nothing is left", async ({
  page,
}) => {
  const useWrites = (writes: number) =>
    page.evaluate((count) => {
      const saved = JSON.parse(localStorage.getItem("vlm.usage")!) as {
        days: Record<string, { writes: number }>;
      };
      for (const day of Object.values(saved.days)) day.writes = count;
      localStorage.setItem("vlm.usage", JSON.stringify(saved));
    }, writes);
  await useWrites(20_000);
  await page.reload();
  await page.getByLabel("Collection").selectOption("Mine");
  await update(page).click();
  const result = page.getByRole("region", { name: "Update" });
  const save = result.getByRole("button", { name: "Save" });
  await save.click();
  await expect(result.getByRole("alert")).toContainText("limit is used up");
  await expect(result).toContainText("2 discs found. Nothing is saved yet.");
  expect(await list(`${library}/discs`)).toEqual([]);

  // Another try does not ask TMDB again.
  const before = searches;
  expect(before).toBeGreaterThan(0);
  await result.getByRole("button", { name: "Cancel" }).click();
  await update(page).click();
  await expect(result).toContainText("Only on disc1 title");
  expect(searches).toBe(before);

  await useWrites(18_500);
  // The app reads the changed total when it counts something, such as this change.
  await write({ [`${library}/settings/shared`]: { tmdbKey: "b".repeat(32) } });
  await expect(async () => {
    await save.click({ timeout: 500 });
    await expect(result).toContainText("are in your library now.", { timeout: 1000 });
  }).toPass();
  expect(await list(`${library}/discs`)).not.toEqual([]);
});

/** The profile is logged out when nobody uses the app, and these tests let days pass. */
async function editAgain(page: Page) {
  // The screen saver has started too, and ends at any key.
  await expect(page.getByRole("dialog", { name: "Screen saver" })).toBeVisible();
  await page.keyboard.press("Shift");
  await enter(page);
  await page.evaluate(() => (window.location.hash = "#/dvd-profiler"));
  await page.getByRole("button", { name: "Turn on editing…" }).click();
  const dialog = page.getByRole("dialog", { name: "PIN" });
  // The first time, it is chosen and typed twice.
  await expect(dialog.getByLabel(/PIN/).first()).toBeVisible();
  for (const field of await dialog.locator("input").all()) await field.fill("2468");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "DVD Profiler", level: 1 })).toBeVisible();
}

test("updates by itself once a day, and only when a disc changed", async ({ page }) => {
  const pass = async (time: string) => {
    await page.clock.fastForward(time);
    // Enough for the check to finish, which is quick when there is nothing to do.
    await page.waitForTimeout(700);
  };
  await page.clock.install();
  await page.reload();
  // The clock of the test hides that this is only a reload.
  await enter(page);
  await page.getByLabel("Collection").selectOption("Mine");
  await expect(update(page)).toBeEnabled();
  // Never before the person has done it once.
  await pass("25:00:00");
  expect(exported).toHaveLength(0);
  await editAgain(page);
  await update(page).click();
  const result = page.getByRole("region", { name: "Update" });
  await result.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("are in your library now");
  expect(exported).toHaveLength(1);

  // DVD Profiler was only opened, which leaves the discs as they are.
  await pass("25:00:00");
  expect(exported).toHaveLength(1);

  profiles.push(profile("3", "Nobody knows", 2001));
  changedAt = 7;
  isUnused = false;
  await pass("02:00:00");
  isUnused = true;
  isOpen = true;
  await pass("01:00");
  expect(exported).toHaveLength(1);
  isOpen = false;
  await pass("01:00");
  const notice = page.getByText("Updated from DVD Profiler: 1 disc added.");
  await expect(notice).toBeVisible();
  expect(exported).toHaveLength(2);
  expect(JSON.stringify(await list(`${library}/discs`))).toContain("Nobody knows");

  // Something changed that the app does not show, such as a price.
  const stored = JSON.stringify(await list(`${library}/discs`));
  changedAt = 8;
  await pass("02:00:00");
  expect(exported).toHaveLength(2);
  await pass("23:00:00");
  await expect.poll(() => exported.length).toBe(3);
  await editAgain(page);
  await expect(page.getByText("The collection has not changed since.")).toBeVisible();
  expect(JSON.stringify(await list(`${library}/discs`))).toBe(stored);

  await page.getByLabel("Update by itself").uncheck();
  profiles.pop();
  changedAt = 9;
  await pass("49:00:00");
  expect(exported).toHaveLength(3);
});

test("asks before it removes many discs by itself", async ({ page }) => {
  profiles = Array.from({ length: 25 }, (_, n) => profile(`d${n}`, `Nobody knows ${n}`, 2001));
  await page.clock.install();
  await page.reload();
  // The clock of the test hides that this is only a reload.
  await enter(page);
  await page.getByLabel("Collection").selectOption("Mine");
  await update(page).click();
  const result = page.getByRole("region", { name: "Update" });
  await result.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("are in your library now");
  const stored = JSON.stringify(await list(`${library}/discs`));

  profiles = profiles.slice(0, 2);
  changedAt = 6;
  await page.clock.fastForward("25:00:00");
  await expect(page.getByText("23 discs would be removed")).toBeVisible();
  await editAgain(page);
  await expect(result).toContainText("0 added, 0 changed, 23 removed");
  expect(JSON.stringify(await list(`${library}/discs`))).toBe(stored);
  await result.getByRole("button", { name: "Save" }).click();
  await expect(result).toContainText("2 discs from DVD Profiler are in your library now");
});
