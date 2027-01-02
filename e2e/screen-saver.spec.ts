import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, enter } from "./emulator.ts";
import { fill, openLibrary, openPage, write } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** The screen saver with a stand-in for Windows, which says whether somebody uses the PC. */
let isUnused: boolean;
/** The wide pictures that were asked for. */
let pictures: Set<string>;

const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>`;

test.beforeEach(async ({ page }) => {
  isUnused = false;
  pictures = new Set();
  await clearDatabase();
  await standInForNative(page, () => null, { is_unused: () => isUnused });
  await page.route("https://image.tmdb.org/**", (route) => {
    const [, size, name] = /\/t\/p\/(\w+)\/(.+)$/.exec(route.request().url())!;
    if (size !== "w300") pictures.add(name!);
    return route.fulfill({ body: PICTURE, contentType: "image/svg+xml" });
  });
});

/** A movie for everyone and one for adults, with Ann who sees both and Kim who does not. */
async function start(page: Page) {
  const library = await openLibrary(page);
  const movie = (name: string, id: number, minimumAge: number) =>
    titleSchema.parse({
      kind: "movie", name, year: 1976, minimumAge, source: "tmdb", createdAt: 1, updatedAt: 1,
      tmdb: { type: "movie", id, fetchedAt: 1 }, art: { path: `/${name}.jpg` },
    }); // prettier-ignore
  const file = (titleId: string) =>
    fileSchema.parse({
      rootId: "root", path: `${titleId}.mkv`, titleId, type: "movie", size: 1, modifiedAt: 1,
      fingerprint: titleId, addedAt: 1, updatedAt: 1,
    }); // prettier-ignore
  await fill(library, {
    titles: new Map([
      ["lantern", movie("Lantern", 1, 0)],
      ["midnight", movie("Midnight", 2, 18)],
    ]),
    files: new Map([
      ["a", file("lantern")],
      ["b", file("midnight")],
    ]),
    episodes: new Map(),
  });
  const person = { color: "#e0678f", createdAt: 1, updatedAt: 1 };
  await write({
    [`${library}/profiles/first`]: { ...person, name: "Ann" },
    [`${library}/profiles/kim`]: { ...person, name: "Kim", limits: { maximumAge: 12 } },
  });
}

const saver = (page: Page) => page.getByRole("dialog", { name: "Screen saver" });
const names = (page: Page) => saver(page).locator("bdi").allTextContents();

test("it covers the app, and what ends it does nothing else", async ({ page }) => {
  await start(page);
  await openPage(page, "Settings");
  await page.getByRole("button", { name: "Show it now" }).click();
  await expect(saver(page)).toBeVisible();
  expect(await saver(page).boundingBox()).toMatchObject({ x: 0, y: 0, ...page.viewportSize()! });
  await expect(saver(page).getByRole("time").last()).toHaveText(/\d:\d\d/);
  await expect(saver(page).locator("bdi").first()).toHaveText(/Lantern|Midnight/);

  // Not Esc for going back, M for the menu or a click on what is below.
  for (const key of ["Escape", "m", "Enter"]) {
    await page.keyboard.press(key);
    await expect(saver(page)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show it now" }).click();
    await expect(saver(page)).toBeVisible();
  }
  const { x, y } = (await page.getByRole("button", { name: "Show it now" }).boundingBox())!;
  // On the button below, which would show it again.
  await page.mouse.click(x + 20, y + 20);
  await expect(saver(page)).toHaveCount(0);

  // The mouse ends it too, once the hand that started it has come to rest.
  await page.getByRole("button", { name: "Show it now" }).click();
  await page.mouse.move(x + 60, y + 20);
  await expect(saver(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await page.mouse.move(x + 64, y + 20);
  await expect(saver(page)).toBeVisible();
  await page.mouse.move(x + 200, y + 20);
  await expect(saver(page)).toHaveCount(0);
});

test("it starts by itself, and logging out goes on below it", async ({ page }) => {
  await page.clock.install();
  await start(page);
  await openPage(page, "Settings");
  const time = page.getByLabel("Show pictures from the library when");
  await expect(time).toHaveValue("60");
  await time.selectOption("30 minutes");
  await page.reload();
  // The clock of the test hides that this is only a reload.
  await enter(page);
  await expect(time).toHaveValue("30");

  const pass = async (minutes: number) => {
    for (let looks = 0; looks < minutes * 2; looks++) await page.clock.runFor(30_000);
  };
  await pass(31);
  await expect(saver(page)).toHaveCount(0);
  isUnused = true;
  await pass(28);
  await expect(saver(page)).toHaveCount(0);
  await pass(3);
  await expect(saver(page)).toBeVisible();

  await pass(95);
  await expect(page.locator(".who")).toHaveCount(1);
  await expect(saver(page)).toBeVisible();
  isUnused = false;
  await page.keyboard.press("Enter");
  await expect(saver(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Who is watching?" })).toBeVisible();
  // The keys go on from the profile that was there.
  await expect(page.locator(".who li button").first()).toBeFocused();
});

test("it only has titles that the profile may see", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await enter(page, "Kim");
  await openPage(page, "Settings");
  pictures.clear();
  await page.getByRole("button", { name: "Show it now" }).click();
  await expect.poll(() => names(page)).toEqual(["Lantern"]);
  await expect.poll(() => names(page), { timeout: 20_000 }).toEqual(["Lantern", "Lantern"]);
  expect([...pictures]).toEqual(["Lantern.jpg"]);
});
