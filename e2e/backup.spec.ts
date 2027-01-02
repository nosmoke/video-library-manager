import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { openLibrary, openPage, write } from "./library.ts";
import { sampleIndex } from "../packages/core/src/sample.ts";

const base = { source: "tmdb", createdAt: 1000, updatedAt: 1 };
const lantern = titleSchema.parse({ ...base, kind: "movie", name: "Lantern", year: 1976 });
const compass = titleSchema.parse({
  ...base, kind: "series", name: "Compass", year: 1990, isWeb: true, youtube: { listId: "PLcompass" },
}); // prettier-ignore
const wrong = titleSchema.parse({ ...base, kind: "movie", name: "Wrong", year: 2001 });
const video = (path: string, fields: object = {}) =>
  fileSchema.parse({
    rootId: "root", path, size: 1, modifiedAt: 1, fingerprint: path, addedAt: 1000, updatedAt: 1, ...fields,
  }); // prettier-ignore
const root = { name: "Videos", createdAt: 1, updatedAt: 1, lastScanAt: 1 };
const files = {
  a: video("a.mkv", { titleId: "lantern", type: "movie", identifiedBy: "user" }),
  b: video("b.mkv", { titleId: "compass", type: "episode", season: 1, episode: 1 }),
  c: video("c.mkv"),
};
const titles = { lantern, compass };
const episodes = { episodes: [{ season: 1, episode: 1, name: "North" }], updatedAt: 1 };

let library: string;
const at = (path: string) => `${library}/${path}`;

async function put(
  some: { titles: Record<string, object>; files: Record<string, object> },
  more: Record<string, object> = {},
) {
  const records: Record<string, object> = { ...more };
  for (const [id, one] of Object.entries(some.titles)) records[at(`titles/${id}`)] = one;
  for (const [id, one] of Object.entries(some.files)) records[at(`files/${id}`)] = one;
  const index = sampleIndex({
    titles: new Map(Object.entries(some.titles)) as never,
    files: new Map(Object.entries(some.files)) as never,
  });
  for (const [shard, entries] of index)
    records[at(`index/${shard}`)] = { ...entries, updatedAt: new Date() };
  await write(records);
}

async function openBackupPage(page: Page) {
  await page.goto("/#/backup");
  await expect(page.getByRole("heading", { name: "Backup", exact: true })).toBeVisible();
}

const panel = (page: Page) => page.getByRole("region", { name: "Backup and restore" });

async function makeBackup(page: Page): Promise<Buffer> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Make a backup" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/^video-library-\d{4}-\d\d-\d\d-\d{4}\.json\.gz$/);
  return readFile(await saved.path());
}
async function choose(page: Page, buffer: Buffer) {
  await expect(page.getByRole("button", { name: "Restore from a file" })).toBeEnabled();
  const file = { name: "backup.json.gz", mimeType: "application/gzip", buffer };
  await page.getByLabel("Backup file").setInputFiles(file);
}

const recordOf = async (collection: string, id: string) =>
  JSON.stringify((await list(at(collection))).find(({ name }) => name.endsWith(`/${id}`))?.fields);

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await put(
    { titles, files },
    {
      [at("episodes/compass")]: episodes,
      [at("roots/root")]: root,
      [at("settings/ignored")]: { files: { c: true }, folders: [] },
      [at("discs/0")]: { discs: { d1: "[1]" }, answers: {}, updatedAt: new Date() },
      [at("thumbnails/a")]: { mime: "image/jpeg", width: 1, height: 1, createdAt: 1, image: new Uint8Array(9) },
      [at("profiles/first/items/title_lantern")]: {
        favoriteAt: 5, watched: { main: 6 }, updatedAt: 6, syncedAt: new Date(),
      },
      [at("profiles/first/history/one")]: {
        fileId: "a", titleId: "lantern", watchKey: "main", startedAt: 6, completed: true,
      },
    },
  ); // prettier-ignore
  await openBackupPage(page);
  // The button already works for the empty library from before, until the page has heard of these.
  await expect(panel(page)).toContainText("reads about 6 records");
  await write({
    [at("settings/shared")]: {
      tmdbKey: "SECRETKEY", watchedThreshold: 0.7,
      editingPin: { salt: "a".repeat(32), hash: "b".repeat(64), rounds: 1 },
    },
  }); // prettier-ignore
});

test("saves everything but the secrets, and brings back what was changed", async ({ page }) => {
  const saved = await makeBackup(page);
  await expect(panel(page)).toContainText("The backup is ready. It has 3 videos");
  await expect(page.getByText("Last backup from this device: today")).toBeVisible();
  const text = gunzipSync(saved).toString();
  expect(text).not.toMatch(/SECRETKEY|aaaaaaaa|bbbbbbbb|syncedAt|example\.com/);
  expect(text).toContain("North");

  // Nothing changed since.
  await choose(page, saved);
  await expect(panel(page)).toContainText("already has everything that is in this backup");
  await panel(page).getByRole("button", { name: "Close" }).click();

  // The rest of the day went wrong.
  await put(
    {
      titles: { ...titles, wrong },
      files: {
        a: { ...files.a, titleId: "wrong", identifiedBy: "claude", path: "moved/a.mkv" },
        b: files.b,
        c: { ...files.c, titleId: "wrong", type: "movie" },
        d: video("d.mkv"),
      },
    },
    {
      [at("profiles/first/items/title_lantern")]: {
        favoriteAt: null, watched: {}, updatedAt: 7, syncedAt: new Date(),
      },
      [at("profiles/first/history/two")]: {
        fileId: "b", titleId: "compass", watchKey: "s1e1", startedAt: 8, completed: true,
      },
    },
  ); // prettier-ignore
  await page.reload();
  await choose(page, saved);
  await expect(panel(page)).toContainText("Nothing is changed yet.");
  await expect(panel(page)).toContainText("Videos that get back what they were1 video");
  await expect(panel(page)).toContainText("watched marks put back1 title");
  await expect(panel(page)).not.toContainText("Newer titles removed");
  expect(await recordOf("files", "a")).toContain("wrong");

  await panel(page).getByRole("checkbox").check();
  await expect(panel(page)).toContainText("Videos that get back what they were2 videos");
  await expect(panel(page)).toContainText("Newer titles removed, because no video uses them1");
  await panel(page).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(panel(page)).toContainText("Your library is restored.");

  const a = await recordOf("files", "a");
  expect(a).toContain('"titleId":{"stringValue":"lantern"}');
  expect(a).toContain('"identifiedBy":{"stringValue":"user"}');
  expect(a).toContain("moved/a.mkv");
  expect(await recordOf("files", "c")).toContain('"titleId":{"nullValue":null}');
  expect(await recordOf("files", "d")).toContain("d.mkv");
  expect(await recordOf("titles", "wrong")).toBeUndefined();
  expect(JSON.stringify(await list(at("index")))).not.toContain("Wrong");
  expect(await recordOf("profiles/first/items", "title_lantern")).toContain(
    '"main":{"integerValue":"6"}',
  );
  expect(await list(at("profiles/first/history"))).toHaveLength(2);
  expect(await recordOf("settings", "shared")).toContain("SECRETKEY");

  // Another look finds nothing more to do, and the app shows the result.
  await choose(page, saved);
  await expect(panel(page)).toContainText("already has everything that is in this backup");
  await page.goto("/#/title/lantern");
  await expect(page.getByRole("heading", { name: "Lantern" })).toBeVisible();
});

test("restores into an empty library", async ({ page }) => {
  const saved = await makeBackup(page);
  await clearDatabase();
  await page.goto("about:blank");
  // Another device, which knows nothing of the old library.
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  try {
    await openLibrary(other);
    await openBackupPage(other);
    await choose(other, saved);
    await expect(panel(other)).toContainText("Videos put back in the library3 videos");
    await panel(other).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(panel(other)).toContainText("Your library is restored.");
    expect(await list(at("files"))).toHaveLength(3);
    expect(await recordOf("titles", "lantern")).toContain("Lantern");
    expect(await recordOf("episodes", "compass")).toContain("North");
    expect(await recordOf("roots", "root")).toContain("Videos");
    expect(await recordOf("settings", "ignored")).toContain('"c"');
    expect(JSON.stringify(await list(at("discs")))).toContain("d1");
    // The app fetches this list again, because what YouTube says may not be in a file.
    expect(await recordOf("youtube", "compass")).toContain("PLcompass");
    await choose(other, saved);
    await expect(panel(other)).toContainText("already has everything that is in this backup");
    await openPage(other, "Movies");
    await expect(other.getByText("Lantern").first()).toBeVisible();
  } finally {
    await context.close();
  }
});

test("waits when the day’s share is used up, and refuses other files", async ({ page }) => {
  const saved = await makeBackup(page);
  await choose(page, gzipSync("{}"));
  await expect(panel(page).getByRole("alert")).toContainText("not a backup of this app");
  await choose(page, saved.subarray(0, saved.length - 20));
  await expect(panel(page).getByRole("alert")).toContainText("damaged");

  await put({ titles, files: { ...files, a: { ...files.a, titleId: "compass" } } });
  const use = (writes: number) =>
    page.evaluate((count) => {
      const usage = JSON.parse(localStorage.getItem("vlm.usage")!) as {
        days: Record<string, { writes: number }>;
      };
      for (const day of Object.values(usage.days)) day.writes = count;
      localStorage.setItem("vlm.usage", JSON.stringify(usage));
    }, writes);
  await use(17_999);
  await page.reload();
  await choose(page, saved);
  await expect(panel(page)).toContainText("The rest goes on after the reset");
  await panel(page).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(panel(page)).toContainText("Enough of today’s free Firebase limit is used");
  expect(await recordOf("files", "a")).toContain("compass");
  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Make a backup" })).toBeEnabled();
});
