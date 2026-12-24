import { expect, test, type Page } from "@playwright/test";
import { clearDatabase } from "./emulator.ts";
import { openLibrary, write } from "./library.ts";

/** Kind, name, two other names, language, year, performer, genres and age, as in the index. */
const TITLES = {
  alder: [0, "Alder", null, null, "en", 2001, null, ["Comedy"], 0],
  birch: [0, "Birch", null, null, "en", 2002, null, ["Comedy"], 17],
  cedar: [0, "Cedar", null, null, "en", 2003, null, ["Horror"], 17],
  dogwood: [0, "Dogwood", null, null, "en", 2004, null, ["Drama"], null],
  harbor: [1, "The Harbor", null, null, "en", 2005, null, ["Drama"], 0],
  wished: [0, "Elsewhere", null, null, "en", 2006, null, ["Comedy"], 0],
};
const movie = (id: string, minutes: number) =>
  ["root", `${id}.mkv`, 1, id, 0, null, null, null, null].concat(minutes * 60);
const FILES = {
  a: movie("alder", 80),
  b: movie("birch", 130),
  c: movie("cedar", 100),
  d: movie("dogwood", 100),
  e1: ["root", "harbor 1.mkv", 1, "harbor", 1, null, 1, 1],
  e2: ["root", "harbor 2.mkv", 1, "harbor", 1, null, 1, 2],
};
const pack = (all: Record<string, unknown[]>) =>
  Object.fromEntries(Object.entries(all).map(([id, entry]) => [id, JSON.stringify(entry)]));

const name = (page: Page) => page.locator(".pick .now h2");
const reels = (page: Page) => page.locator(".reel");
const choice = (page: Page, label: string) =>
  page.locator(".pick-row").getByRole("button", { name: label, exact: true });
const spin = (page: Page) => page.getByRole("button", { name: "Spin" });
const amount = (page: Page, count: number) =>
  expect(page.getByText(`From ${count} you have not started`)).toBeVisible();
const drawn = (page: Page) =>
  reels(page).evaluateAll((all) => all.map((reel) => reel.ariaLabel).toSorted());

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await write({
    [`${library}/index/00`]: { titles: pack(TITLES), files: pack(FILES), updatedAt: new Date() },
  });
  await expect(page.locator(".front-row")).toBeVisible();
});

test("picks by mood and length, and Back returns to the same pick", async ({ page }) => {
  await page.getByRole("link", { name: "Pick for me" }).click();
  await amount(page, 5);
  await expect(reels(page)).toHaveCount(3);
  await expect(name(page)).toHaveText((await reels(page).nth(1).getAttribute("aria-label"))!);

  await choice(page, "Funny").click();
  await amount(page, 2);
  await expect.poll(() => drawn(page)).toEqual(["Alder", "Birch"]);
  // Nothing funny is a series, and there are no romantic titles at all.
  await expect(choice(page, "Just an episode")).toBeDisabled();
  await expect(choice(page, "Romantic")).toHaveCount(0);
  await choice(page, "Over 2 hours").click();
  await expect(name(page)).toHaveText("Birch");
  await expect(reels(page)).toHaveCount(1);
  await choice(page, "Over 2 hours").click();
  await amount(page, 2);

  // Another reel can be chosen, and a second press opens it.
  const other = page.locator('.reel[aria-pressed="false"]');
  const chosen = (await other.getAttribute("aria-label"))!;
  await other.click();
  await expect(name(page)).toHaveText(chosen);
  await reels(page)
    .and(page.getByRole("button", { name: chosen }))
    .click();
  await expect(page.getByRole("heading", { level: 1, name: chosen })).toBeVisible();
  await page.goBack();
  await expect(name(page)).toHaveText(chosen);
  await expect(choice(page, "Funny")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
});

test("another spin shows what the last one did not", async ({ page }) => {
  await page.goto("/#/pick");
  await amount(page, 5);
  await expect(reels(page)).toHaveCount(3);
  const first = await drawn(page);
  await spin(page).click();
  // Two of the five were left, and they come first.
  const all = ["Alder", "Birch", "Cedar", "Dogwood", "The Harbor"];
  const left = all.filter((each) => !first.includes(each));
  await expect.poll(() => drawn(page)).toEqual(expect.arrayContaining(left));
  expect(left).toContain(
    await name(page)
      .textContent()
      .then((text) => text!.trim()),
  );
});

test("leaves out what anyone watching has started or may not see", async ({ page }) => {
  const now = Date.now();
  const item = (watched: object) => ({ watched, updatedAt: now, syncedAt: new Date() });
  await write({
    [`${library}/profiles/ben`]: {
      name: "Ben",
      limits: { maximumAge: 16 },
      createdAt: now + 60_000,
      updatedAt: now,
    },
    [`${library}/profiles/ben/items/title_alder`]: item({ main: now }),
    [`${library}/profiles/first/items/title_harbor`]: item({ s1e1: now }),
  });
  await page.goto("/#/pick");
  await amount(page, 4); // without the series
  await choice(page, "Ben").click();
  await amount(page, 1); // nor what Ben has watched, or is too young for
  await expect(name(page)).toHaveText("Dogwood");
  await choice(page, "Kids").click();
  await expect(name(page)).toHaveText("Nothing left to pick"); // it has no rating
  await expect(spin(page)).toBeDisabled();
  await page.getByRole("button", { name: "Clear the choices" }).click();
  await amount(page, 4);
  await choice(page, "Kids").click();
  await expect(name(page)).toHaveText("Alder");
  await page.locator(".pick .item-actions").getByRole("button", { name: "Watched" }).click();
  await expect(name(page)).toHaveText("Alder"); // it stays until the next spin
  await expect(spin(page)).toBeDisabled();
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("the reels turn and stop, also when spun again on the way", async ({ page, isMobile }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/#/pick");
    await expect(page.locator(".run.turning")).toHaveCount(3);
    await expect(name(page)).toBeVisible();
    await expect(page.locator(".run.turning")).toHaveCount(0);
    await spin(page).click();
    await expect(page.locator(".run.turning")).toHaveCount(3);
    await expect(name(page)).toHaveCount(0);
    if (isMobile) await spin(page).click();
    else await page.keyboard.press("r");
    await expect(name(page)).toHaveText((await reels(page).nth(1).getAttribute("aria-label"))!);
    expect(errors).toEqual([]);
  });
});
