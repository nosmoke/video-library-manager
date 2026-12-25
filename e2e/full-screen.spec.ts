import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, signIn } from "./emulator.ts";
import { openPage } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** What the interface asks of the window. windows.spec.ts has the real window. */
let asked: boolean[];
let refuses: boolean;
let startsWithWindows: boolean;

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  asked = [];
  refuses = false;
  startsWithWindows = false;
  await standInForNative(page, () => null, {
    "plugin:window|set_fullscreen": ({ value }: { value: boolean }) => {
      if (refuses) throw new Error("Refused");
      asked.push(value);
    },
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
