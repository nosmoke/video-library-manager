import { expect, test, type Browser, type Page } from "@playwright/test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWNER, clearDatabase, list, ownerId, signIn } from "./emulator.ts";
import { openPage } from "./library.ts";
import { putVideos, standInForNative } from "./native-stand-in.ts";

/** Two PCs with the same database. The second one reaches the folder elsewhere. */
let disk: string;
const movies = () => join(disk, "D", "Movies");

test.beforeEach(async () => {
  await clearDatabase();
  disk = await mkdtemp(join(tmpdir(), "vlm-"));
});
test.afterEach(() => rm(disk, { recursive: true, force: true }));

async function openPc(
  browser: Browser,
  name: string,
  pc: { drives?: string[]; readOnly?: boolean; shares?: Record<string, string> },
) {
  const page = await (await browser.newContext()).newPage();
  let next: string | null = null;
  await standInForNative(page, () => next, {}, { name, ...pc });
  await page.clock.install();
  await signIn(page, OWNER);
  await openPage(page, "This PC");
  await expect(page.getByTestId("computer-name")).toHaveText(name);
  const add = async (folder: string) => {
    next = folder;
    await page.getByRole("button", { name: "Add a folder…" }).click();
    await expect(page.getByText(folder, { exact: true })).toBeVisible();
  };
  return { page, add };
}

const finished = (page: Page, result: string) =>
  expect(page.getByText(`Scan finished: ${result}`)).toBeVisible({ timeout: 20_000 });
const scan = (page: Page) => page.getByRole("button", { name: "Scan now" }).click();
const files = async () => (await list(`libraries/${await ownerId()}/files`)).length;

test("a second PC finds the folder by itself, and follows changes", async ({ browser }) => {
  await putVideos(movies(), ["Up.mkv", "Alien/Alien.mkv"]);
  const first = await openPc(browser, "FIRST", {});
  await first.add(movies());
  await scan(first.page);
  await finished(first.page, "2 new.");

  // The same folder through a share: another path, and not writable.
  const share = join(disk, "share");
  await cp(movies(), join(share, "Movies"), { recursive: true, preserveTimestamps: true });
  const second = await openPc(browser, "SECOND", { drives: [share], readOnly: true });
  await expect(second.page.getByText("Found “Movies” on this PC at")).toBeVisible();
  await expect(second.page.getByText("2 videos · scanned today at")).toBeVisible();
  await scan(second.page);
  await finished(second.page, "no changes.");
  expect(await files()).toBe(2);

  // Seven hours later one of them scans by itself, and the other one hears of it.
  await putVideos(join(share, "Movies"), ["New.mkv"]);
  await second.page.clock.fastForward("07:00:00");
  await expect(first.page.getByText("3 videos")).toBeVisible({ timeout: 20_000 });
  // Nobody used it for so long that the profile was logged out, which stops no scan.
  await expect(second.page.getByRole("heading", { name: "Who is watching?" })).toBeVisible();
  expect(await files()).toBe(3);
  await first.page.context().close();
  await second.page.context().close();
});

test("a folder without a marker is recognised by its videos", async ({ browser }) => {
  const names = Array.from({ length: 12 }, (_, n) => `Show ${n}/S01E01.mkv`);
  await putVideos(movies(), names);
  const first = await openPc(browser, "FIRST", { readOnly: true });
  await first.add(movies());
  await scan(first.page);
  await finished(first.page, "12 new.");

  const second = await openPc(browser, "SECOND", { drives: [join(disk, "D")] });
  await expect(second.page.getByText("looks like your library folder")).toBeVisible();
  await second.page.getByRole("button", { name: "Use it on this PC" }).click();
  await scan(second.page);
  await finished(second.page, "no changes.");
  expect(await list(`libraries/${await ownerId()}/roots`)).toHaveLength(1);
  await first.page.context().close();
  await second.page.context().close();
});

test("two PCs scan at once, and one takes the folder out of the library", async ({ browser }) => {
  await putVideos(
    movies(),
    Array.from({ length: 200 }, (_, n) => `Video ${n}.mkv`),
  );
  const first = await openPc(browser, "FIRST", {});
  await first.add(movies());
  await expect.poll(async () => (await list(`libraries/${await ownerId()}/roots`)).length).toBe(1);
  const second = await openPc(browser, "SECOND", { drives: [join(disk, "D")] });
  await expect(second.page.getByText("Found “Movies” on this PC at")).toBeVisible();

  await Promise.all([scan(first.page), scan(second.page)]);
  const result = async (page: Page) => {
    const text = page.getByText("Scan finished:");
    await expect(text).toBeVisible({ timeout: 20_000 });
    return Number(/(\d+) new/.exec((await text.textContent())!)?.[1] ?? 0);
  };
  expect((await result(first.page)) + (await result(second.page))).toBe(200);
  expect(await files()).toBe(200);

  await expect(first.page.getByText("200 videos ·")).toBeVisible();
  await first.page.getByRole("button", { name: /^Remove/ }).click();
  await first.page.getByRole("button", { name: "Take its 200 videos out of the library" }).click();
  await expect.poll(async () => (await list(`libraries/${await ownerId()}/roots`)).length).toBe(0);
  // The second PC hears of it a moment later.
  await expect(second.page.getByText("0 videos · not completely scanned yet")).toBeVisible();
  await scan(second.page);
  await expect(second.page.getByText("It was taken out of the library")).toBeVisible();
  expect(await files()).toBe(0);
  await first.page.context().close();
  await second.page.context().close();
});

test("folders are linked by hand, one by one and all from one share", async ({ browser }) => {
  const videos = join(disk, "D", "Videos");
  await putVideos(videos, ["Movies/Up.mkv", "Short Films/a.mkv", "Kids/Shows/b.mkv"]);
  const first = await openPc(browser, "FIRST", {});
  for (const name of ["Movies", "Short Films", "Kids/Shows"]) await first.add(join(videos, name));
  await scan(first.page);
  await finished(first.page, "3 new.");

  const { page } = await openPc(browser, "SECOND", { shares: { "\\\\PC\\Videos": videos } });
  await expect(page.getByText("None were found")).toBeVisible();
  await page.getByRole("button", { name: "Link Movies" }).click();
  const place = page.getByLabel("Network share, drive or folder");
  await place.fill("\\\\PC\\Videos\\Short Films");
  await page.keyboard.press("Enter");
  await expect(page.getByText("This is your library folder “Short Films”")).toBeVisible();
  await place.fill("\\\\PC\\Videos\\Movies");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("\\\\PC\\Videos\\Movies", { exact: true })).toBeVisible();

  await rm(join(videos, "Kids"), { recursive: true });
  await page.getByRole("button", { name: "Link all from one folder…" }).click();
  await place.fill("\\\\PC\\Videos");
  await page.getByRole("button", { name: "Link them" }).click();
  await expect(page.getByText("1 of 2 folders linked.")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("not found")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Link Shows" })).toBeVisible();
  await scan(page);
  await finished(page, "no changes.");
  await first.page.context().close();
  await page.context().close();
});
