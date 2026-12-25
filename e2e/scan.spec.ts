import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWNER, clearDatabase, list, ownerId, signIn } from "./emulator.ts";
import { openPage } from "./library.ts";
import { putVideos, standInForNative } from "./native-stand-in.ts";

let folder: string;
let listsDiscs = true;

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  folder = await mkdtemp(join(tmpdir(), "vlm-"));
  listsDiscs = true;
  await standInForNative(
    page,
    () => folder,
    { find_player: findPlayer },
    { listsDiscs: () => listsDiscs },
  );
});
test.afterEach(() => rm(folder, { recursive: true, force: true }));

const findPlayer = ({ preset }: { preset: string }) => `C:\\${preset}.exe`;

const main = (page: Page) => page.getByRole("main");

async function openThisPc(page: Page) {
  await signIn(page, OWNER);
  await openPage(page, "This PC");
  await expect(page.getByTestId("computer-name")).toHaveText("TEST-PC");
}

async function scan(page: Page, result: string) {
  await page.getByRole("button", { name: "Scan now" }).click();
  await expect(main(page).getByText(`Scan finished: ${result}`)).toBeVisible({ timeout: 20_000 });
}

/** What the emulator itself saw being written. Its own interface shows the same list. */
function watchWrites() {
  const socket = new WebSocket("ws://127.0.0.1:9150/requests");
  /** One write is checked both as a create and as an update, at the same moment. */
  const writes = new Set<string>();
  let ready = false;
  socket.addEventListener("message", ({ data }) => {
    ready = true; // the first message lists earlier requests
    const { outcome, rulesContext } = JSON.parse(String(data)) as {
      outcome?: string;
      rulesContext?: { method: string; path: string; time: string };
    };
    if (outcome === "allow" && /^(create|update|delete)$/.test(rulesContext!.method))
      writes.add(`${rulesContext!.time} ${rulesContext!.path}`);
  });
  return { writes, isReady: () => ready, close: () => socket.close() };
}

const counted = (page: Page) =>
  page.evaluate(() => {
    const { days } = JSON.parse(localStorage.getItem("vlm.usage")!) as {
      days: Record<string, { reads: number; writes: number; deletes: number }>;
    };
    return Object.values(days)[0]!;
  });

async function setUsedWrites(page: Page, writes: number) {
  await page.evaluate((amount) => {
    const saved = JSON.parse(localStorage.getItem("vlm.usage")!) as {
      days: Record<string, { writes: number }>;
    };
    for (const day of Object.values(saved.days)) day.writes = amount;
    localStorage.setItem("vlm.usage", JSON.stringify(saved));
  }, writes);
  await page.reload();
}

test("folders are added and scanned, and changes are followed", async ({ page }) => {
  await putVideos(folder, ["Movies/Up (2009).mkv", "סרטים/הסרט שלי.mkv", "Series/S01E01.mp4"]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await expect(page.getByText("not completely scanned yet")).toBeVisible();
  await scan(page, "3 new.");
  await expect(page.getByText("3 videos · scanned today at")).toBeVisible();

  const uid = await ownerId();
  expect(await list(`libraries/${uid}/files`)).toHaveLength(3);
  await openPage(page, "Files");
  const rows = page.getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: "הסרט שלי.mkv" })).toContainText("1:02:05");
  await expect(rows.filter({ hasText: "S01E01.mp4" })).toContainText(
    "Audio: English 5.1 · No subtitles",
  );
  await page.getByRole("searchbox", { name: "Search files" }).fill("up mov");
  await expect(rows).toHaveCount(2);

  await rename(join(folder, "Movies"), join(folder, "Films"));
  await rm(join(folder, "Series"), { recursive: true });
  await putVideos(folder, ["New.mkv"]);
  await openPage(page, "This PC");
  await scan(page, "1 new, 1 moved, 1 missing.");
  expect(await list(`libraries/${uid}/files`)).toHaveLength(4);
  await openPage(page, "Files");
  await page.getByLabel("Only missing").check();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText("S01E01.mp4");

  // By keyboard, and after a restart.
  await page.reload();
  await openPage(page, "This PC");
  await expect(page.getByText("4 videos")).toBeVisible();
  await page.keyboard.press("F5");
  await expect(page.getByText("Scan finished: no changes.")).toBeVisible();
});

test("music files come in only with surround sound", async ({ page }) => {
  await putVideos(folder, ["Up.mkv", "Ada Reed/Snow Atmos.m4a", "Ada Reed/Rain.m4a"]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "2 new.");
  expect(await list(`libraries/${await ownerId()}/files`)).toHaveLength(2);
  await openPage(page, "Files");
  await expect(page.getByRole("row").filter({ hasText: "Snow Atmos.m4a" })).toContainText(
    "English 5.1 Atmos",
  );
  await openPage(page, "This PC");
  await scan(page, "no changes.");
});

test("subtitle files are found, and followed when they change", async ({ page }) => {
  await putVideos(folder, ["Up.mkv", "Subs/2_Hebrew.srt"]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "1 new.");
  await openPage(page, "Files");
  await expect(page.getByText("Audio: English 5.1 · Subtitles: Hebrew")).toBeVisible();

  await rm(join(folder, "Subs"), { recursive: true });
  await putVideos(folder, ["Up.en.srt"]);
  await openPage(page, "This PC");
  await scan(page, "1 with new audio or subtitle details.");
  await openPage(page, "Files");
  await expect(page.getByText("Audio: English 5.1 · Subtitles: English")).toBeVisible();
  const [file] = await list(`libraries/${await ownerId()}/files`);
  expect(JSON.stringify(file!.fields.subtitles)).toContain("Up.en.srt");
});

test("the media player of this PC is chosen in Settings", async ({ page }) => {
  await openThisPc(page);
  await expect(page.getByText("Media player")).toHaveCount(0);

  await openPage(page, "Settings");
  await expect(page.getByText("Each PC has its own player.")).toBeVisible();
  const path = page.getByTestId("player-path");
  await expect(path).toHaveText("Found at C:\\mpc.exe");
  await page.getByText("Extra options for the player").click();
  const options = page.getByLabel(/^One option on each line/);
  await expect(options).toHaveValue("/fullscreen\n/close");
  await options.fill("/close");
  await options.blur();
  await page.reload();
  await openPage(page, "Settings");
  const player = page.getByRole("combobox", { name: "Player" });
  await expect(player).toHaveValue("mpc");
  await expect(options).toHaveValue("/close");
  // Deleted for good.
  await page.getByText("Extra options for the player").click();
  await options.fill("");
  await options.blur();
  await page.reload();
  await openPage(page, "Settings");
  await expect(player).toHaveValue("mpc");
  await expect(options).toHaveValue("");

  await player.selectOption("vlc");
  await expect(path).toHaveText("Found at C:\\vlc.exe");
  await expect(options).toHaveValue("--fullscreen\n--play-and-exit");
  await player.selectOption("gom");
  await expect(options).toHaveValue("");
  await expect(page.getByText("The app knows no option of GOM Player")).toBeVisible();
});

test("the usage counts match what the database received", async ({ page }) => {
  await putVideos(
    folder,
    Array.from({ length: 900 }, (_, n) => `Folder ${n % 7}/Video ${n}.mkv`),
  );
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  const uid = await ownerId();
  await expect.poll(async () => (await list(`libraries/${uid}/roots`)).length).toBe(1);
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);

  const database = watchWrites();
  await expect.poll(database.isReady).toBe(true);
  const before = await counted(page);
  await scan(page, "900 new.");
  const after = await counted(page);
  await expect.poll(() => database.writes.size).toBe(after.writes - before.writes);
  database.close();
  // Three batches: each index record is written once or twice, not once for every file.
  expect(database.writes.size).toBeLessThan(900 + 40);
  // Each index record is read again before it is changed, and this device hears about the change.
  expect(after.reads - before.reads).toBeLessThan(80);

  await openPage(page, "Usage");
  const writes = (after.writes / 20_000) * 100;
  await expect(page.getByRole("meter", { name: "Database writes" })).toHaveAttribute(
    "aria-valuenow",
    String(Math.round(writes)),
  );
});

test("a scan pauses at 90% of the daily writes", async ({ page }) => {
  await putVideos(
    folder,
    Array.from({ length: 300 }, (_, n) => `Video ${n}.mkv`),
  );
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await expect(page.getByText("not completely scanned yet")).toBeVisible();
  // The page is loaded again below, which would cut off a write that is still being sent.
  const uid = await ownerId();
  await expect.poll(async () => (await list(`libraries/${uid}/roots`)).length).toBe(1);
  await setUsedWrites(page, 17_800);

  await page.getByRole("button", { name: "Scan now" }).click();
  await expect(page.getByText(/Paused to stay within .* [\d,]+ videos are left/)).toBeVisible();
  const saved = (await list(`libraries/${await ownerId()}/files`)).length;
  expect(saved).toBeGreaterThan(100);
  expect(saved).toBeLessThan(200);
  await page.reload();
  await expect(page.getByText("Paused to stay within")).toBeVisible();
});

test("a folder is kept when the app closes right after adding it", async ({ page }) => {
  await putVideos(folder, ["Up.mkv"]);
  await openThisPc(page);
  // Closes the app at the very moment that it remembers where the folder is.
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      save.call(this, key, value);
      const { rootLocations = {} } = JSON.parse(value) as { rootLocations?: object };
      if (Object.keys(rootLocations).length > 0) location.reload();
    };
  });
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await page.waitForEvent("load");
  await scan(page, "1 new.");
});

test("a used-up limit is explained on every page", async ({ page }) => {
  await openThisPc(page);
  await setUsedWrites(page, 20_000);
  await expect(page.getByRole("alert")).toContainText("limit for database writes is used up");
});

test("a folder can be taken out of the library", async ({ page }) => {
  await putVideos(folder, ["a.mkv", "b.mkv"]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "2 new.");
  // Adding it twice is refused.
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await expect(page.getByRole("alert")).toContainText("in your library already");

  await page.getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("button", { name: "Take its 2 videos out of the library" }).click();
  const uid = await ownerId();
  await expect.poll(async () => (await list(`libraries/${uid}/roots`)).length).toBe(0);
  expect(await list(`libraries/${uid}/files`)).toEqual([]);
  await openPage(page, "Home");
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
});

test("the files of a DVD that were separate videos become one", async ({ page }) => {
  listsDiscs = false;
  await putVideos(folder, [
    "First film.mkv",
    "Second film/VIDEO_TS/VTS_01_1.VOB",
    "Second film/VIDEO_TS/VTS_01_2.VOB",
  ]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "3 new.");

  listsDiscs = true;
  await scan(page, "1 new, 2 files joined into discs.");
  const uid = await ownerId();
  await expect.poll(async () => (await list(`libraries/${uid}/files`)).length).toBe(2);
  await openPage(page, "Files");
  const row = page.getByRole("row", { name: /Second film/ });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("DVD");
  await expect(page.getByRole("row", { name: /VTS_01/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Missing/ })).toHaveCount(0);
});

test("ignored videos and folders stay ignored after moves, renames and new files", async ({
  page,
}) => {
  await putVideos(folder, ["Raw/a.mkv", "Raw/b.mkv", "Movies/junk.mkv", "Movies/good.mkv"]);
  await openThisPc(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "4 new.");
  const rows = page.locator("main .files tbody tr");
  await page.goto("/#/files");
  await page.getByRole("checkbox", { name: "Choose junk.mkv" }).check();
  await page.getByRole("button", { name: "Ignore", exact: true }).click();
  await rows.filter({ hasText: "a.mkv" }).getByRole("link", { name: "Raw" }).click();
  await page.getByRole("button", { name: "Ignore this folder" }).click();

  await putVideos(folder, ["Raw/new.mkv"]);
  await rename(join(folder, "Movies/junk.mkv"), join(folder, "Movies/renamed.mkv"));
  await page.goto("/#/this-pc");
  await page.getByRole("button", { name: "Scan now" }).click();
  await expect(main(page).getByText("Scan finished: 1 new, 1 moved")).toBeVisible();
  await page.goto("/#/files");
  await expect(rows).toHaveCount(1);
  const marks = async () => {
    const all = await list(`libraries/${await ownerId()}/settings`);
    const map = all.find(({ name }) => name.endsWith("/ignored"))?.fields.files as
      { mapValue: { fields: object } } | undefined;
    return Object.keys(map?.mapValue.fields ?? {}).length;
  };
  // The new one gets a mark of its own, so that it stays ignored when its folder is renamed.
  await expect.poll(marks, { timeout: 15_000 }).toBe(4);

  await rename(join(folder, "Raw"), join(folder, "Footage"));
  await page.goto("/#/this-pc");
  await page.getByRole("button", { name: "Scan now" }).click();
  await expect(main(page).getByText("Scan finished: 3 moved")).toBeVisible();
  await page.goto("/#/files");
  await expect(rows).toHaveCount(1);
  await page.goto("/#/ignored");
  await expect(rows).toHaveCount(4);
});
