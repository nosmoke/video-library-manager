import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, enter, list, ownerId, signInOnly } from "./emulator.ts";
import { fill, write } from "./library.ts";
import { fileSchema, titleSchema } from "@vlm/core";
import { sampleLibrary, type SampleLibrary } from "../packages/core/src/sample.ts";

/** The page that every start begins with. */
const question = (page: Page) => page.getByRole("heading", { name: "Who is watching?" });
const choice = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const now = (page: Page, name: string) =>
  page.getByRole("button", { name: `Switch profile, now ${name}`, exact: true });

/** Signs in to a library with Ann and Ben, without choosing one of them. */
async function start(page: Page): Promise<string> {
  await page.goto("/");
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".who li")).toHaveCount(1);
  const library = `libraries/${await ownerId()}`;
  await fill(library, sampleLibrary(60));
  const person = (name: string, at: number) => ({
    name, color: "#e0678f", createdAt: at, updatedAt: at,
  }); // prettier-ignore
  await write({
    [`${library}/profiles/first`]: person("Ann", 1),
    [`${library}/profiles/ben`]: person("Ben", 2),
  });
  await expect(page.locator(".who li")).toHaveCount(2);
  return library;
}

/** Opens the address again, as a new visit does. */
async function visit(page: Page, address = "/") {
  await page.goto("about:blank");
  await page.goto(address);
}

test.beforeEach(clearDatabase);

test("nothing opens before a profile is chosen, also with only one", async ({ page }) => {
  await page.goto("/");
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".who li")).toHaveCount(1);

  // It is the whole page, and no way leads around it.
  const viewport = page.viewportSize()!;
  expect(await page.locator(".who").boundingBox()).toMatchObject({ x: 0, y: 0, ...viewport });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Menu/ })).toHaveCount(0);
  for (const key of ["Escape", "m", "u", "Control+k", "?"]) await page.keyboard.press(key);
  await page.evaluate(() => (window.location.hash = "#/movies"));
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await enter(page);
  // Nor does any of those keys open something late.
  await expect(page.getByRole("button", { name: "Menu, now Movies" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("each visit asks again and goes on to its address, but a refresh does not", async ({
  page,
}) => {
  await start(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
  await page.reload();
  await expect(now(page, "Ben")).toBeVisible();
  await expect(question(page)).toHaveCount(0);

  await visit(page, "/#/movies?show=wall");
  await expect(question(page)).toBeVisible();
  await expect(page.locator("[data-target]")).toHaveCount(0);
  // The keys start at the last one.
  await expect(choice(page, "Ben")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(choice(page, "Ann")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(now(page, "Ann")).toBeVisible();
  await expect(page.locator(".grid [data-target]").first()).toBeVisible();

  // In a second tab too, while the first one stays as it is.
  const other = await page.context().newPage();
  await other.goto("/");
  await expect(question(other)).toBeVisible();
  await expect(now(page, "Ann")).toBeVisible();
});

test("signing out, or deleting the profile in use, asks again", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  const library = await start(page);
  await choice(page, "Ben").click();
  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Edit Ben" }).click();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("button", { name: "Delete profile" }).click();
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".who li")).toHaveCount(1);
  // The page shows it before the server has it.
  await expect.poll(async () => (await list(`${library}/profiles`)).length).toBe(1);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.evaluate(() => (window.location.hash = "#/settings"));
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible();
});

test("watching together goes on after a restart, but not for someone else", async ({ page }) => {
  await start(page);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await page.keyboard.press("Shift+U");
  const together = page.getByRole("button", { name: "Switch profile, now Ann, together with Ben" });
  await expect(together).toBeVisible();
  await visit(page);
  await choice(page, "Ann").click();
  await expect(together).toBeVisible();
  await visit(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
  await visit(page);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
});

test("several profiles can enter together", async ({ page }) => {
  const library = await start(page);
  await write({
    [`${library}/profiles/cleo`]: { name: "Cleo", color: "#4fb286", createdAt: 3, updatedAt: 3 },
  });
  await expect(page.locator(".who li")).toHaveCount(3);
  const together = page.getByRole("button", { name: "Watching together" });
  const begin = page.getByRole("button", { name: "Start", exact: true });
  const hint = page.locator(".together-hint");
  const top = async () => (await page.locator(".who h1").boundingBox())!.y;
  const before = await top();

  // Back to one click, by button and by key.
  await together.click();
  await expect(choice(page, "Ann")).toBeFocused();
  await expect(choice(page, "Ann")).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(together).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(begin).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(together).toBeFocused();
  await expect(choice(page, "Ann")).not.toHaveAttribute("aria-pressed");

  // The first one picked is the main one, and the next one takes over when that is undone.
  await together.click();
  await choice(page, "Ann").click();
  await expect(begin).toBeDisabled();
  await choice(page, "Cleo").click();
  await expect(hint).toContainText("home page and favorites of Ann");
  await choice(page, "Ann").click();
  await expect(choice(page, "Ann")).toHaveAttribute("aria-pressed", "false");
  await expect(hint).toContainText("home page and favorites of Cleo");
  await expect(begin).toBeDisabled();
  await choice(page, "Ben").click();
  await expect(hint).toContainText("is saved to Cleo and Ben");
  expect(await top()).toBe(before);
  await begin.click();
  await expect(
    page.getByRole("button", { name: "Switch profile, now Cleo, together with Ben" }),
  ).toBeVisible();

  // It replaces who was there before, also for the same profile, and works with the keys alone.
  await visit(page);
  await expect(choice(page, "Cleo")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(together).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(choice(page, "Cleo")).toBeFocused();
  await page.keyboard.press("Enter");
  await choice(page, "Ann").focus();
  await page.keyboard.press("Space");
  await begin.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Switch profile, now Cleo, together with Ann" }),
  ).toBeVisible();

  // One click still enters at once.
  await visit(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
});

test("many profiles with long names fit the screen", async ({ page }) => {
  const library = await start(page);
  await write(
    Object.fromEntries(
      ["Cleo", "דנה", "Maximiliana-Alexandrina von Example", "Eve", "Finn", "Gil"].map(
        (name, index) => [
          `${library}/profiles/p${index}`,
          { name, color: "#4fb286", createdAt: 3 + index, updatedAt: 1 },
        ],
      ),
    ),
  );
  await expect(page.locator(".who li")).toHaveCount(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
  await page.getByRole("button", { name: "Gil", exact: true }).click();
  await expect(now(page, "Gil")).toBeVisible();
});

/** Movies with a poster, alternately of two genres. */
const posters: SampleLibrary = {
  titles: new Map(
    Array.from({ length: 40 }, (_, i) => [
      `movie-${i}`,
      titleSchema.parse({
        kind: "movie",
        name: `Movie ${i}`,
        genres: [i % 2 === 0 ? "Drama" : "Comedy"],
        source: "tmdb",
        minimumAge: i < 20 ? 0 : 17,
        tmdb: { type: "movie", id: i + 1, fetchedAt: 1, posterPath: `/poster${i}.jpg` },
        createdAt: 1,
        updatedAt: 1,
      }),
    ]),
  ),
  files: new Map(
    Array.from({ length: 40 }, (_, i) => [
      `file-${i}`,
      fileSchema.parse({
        rootId: "root",
        path: `Movie ${i}.mkv`,
        titleId: `movie-${i}`,
        type: "movie",
        size: 1,
        modifiedAt: 1,
        fingerprint: `file-${i}`,
        addedAt: 1,
        updatedAt: 1,
      }),
    ]),
  ),
  episodes: new Map(),
};

test("the wall behind the page has the posters of the highlighted profile", async ({
  page,
  isMobile,
}) => {
  await page.route("https://image.tmdb.org/**", (route) =>
    // One that is gone leaves no hole in the wall.
    route.request().url().endsWith("/poster2.jpg")
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="100%" height="100%" fill="#205a9a"/></svg>',
        }),
  );
  await page.goto("/");
  await signInOnly(page, OWNER);
  await expect(page.locator(".who li")).toHaveCount(1, { timeout: 20_000 });
  const library = `libraries/${await ownerId()}`;
  await fill(library, posters);
  const person = (name: string, at: number, limits: object | null = null) => ({
    name, color: "#e0678f", createdAt: at, updatedAt: at, limits,
  }); // prettier-ignore
  const watched = { watched: { main: 5 }, updatedAt: 5, syncedAt: new Date() };
  await write({
    [`${library}/profiles/first/items/title_movie-0`]: watched,
    [`${library}/profiles/ben/items/title_movie-1`]: watched,
    [`${library}/profiles/first`]: person("Ann", 1, { maximumAge: 10 }),
    [`${library}/profiles/ben`]: person("Ben", 2),
    [`${library}/profiles/cleo`]: person("Cleo", 3, { maximumAge: 10 }),
    [`${library}/profiles/dan`]: person("Dan", 4, {
      filter: { folders: [{ rootId: "root", path: "Nothing here" }] },
    }),
  });
  await page.reload();
  await expect(page.locator(".who li")).toHaveCount(4);

  /** The numbers of the movies on the wall. */
  const wall = () =>
    page
      .locator(".profile-wall")
      .last()
      .locator("img")
      .evaluateAll((all) => [
        ...new Set(all.map((image) => Number(/poster(\d+)/.exec((image as HTMLImageElement).src)![1]))),
      ]); // prettier-ignore
  const sorted = async () => (await wall()).toSorted((a, b) => a - b);
  // All that Ann may see, with the one she watched first, and then the other dramas.
  const forAnn = Array.from({ length: 20 }, (_, i) => i).filter((i) => i !== 2);
  await expect.poll(sorted).toEqual(forAnn);
  const [seen, ...others] = await wall();
  expect(seen).toBe(0);
  expect(others.slice(0, 8).every((i) => i % 2 === 0)).toBe(true);
  // It is only a picture, and the logo is the only one with a name.
  await expect(page.locator(".who").getByRole("img")).toHaveCount(1);
  if (isMobile) return;

  await page.keyboard.press("ArrowRight");
  await expect(choice(page, "Ben")).toBeFocused();
  await expect.poll(async () => (await wall())[0]).toBe(1);
  expect(await wall()).toHaveLength(30);
  // Cleo has watched nothing, and gets what the limits allow.
  await choice(page, "Cleo").hover();
  await expect.poll(sorted).toEqual(forAnn);
  // Dan may see nothing, so the drawn wall is back.
  await choice(page, "Dan").hover();
  await expect(page.locator(".profile-wall").last()).toHaveClass(/drawn/);

  // With several, it stays with the main one, wherever the mouse goes.
  await page.getByRole("button", { name: "Watching together" }).click();
  await choice(page, "Ben").click();
  await choice(page, "Ann").click();
  await expect(page.locator(".together-hint")).toContainText("is saved to Ben and Ann");
  await page.waitForTimeout(1000);
  expect((await wall())[0]).toBe(1);
  // Ann is still under the mouse.
  await page.keyboard.press("Escape");
  await expect.poll(sorted).toEqual(forAnn);
});

test("a profile shows an animal instead of its letter, until the letter is chosen again", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  const library = await start(page);
  // One that a newer version saved shows the letter here.
  await write({
    [`${library}/profiles/ben`]: {
      name: "Ben", color: "#4fb286", animal: "of-the-future", createdAt: 2, updatedAt: 2,
    },
  }); // prettier-ignore
  const icon = (name: string) => choice(page, name).locator(".avatar");
  await expect(icon("Ben")).toHaveCSS("background-color", "rgb(79, 178, 134)");
  await expect(icon("Ben")).toHaveText("B");
  await expect(icon("Ann")).toHaveText("A");
  await choice(page, "Ann").click();

  const edit = async (name: string) => {
    await page.keyboard.press("u");
    await page.getByRole("button", { name: `Edit ${name}` }).click();
  };
  const option = (name: string) => page.getByRole("radio", { name, exact: true });
  await edit("Ann");
  await expect(option("Letter")).toBeChecked();
  // All of them fit in the dialog.
  const dialog = page.getByRole("dialog");
  expect(await dialog.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
  await option("Fox").check();
  await option("Color 3").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(icon("Ann").locator("svg")).toBeVisible();
  await expect(icon("Ann")).toHaveText("");
  await expect(icon("Ann")).toHaveCSS("background-color", "rgb(79, 178, 134)");
  await page.keyboard.press("Escape");
  await expect(now(page, "Ann").locator(".avatar svg")).toBeVisible();

  // A new name leaves the unknown one as it is.
  await edit("Ben");
  await expect(option("Letter")).toBeChecked();
  await page.getByLabel("Name").fill("Benny");
  await page.getByRole("button", { name: "Save" }).click();
  await page.keyboard.press("Escape");
  await expect
    .poll(async () =>
      (await list(`${library}/profiles`)).map(({ fields }) => [
        (fields.name as { stringValue: string }).stringValue,
        (fields.animal as { stringValue: string }).stringValue,
      ]),
    )
    .toEqual(expect.arrayContaining([["Ann", "fox"], ["Benny", "of-the-future"]])); // prettier-ignore

  await visit(page);
  await expect(icon("Ann").locator("svg")).toBeVisible();
  await choice(page, "Ann").click();
  await edit("Ann");
  await expect(option("Fox")).toBeChecked();
  await option("Letter").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(icon("Ann")).toHaveText("A");
});

test("logging out asks again, and whoever is next starts at Home", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  await start(page);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await page.keyboard.press("Shift+U");
  await page.evaluate(() => (window.location.hash = "#/movies?show=wall"));
  await expect(page.locator(".grid [data-target]").first()).toBeVisible();
  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Log out" }).click();

  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-target]")).toHaveCount(0);
  await expect(choice(page, "Ann")).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem("vlm.editing"))).toBeNull();
  await expect(page).toHaveURL(/#\/home$/);
  // Going back does not lead around it, and the Google account is still signed in after a refresh.
  await page.goBack();
  await expect(question(page)).toBeVisible();
  await page.reload();
  await expect(question(page)).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/home"));

  // Nobody watches along any more.
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await expect(page.getByRole("button", { name: "Menu, now Home" })).toBeVisible();

  // Also from the command box.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("log out");
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a profile that nobody uses is logged out after the time in the settings", async ({
  page,
}) => {
  await page.clock.install();
  await start(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
  await page.clock.fastForward("01:50:00");
  await page.keyboard.press("Shift");
  await page.clock.fastForward("01:50:00");
  await expect(now(page, "Ben")).toBeVisible();
  await page.clock.fastForward("00:11:00");
  await expect(question(page)).toBeVisible();

  await choice(page, "Ben").click();
  await page.evaluate(() => (window.location.hash = "#/settings"));
  const time = page.getByLabel("Log out of the profile when the app has not been used for");
  await expect(time).toHaveValue("120");
  await time.selectOption("15 minutes");
  await expect(time).toHaveValue("15");
  await page.clock.fastForward("00:16:00");
  await expect(question(page)).toBeVisible();

  await choice(page, "Ann").click();
  await page.evaluate(() => (window.location.hash = "#/settings"));
  await expect(time).toHaveValue("15");
  await time.selectOption("Never");
  await expect(time).toHaveValue("0");
  await page.clock.fastForward("30:00:00");
  await expect(time).toHaveValue("0");
  await expect(question(page)).toHaveCount(0);
});

test("each profile starts with the page it chose, or the one it opened last on this device", async ({
  page,
}) => {
  const library = await start(page);
  const open = (name: string) => page.getByRole("button", { name: `Menu, now ${name}` });
  const go = (to: string) => page.evaluate((hash) => (window.location.hash = hash), `#/${to}`);
  const setting = page.getByLabel(/^Open this page for/);
  /** Opens the app again as someone, at the address that it has without a link. */
  const startAs = async (name: string) => {
    await visit(page);
    await choice(page, name).click();
    await expect(now(page, name)).toBeVisible();
  };

  // Home, until something else is chosen.
  await choice(page, "Ann").click();
  await expect(open("Home")).toBeVisible();
  await go("settings");
  await expect(setting).toHaveValue("home");
  await setting.selectOption("TV series");
  await expect
    .poll(async () => (await list(`${library}/profiles`)).map(({ fields }) => fields.firstPage))
    .toContainEqual({ stringValue: "series" });
  await startAs("Ann");
  await expect(open("TV series")).toBeVisible();
  // A refresh stays where it is, and a link leads to its page.
  await go("favorites");
  await expect(open("Favorites")).toBeVisible();
  await page.reload();
  await expect(open("Favorites")).toBeVisible();
  await visit(page, "/#/movies?show=wall");
  await choice(page, "Ann").click();
  await expect(open("Movies")).toBeVisible();

  // Ben goes on with the last one. The Settings are not one of them, nor is a page that Ann opened.
  await startAs("Ben");
  await expect(open("Home")).toBeVisible();
  await go("wishlist");
  await expect(open("Wishlist")).toBeVisible();
  await go("settings");
  await setting.selectOption("Last opened");
  await expect(setting).toHaveValue("last");
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice", { hasText: "Ann" }).click();
  await go("history");
  await expect(open("History")).toBeVisible();
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice", { hasText: "Ben" }).click();
  await expect(now(page, "Ben")).toBeVisible();
  await expect(open("History")).toBeVisible();
  await startAs("Ben");
  await expect(open("Wishlist")).toBeVisible();

  // Also after logging out, which shows Home in the address.
  await go("movies");
  await expect(open("Movies")).toBeVisible();
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(question(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/home$/);
  await choice(page, "Ben").click();
  await expect(open("Movies")).toBeVisible();

  // Once it is hidden, Home opens in its place.
  await go("settings");
  await page.getByRole("checkbox", { name: "Movies", exact: true }).click();
  await expect(setting.getByRole("option", { name: "Movies" })).toHaveCount(0);
  await startAs("Ben");
  await expect(open("Home")).toBeVisible();

  // Another device has the choice, but not the page.
  await go("favorites");
  await expect(open("Favorites")).toBeVisible();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("vlm.lastPage.")) localStorage.removeItem(key);
  });
  await startAs("Ben");
  await expect(open("Home")).toBeVisible();
  await go("settings");
  await expect(setting).toHaveValue("last");
});
