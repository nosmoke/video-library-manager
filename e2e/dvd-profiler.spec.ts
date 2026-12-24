import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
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

const collections = [
  { name: "Mine", folder: "C:\\Discs\\Mine\\", changedAt: 5 },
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
  await clearDatabase();
  await standInForNative(page, () => null, {
    find_dvd_profiler: () => ({ isInstalled: true, collections }),
    export_dvd_profiler: ({ folder }: { folder: string }) => {
      if (problem) throw new Error(problem);
      exported.push(folder);
      return xml();
    },
    pick_dvd_export: xml,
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
