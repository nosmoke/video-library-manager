import { expect, test } from "@playwright/test";
import versions from "../versions.json" with { type: "json" };
import {
  OWNER,
  clearDatabase,
  list,
  ownerId,
  setFormatVersion,
  signIn,
  writeIndex,
} from "./emulator.ts";
import { sampleLibrary } from "../packages/core/src/sample.ts";
import { fill, openLibrary, openPage } from "./library.ts";

test.beforeEach(clearDatabase);

test("the owner signs in, and an empty database is prepared", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Windows app" })).toHaveAttribute(
    "href",
    "https://github.com/nosmoke/video-library-manager/releases/latest",
  );
  await page.getByRole("button", { name: "Menu, now Home" }).click();
  await expect(page.getByRole("contentinfo")).toHaveText(`Website ${versions.web}`);
  await page.getByRole("button", { name: "Close" }).click();
  const [library, ...others] = await list("libraries");
  expect(others).toEqual([]);
  expect(library?.fields.formatVersion).toEqual({
    integerValue: String(versions.database),
  });
  const uid = library!.name.split("/").at(-1)!;
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await openPage(page, "Settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("the library index is loaded and followed, also by keyboard", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  const uid = await ownerId();
  const video = (id: string) => ({ [id]: JSON.stringify(["root", `${id}.mkv`, 1]) });

  await page.goto("/#/other?show=wall");
  await writeIndex(uid, "00", { ...video("a"), ...video("b"), damaged: "{" });
  await expect(page.getByText("2 videos")).toBeVisible();
  await page.reload();
  await expect(page.getByText("2 videos")).toBeVisible();
  await writeIndex(uid, "01", video("c"));
  await expect(page.getByText("3 videos")).toBeVisible();
  await writeIndex(uid, "00", video("a"));
  await expect(page.getByText("2 videos")).toBeVisible();

  await page.keyboard.press("g");
  await page.keyboard.press("a");
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
});

test("database use is counted", async ({ page }) => {
  const used = () =>
    page.evaluate(() => {
      const { days } = JSON.parse(localStorage.getItem("vlm.usage") ?? '{"days":{}}') as {
        days: Record<string, { reads: number; writes: number; downloadedBytes: number }>;
      };
      return Object.values(days)[0];
    });
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  // The new library, this browser and the first profile.
  await expect.poll(async () => (await used())?.writes).toBe(3);
  const uid = await ownerId();
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);
  // The marks of the profile are read last.
  await page.goto("/#/favorites");
  await expect(page.getByText("0 titles")).toBeVisible();

  const before = (await used())!;
  await page.goto("/#/other?show=wall");
  await writeIndex(uid, "00", { a: JSON.stringify(["root", "a.mkv", 1]) });
  await expect(page.getByText("1 video", { exact: true })).toBeVisible();
  const after = (await used())!;
  expect(after.reads - before.reads).toBe(1);
  expect(after.downloadedBytes - before.downloadedBytes).toBeGreaterThan(50);
});

test("another account is refused and can be changed", async ({ page }) => {
  await signIn(page, "other@example.com");
  await expect(page.getByText("other@example.com cannot open this library")).toBeVisible();
  expect(await list("libraries")).toEqual([]);
  await page.getByRole("button", { name: "Use another account" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("an app older than the database asks for an update and changes nothing", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  const uid = await ownerId();
  await setFormatVersion(uid, versions.database + 1);
  const before = await list("libraries");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Update needed" })).toBeVisible();
  expect(await list("libraries")).toEqual(before);
});

test("About shows versions, credits and release notes", async ({ page }) => {
  await signIn(page, OWNER);
  await openPage(page, "About");
  await expect(page.getByTestId("app-version")).toHaveText(versions.web);
  await expect(page.getByTestId("database-version")).toHaveText(String(versions.database));
  await expect(page.getByText("Guy Harel-Eilam and Claude")).toBeVisible();
  await expect(page.getByRole("heading", { name: versions.web, exact: true })).toBeVisible();
});

test("the website shows no Windows-only features", async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole("button", { name: /^Menu/ }).click();
  const pages =
    "Home,Pick for me,Movies,TV series,Web series,Shorts,Trailers,Music videos,Staged musicals,Stand-up,Home videos,Other,Missing,Discs,Favorites,Wishlist,History,Files,Ignored,Review,YouTube purchases,Backup,Usage,Settings,About".split(
      ",",
    );
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(pages);
  await page.keyboard.press("Escape");
  await page.goto("/#/identification");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await page.goto("/#/this-pc");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByText("This PC")).toHaveCount(0);
});

test("About stays as it is when the library opens", async ({ page }) => {
  await page.goto("/#/about");
  await page.getByRole("button", { name: /^Menu/ }).click();
  await expect(page.getByRole("link", { name: "Usage" })).toBeVisible();
  // There is no PIN without a library.
  await expect(page.getByRole("button", { name: "Turn on editing…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "About", exact: true }).evaluate((heading) => {
    heading.dataset["sameElement"] = "yes";
  });
  await page.evaluate(
    (address) =>
      (window as unknown as { signInForTest(a: string): Promise<unknown> }).signInForTest(address),
    OWNER,
  );
  await expect(page.getByTestId("database-version")).toHaveText(String(versions.database));
  await expect(page.getByRole("heading", { name: "About", exact: true })).toHaveAttribute(
    "data-same-element",
    "yes",
  );
});

test("the layout fits the screen", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  await openPage(page, "About");
  await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible();
  const viewport = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);

  await page.getByRole("button", { name: /^Menu/ }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  expect(await menu.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
  expect(await menu.evaluate((element) => element.scrollWidth)).toBe(viewport.width);
  for (const target of await menu.getByRole("link").all())
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(isMobile ? 44 : 36);
});

test("every page of a phone has a way back, also while searching", async ({ page, isMobile }) => {
  test.skip(!isMobile, "tested at phone size");
  await fill(await openLibrary(page), sampleLibrary(200));
  await page.goto("/#/home");
  await expect(page.locator(".front-row")).toBeVisible();
  const back = page.getByRole("button", { name: "Back", exact: true });
  const menu = page.getByRole("button", { name: /^Menu/ });
  for (const address of ["movies", "movies?show=wall", "movies?genre=Drama", "settings"]) {
    await page.goto(`/#/${address}`);
    await expect(back).toBeInViewport({ ratio: 1 });
    await expect(menu).toBeInViewport({ ratio: 1 });
  }

  await page.goto("/#/movies");
  const box = page.getByRole("searchbox");
  await box.tap();
  await box.fill("a");
  await expect(page.getByRole("heading", { level: 1, name: "Search" })).toBeVisible();
  await expect(menu).toBeInViewport({ ratio: 1 });
  const clear = page.getByRole("button", { name: "Clear the search" });
  await clear.tap();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  // An empty box is left with the same button.
  await clear.tap();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await box.fill("a");
  await back.tap();
  await expect(page.locator(".front-row")).toBeVisible();
  await expect(box).toHaveValue("");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(page.viewportSize()!.width);
});

test("the browser's own print, save and right-click menu stay on the website", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1").first()).toBeAttached();
  const taken = await page.evaluate(() =>
    [
      new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true }),
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }),
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    ].map((event) => !document.body.dispatchEvent(event)),
  );
  expect(taken).toEqual([false, false, false]);
});

test("the website is silent until the click is turned on", async ({ page }) => {
  await openLibrary(page);
  await page.goto("/#/settings");
  const setting = page.getByRole("checkbox", { name: /^Click softly/ });
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.reload();
  await expect(setting).toBeChecked();
});
