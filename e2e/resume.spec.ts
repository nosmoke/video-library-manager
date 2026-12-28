import { expect, test, type Page } from "@playwright/test";
import { clearDatabase, list } from "./emulator.ts";
import { openLibrary, write } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** Goes on with what was stopped in the middle, in the Windows app's interface without a player. */
const HOUR = 3600;
const video = (path: string, title: string, type: number, episode: number | null = null) =>
  JSON.stringify(["root", path, 1, title, type, null, episode && 1, episode]);

let played: { file: string; start: number | null }[];
let report: object;

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  played = [];
  report = {
    openSeconds: 900, handedOver: false, playedSeconds: 800, furthestSeconds: 2590, stoppedSeconds: 2590.4, durationSeconds: 2 * HOUR,
  }; // prettier-ignore
  await standInForNative(page, () => null, {
    play_video: ({ file, start }: { file: string; start: number | null }) =>
      played.push({ file, start }),
    playback_report: () => report,
    playback_saved: () => null,
  });
  await page.addInitScript(() =>
    localStorage.setItem(
      "vlm.localSettings",
      JSON.stringify({ rootLocations: { root: "/videos" } }),
    ),
  );
});

const go = (page: Page, id: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), id);

const tab = (page: Page, name: string) => page.getByRole("tab", { name });

test("a video that was stopped is resumed, and Home has it apart from the next episodes", async ({
  page,
}) => {
  const library = await openLibrary(page);
  await write({
    [`${library}/index/00`]: {
      titles: {
        movie: JSON.stringify([0, "Example Movie"]),
        one: JSON.stringify([1, "First Series"]),
        two: JSON.stringify([1, "Second Series"]),
      },
      files: {
        m: video("m.mkv", "movie", 0),
        ...Object.fromEntries(
          ["one", "two"].flatMap((title) =>
            [1, 2, 4].map((n) => [`${title}${n}`, video(`${title}${n}.mkv`, title, 1, n)]),
          ),
        ),
      },
      updatedAt: new Date(),
    },
    [`${library}/profiles/first/items/title_one`]: {
      watched: { s1e1: 1, s1e2: 2 },
      updatedAt: 1,
      syncedAt: new Date(),
    },
    [`${library}/profiles/first/items/title_two`]: {
      watched: { s1e1: 3 },
      updatedAt: 1,
      syncedAt: new Date(),
    },
  });

  await go(page, "title/movie");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume from 43:10" })).toBeVisible();
  expect(played).toEqual([{ file: "/videos\\m.mkv", start: null }]);
  await go(page, "title/two");
  await page.getByRole("button", { name: "Play next: S1 E2" }).click();
  await expect(page.getByRole("button", { name: "Resume S1 E2 from 43:10" })).toBeVisible();

  // The third episode is not here, so the fourth is next.
  await go(page, "home");
  await tab(page, "Continue watching").click();
  await expect(tab(page, "Continue watching")).toContainText("1 of 1");
  await expect(page.locator(".front-row h2")).toHaveText("First Series");
  await expect(page.getByRole("button", { name: "Play next: S1 E4" })).toBeVisible();
  await tab(page, "Resume watching").click();
  await expect(tab(page, "Resume watching")).toContainText("1 of 2");
  await expect(page.locator(".front-row h2")).toHaveText("Second Series");
  await expect(page.getByText("Stopped at 43:10 of 2:00:00")).toBeVisible();
  await page.getByRole("button", { name: "Resume S1 E2 from 43:10" }).click();
  await expect.poll(() => played.at(-1)).toEqual({ file: "/videos\\two2.mkv", start: 2590 });

  await go(page, "title/two");
  const beginning = page.getByRole("button", { name: "Play from the beginning", exact: true });
  await expect(beginning).toHaveAttribute("title", "Play from the beginning (Shift+P)");
  await page.keyboard.press("Shift+P");
  await expect.poll(() => played.at(-1)).toEqual({ file: "/videos\\two2.mkv", start: 0 });
  await page.keyboard.press("p");
  await expect.poll(() => played.at(-1)).toEqual({ file: "/videos\\two2.mkv", start: 2590 });
  // The viewing takes the report below if it has not ended yet.
  const ended = async () =>
    (await list(`${library}/profiles/first/history`)).filter(
      ({ fields }) => JSON.stringify(fields.watchedSeconds) !== '{"integerValue":"0"}',
    ).length;
  await expect.poll(ended).toBe(5);

  // To the end this time.
  report = { ...report, furthestSeconds: 7000, stoppedSeconds: 7000 };
  await go(page, "title/movie");
  await page.getByRole("button", { name: "Play from the beginning" }).click();
  await expect(page.getByText("Marked Example Movie as watched")).toBeVisible();
  expect(played.at(-1)).toEqual({ file: "/videos\\m.mkv", start: 0 });
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  await go(page, "title/two");
  await page.getByRole("button", { name: "Remove from Resume watching" }).click();
  await expect(page.getByRole("button", { name: "Play next: S1 E2" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Resume S1 E2 from 43:10" })).toBeVisible();
  expect(await list(`${library}/profiles/first/history`)).toHaveLength(6);
});

test("a video that is watched together is in both histories, and both can resume it", async ({
  page,
}) => {
  const library = await openLibrary(page);
  await write({
    [`${library}/index/00`]: {
      titles: { movie: JSON.stringify([0, "Example Movie"]) },
      files: { m: video("m.mkv", "movie", 0) },
      updatedAt: new Date(),
    },
    [`${library}/profiles/ben`]: {
      name: "Ben", color: "#e0678f", createdAt: Date.now() + 1000, updatedAt: 1,
    },
  }); // prettier-ignore
  await go(page, "title/movie");
  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Watch together with Ben" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByText("in your player for you and Ben")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume from 43:10" })).toBeVisible();

  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Ben", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume from 43:10" })).toBeVisible();
  const seconds = async (profile: string) =>
    (await list(`${library}/profiles/${profile}/history`)).map(
      ({ fields }) => fields.watchedSeconds,
    );
  await expect.poll(() => seconds("ben")).toEqual([{ integerValue: "800" }]);
  expect(await seconds("first")).toEqual([{ integerValue: "800" }]);
});

test("a profile stays logged in while the player is open, however long", async ({ page }) => {
  let close = () => {};
  const result = report;
  report = new Promise<object>((resolve) => (close = () => resolve(result)));
  await page.clock.install();
  const library = await openLibrary(page);
  await write({
    [`${library}/index/00`]: {
      titles: { movie: JSON.stringify([0, "Example Movie"]) },
      files: { m: video("m.mkv", "movie", 0) },
      updatedAt: new Date(),
    },
  });
  await go(page, "title/movie");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => played.length).toBe(1);
  await page.clock.fastForward("05:00:00");
  await expect(page.locator(".who")).toHaveCount(0);

  close();
  await expect(page.getByRole("button", { name: "Resume from 43:10" })).toBeVisible();
  await page.clock.fastForward("01:55:00");
  await expect(page.locator(".who")).toHaveCount(0);
  await page.clock.fastForward("00:06:00");
  await expect(page.locator(".who")).toBeVisible();
});
