import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, enter, signIn } from "./emulator.ts";
import { openPage } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** What the interface asks of the window. windows.spec.ts has the real window. */
let asked: boolean[];
let refuses: boolean;
let startsWithWindows: boolean;
let has24Hours: boolean;

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  asked = [];
  refuses = false;
  startsWithWindows = false;
  has24Hours = true;
  await standInForNative(page, () => null, {
    "plugin:window|set_fullscreen": ({ value }: { value: boolean }) => {
      if (refuses) throw new Error("Refused");
      asked.push(value);
    },
    has_24_hour_clock: () => has24Hours,
    starts_with_windows: () => startsWithWindows,
    set_starts_with_windows: ({ on }: { on: boolean }) => void (startsWithWindows = on),
  });
});

const button = (page: Page, name: string) =>
  page.getByRole("banner").getByRole("button", { name, exact: true });

test("the app starts in full screen, and there is always a way out", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(button(page, "Leave full screen")).toBeVisible();
  expect(asked.every(Boolean)).toBe(true);

  // It stays in a narrow window, and in the menu.
  await page.setViewportSize({ width: 480, height: 700 });
  await expect(button(page, "Leave full screen")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("m");
  await page.getByRole("dialog").getByRole("button", { name: "Leave full screen" }).click();
  await expect.poll(() => asked.at(-1)).toBe(false);
  // Loading the page again is not a start.
  await page.reload();
  await page.setViewportSize({ width: 1280, height: 700 });
  await expect(button(page, "Full screen")).toBeVisible();
  expect(asked.at(-1)).toBe(false);
});

test("the settings decide how the app starts", async ({ page }) => {
  await signIn(page, OWNER);
  await openPage(page, "Settings");
  const fullScreen = page.getByRole("checkbox", { name: "Start in full screen" });
  const withWindows = page.getByRole("checkbox", { name: "Start when I sign in to Windows" });
  await expect(fullScreen).toBeChecked();
  await expect(withWindows).toBeEnabled();
  await expect(withWindows).not.toBeChecked();
  await withWindows.click();
  await expect(withWindows).toBeChecked();
  expect(startsWithWindows).toBe(true);
  // Turned off in Task Manager in the meantime.
  startsWithWindows = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(withWindows).not.toBeChecked();

  await fullScreen.click();
  await expect(fullScreen).not.toBeChecked();
  // The open window stays, and only the next start differs.
  expect(asked.at(-1)).toBe(true);
  await page.evaluate(() => sessionStorage.removeItem("vlm.fullScreen"));
  await page.reload();
  await expect(button(page, "Full screen")).toBeVisible();
  expect(asked.at(-1)).toBe(false);
});

test("F11 works everywhere, also before signing in and in a dialog", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("contentinfo").getByRole("button", { name: "Leave full screen" }),
  ).toBeVisible();
  await page.keyboard.press("F11");
  await expect.poll(() => asked.at(-1)).toBe(false);
  await signIn(page, OWNER);
  await expect(button(page, "Full screen")).toBeVisible();
  await page.keyboard.press("m");
  await expect(page.getByRole("dialog")).toBeVisible();
  // Other keys stay with the dialog.
  await page.keyboard.press("t");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
  await page.keyboard.press("F11");
  await expect.poll(() => asked.at(-1)).toBe(true);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a window that refuses stays as it is", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(button(page, "Leave full screen")).toBeVisible();
  refuses = true;
  await button(page, "Leave full screen").click();
  await expect(page.getByText("Full screen could not be turned off.")).toBeVisible();
  await expect(button(page, "Leave full screen")).toBeVisible();
});

test("a clock in the middle of the top bar tells the time in full screen", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 0, 5, 21, 4, 50) });
  await signIn(page, OWNER);
  const clock = page.getByRole("banner").getByRole("time");
  await expect(clock).toHaveText("21:04");
  await page.clock.runFor(11_000);
  await expect(clock).toHaveText("21:05");

  for (const width of [1920, 1280, 960]) {
    await page.setViewportSize({ width, height: 700 });
    const box = (await clock.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - width / 2), `at ${width}`).toBeLessThan(12);
  }
  // Nothing in the bar lies over anything else, also with the longest buttons.
  await openPage(page, "Music videos");
  await page.setViewportSize({ width: 960, height: 700 });
  const boxes = await page
    .getByRole("banner")
    .locator("button:visible, time, form")
    .evaluateAll((all) =>
      all
        .filter((one) => !one.parentElement!.closest("form"))
        .map((one) => one.getBoundingClientRect())
        .map(({ left, right }) => [left, right] as const)
        .toSorted((a, b) => a[0] - b[0]),
    );
  for (const [index, [left]] of boxes.entries())
    if (index > 0) expect(left).toBeGreaterThanOrEqual(boxes[index - 1]![1]);
  expect(boxes.at(-1)![1]).toBeLessThanOrEqual(960);
  await page.setViewportSize({ width: 600, height: 700 });
  await expect(clock).toBeHidden();

  has24Hours = false;
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.reload();
  // The clock of the test hides that this is only a reload.
  await enter(page);
  await expect(clock).toHaveText("9:05 PM");
  // The taskbar has the time otherwise.
  await button(page, "Leave full screen").click();
  await expect(clock).toHaveCount(0);
});
