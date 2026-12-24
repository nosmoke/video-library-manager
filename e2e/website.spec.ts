import { type Page, expect, test } from "@playwright/test";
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

test.beforeEach(clearDatabase);

/** On a phone, pages that do not fit in the bar are under More. */
async function openPage(page: Page, name: string, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name }).click();
}

test("the owner signs in, and an empty database is prepared", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveText(
    `Website ${versions.web}Database ${versions.database}`,
  );
  const [library, ...others] = await list("libraries");
  expect(others).toEqual([]);
  expect(library?.fields.formatVersion).toEqual({
    integerValue: String(versions.database),
  });
  const uid = library!.name.split("/").at(-1)!;
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await openPage(page, "Settings", isMobile);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("the library index is loaded and followed, also by keyboard", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  const uid = await ownerId();
  const video = (id: string) => ({ [id]: JSON.stringify(["root", `${id}.mkv`, 1]) });

  await page.goto("/#/other");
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
  await page.goto("/#/other");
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

test("About shows versions, credits and release notes", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  await openPage(page, "About", isMobile);
  await expect(page.getByTestId("app-version")).toHaveText(versions.web);
  await expect(page.getByTestId("database-version")).toHaveText(String(versions.database));
  await expect(page.getByText("Guy Harel-Eilam and Claude")).toBeVisible();
  await expect(page.getByRole("heading", { name: versions.web, exact: true })).toBeVisible();
});

test("the website shows no Windows-only features", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  const bar = page.getByRole("navigation").getByRole("link");
  const first = ["Home", "Movies", "TV series"];
  const others =
    "Web series,Shorts,Trailers,Music videos,Stand-up,Home videos,Other,Missing,Discs,Favorites,Wishlist,History,Files,Ignored,Review,Usage,Settings,About".split(
      ",",
    );
  if (isMobile) {
    await expect(bar).toHaveText(first);
    await page.getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("dialog").getByRole("link")).toHaveText(others);
    await page.keyboard.press("Escape");
  } else await expect(bar).toHaveText([...first, ...others]);
  await page.goto("/#/identification");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await page.goto("/#/this-pc");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByText("This PC")).toHaveCount(0);
});

test("About stays as it is when the library opens", async ({ page }) => {
  await page.goto("/#/about");
  await page.getByRole("heading", { name: "About", exact: true }).evaluate((heading) => {
    heading.dataset["sameElement"] = "yes";
  });
  await page.evaluate(
    (address) =>
      (window as unknown as { signInForTest(a: string): Promise<unknown> }).signInForTest(address),
    OWNER,
  );
  await expect(page.getByRole("button", { name: /^Switch profile/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "About", exact: true })).toHaveAttribute(
    "data-same-element",
    "yes",
  );
});

test("the layout fits the screen", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  await openPage(page, "About", isMobile);
  await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible();
  const viewport = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);

  const menu = (await page.getByRole("navigation").boundingBox())!;
  if (isMobile) {
    expect(menu.width).toBe(viewport.width);
    expect(menu.y + menu.height).toBeCloseTo(viewport.height, 0);
    for (const target of await page.getByRole("link").all())
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  } else {
    expect(menu.x).toBe(0);
    expect(menu.height).toBe(viewport.height);
  }
});
