import { expect, test, type Page } from "@playwright/test";
import { clearDatabase, ownerId } from "./emulator.ts";
import { fileSchema, packFile, shardOf } from "../packages/core/src/index.ts";
import { openLibrary, write } from "./library.ts";

/** Three movies rated 0, 17 and not at all, a series of the second kind, and one loose file. */
const TITLES = {
  family: [0, "Paper Boats", null, null, "en", 2001, null, ["Animation"], 0],
  grim: [0, "Grim Harbor", null, null, "en", 2002, null, ["Drama"], 17],
  unrated: [0, "Unrated Meadow", null, null, "en", 2003, null, ["Drama"], null],
  series: [1, "Grim Tales", null, null, "en", 2004, null, ["Drama"], 17],
};
const FILES = {
  f1: ["root", "Kids/boats.mkv", 1, "family", 0],
  f2: ["root", "Movies/grim harbor.mkv", 1, "grim", 0],
  f3: ["root", "Movies/meadow.mkv", 1, "unrated", 0],
  e1: ["root", "Series/tales 1.mkv", 1, "series", 1, null, 1, 1],
  e2: ["root", "Series/tales 2.mkv", 1, "series", 1, null, 1, 2],
  loose: ["root", "Movies/loose clip.mkv", 1],
};
const HIDDEN = /grim|tales|unrated|meadow|loose/i;

const pack = (all: Record<string, unknown[]>) =>
  Object.fromEntries(Object.entries(all).map(([id, entry]) => [id, JSON.stringify(entry)]));
const go = (page: Page, address: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), address);
const main = (page: Page) => page.getByRole("main");
const names = (page: Page) => page.locator("main .card-name");

/** Opens the library, with a second profile "Kid" that may see `limits`. */
async function open(page: Page, limits: object | null) {
  const library = await openLibrary(page);
  const now = Date.now();
  const kid = `${library}/profiles/kid`;
  const item = { watched: {}, favoriteAt: now, wishlistAt: now, updatedAt: now };
  await write({
    [`${library}/index/00`]: { titles: pack(TITLES), files: pack(FILES), updatedAt: new Date() },
    [`${library}/roots/root`]: { name: "Media", createdAt: now, updatedAt: now },
    [kid]: { name: "Kid", color: "#4fb286", limits, createdAt: now + 60_000, updatedAt: now },
    [`${kid}/items/title_grim`]: { ...item, syncedAt: new Date() },
    [`${kid}/items/title_family`]: { ...item, syncedAt: new Date() },
    [`${kid}/items/title_series`]: { ...item, watched: { s1e1: now }, syncedAt: new Date() },
    [`${kid}/history/h`]: {
      fileId: "f2",
      titleId: "grim",
      watchKey: "main",
      startedAt: now,
      watchedSeconds: 600,
      completed: true,
    },
  });
  await expect(page.locator(".front-row")).toBeVisible();
}

/** The records behind the index, for tests that change titles. */
async function addTitleRecords() {
  const library = `libraries/${await ownerId()}`;
  const more = { source: "claude", createdAt: 1, updatedAt: 1 };
  const records = Object.entries(TITLES).map(([id, [kind, name, , , , year, , , minimumAge]]) => [
    `${library}/titles/${id}`,
    { kind: kind === 1 ? "series" : "movie", name, year, minimumAge, ...more },
  ]);
  await write(Object.fromEntries(records) as Record<string, object>);
}

async function switchTo(page: Page, name: string) {
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice", { hasText: name }).click();
  await expect(page.getByRole("button", { name: `Switch profile, now ${name}` })).toBeVisible();
}

test.beforeEach(clearDatabase);

test("a hidden title is on no screen", async ({ page, isMobile }) => {
  await open(page, { kidFriendly: true, maximumAge: null });
  await go(page, "movies?show=wall");
  await expect(main(page)).toContainText("Grim Harbor"); // for the first profile
  await switchTo(page, "Kid");

  for (const address of ["home", "movies", "movies?show=wall", "favorites", "wishlist"]) {
    await go(page, address);
    const isFront = address === "home" || address === "movies";
    const name = isFront ? page.locator(".front-row h2") : names(page).first();
    await expect(name).toHaveText("Paper Boats");
    await expect(main(page)).not.toContainText(HIDDEN);
  }
  for (const address of [
    "series",
    "other",
    "search?q=grim",
    "search?q=loose",
    "search?q=meadow",
    "title/grim",
    "title/series",
    "title/unrated",
    "file/loose",
    "files",
    "files?q=tales",
    "history",
  ]) {
    await go(page, address);
    await expect(page.locator("main h1")).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    // A search repeats its own words when it finds nothing.
    if (address.startsWith("search")) await expect(names(page)).toHaveCount(0);
    else await expect(main(page)).not.toContainText(HIDDEN);
  }

  if (isMobile) return;
  await page.keyboard.press("Control+k");
  await page.keyboard.type("grim");
  await expect(page.getByRole("dialog")).toContainText("Search for");
  await expect(page.getByRole("dialog")).not.toContainText(/harbor|tales/i);
  await page.keyboard.press("Escape");
  await go(page, "home");
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("r");
    await expect(page.getByRole("heading", { level: 1, name: "Paper Boats" })).toBeVisible();
  }

  // Nothing is shown before the profile is known.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (/grim|unrated/i.test(document.body?.innerText ?? ""))
        Object.assign(window, { seen: true });
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await go(page, "movies?show=wall");
  await page.reload();
  await expect(names(page)).toHaveText(["Paper Boats"]);
  expect(await page.evaluate(() => "seen" in window)).toBe(false);
});

test("limits are chosen in the profile, and a title is allowed from its page", async ({ page }) => {
  await open(page, null);
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.getByRole("button", { name: "Edit Kid" }).click();
  await expect(page.getByText("Can see: Everything")).toBeVisible();
  await page.getByRole("button", { name: "Change…" }).click();

  await expect(page.getByText("Shows 5 of 5")).toBeVisible();
  await page.getByLabel("Age limit").selectOption("13");
  await expect(page.getByText("Shows 3 of 5")).toBeVisible();
  await page.getByLabel(/^Kid-friendly/).check();
  await expect(page.getByText("Shows 1 of 5")).toBeVisible();
  await page.locator("summary", { hasText: "Always show" }).click();
  await page.getByRole("button", { name: "Add a folder to “Always show”" }).click();
  await page.getByRole("option", { name: "Media / Series" }).click();
  await expect(page.getByText("Shows 2 of 5")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit Kid" }).click();
  await expect(page.getByText("Can see: Kid-friendly, up to age 13")).toBeVisible();
  await page.keyboard.press("Escape");

  await go(page, "title/unrated?edit=1");
  await page.getByRole("button", { name: "Visibility" }).click();
  await expect(page.getByRole("combobox", { name: "Kid" })).toHaveValue("auto");
  await expect(page.getByRole("combobox", { name: "Kid" })).toContainText("By the limits: hidden");
  await page.getByRole("combobox", { name: "Kid" }).selectOption("show");
  await expect(page.getByRole("combobox", { name: "Kid" })).toHaveValue("show");
  await page.getByRole("button", { name: "Done" }).click();
  await switchTo(page, "Kid");
  await go(page, "movies?show=wall");
  await expect(names(page)).toHaveText(["Paper Boats", "Unrated Meadow"]);
  await go(page, "series?show=wall");
  await expect(names(page)).toHaveText(["Grim Tales"]);

  // Hiding wins, and can be undone.
  await go(page, "title/unrated?edit=1");
  await page.getByRole("button", { name: "Visibility" }).click();
  await page.getByRole("combobox", { name: "Kid" }).selectOption("hide");
  await expect(page.getByRole("heading", { name: "Not in your library" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "Unrated Meadow" })).toBeVisible();
});

test("folders are searched, and one that was selected is not offered again", async ({ page }) => {
  await open(page, null);
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.getByRole("button", { name: "Edit Kid" }).click();
  await page.getByRole("button", { name: "Change…" }).click();
  const folders = page.getByRole("listbox", { name: "Folders" }).getByRole("option");
  const box = page.getByRole("combobox", { name: "Search folders" });
  const add = (list: string) => page.getByRole("button", { name: `Add a folder to “${list}”` });

  await page.locator("summary", { hasText: "Only these folders" }).click();
  await add("Only these folders").click();
  await expect(box).toBeFocused();
  await expect(folders).toHaveText(["Media", "Media / Kids", "Media / Movies", "Media / Series"]);
  await box.fill("nowhere");
  await expect(page.getByText("No other folder has this name.")).toBeVisible();
  await box.fill("KID");
  await expect(folders).toHaveText(["Media / Kids"]);
  // Enter adds the folder and does not save the form.
  await box.press("Enter");
  await expect(page.getByRole("button", { name: /^Remove Media \/ Kids/ })).toBeVisible();
  await expect(folders).toHaveCount(0);
  await box.fill("");
  await expect(folders).toHaveText(["Media", "Media / Movies", "Media / Series"]);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(folders).toHaveText(["Media", "Media / Series"]);
  // Esc closes the list and not the dialog.
  await box.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(add("Only these folders")).toBeFocused();

  await page.locator("summary", { hasText: "Always hide" }).click();
  await add("Always hide").click();
  await expect(folders).toHaveText(["Media", "Media / Series"]);
  await page.getByRole("button", { name: /^Remove Media \/ Kids/ }).click();
  await expect(folders).toHaveText(["Media", "Media / Kids", "Media / Series"]);
});

test("many titles are rated at once, which can be undone", async ({ page }) => {
  await open(page, { kidFriendly: true, maximumAge: null });
  await addTitleRecords();
  await go(page, "movies?show=wall");
  await page.getByRole("button", { name: "Set the age rating of these titles" }).click();
  const dialog = page.getByRole("dialog", { name: "Age rating" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  await dialog.getByRole("checkbox", { name: /Grim Harbor/ }).uncheck();
  await dialog.getByLabel("New rating").selectOption("All ages");
  await dialog.getByRole("button", { name: "Rate 2 titles" }).click();
  await expect(page.getByText("The age rating of 2 titles was changed")).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo" });

  await switchTo(page, "Kid");
  await expect(names(page)).toHaveText(["Paper Boats", "Unrated Meadow"]);
  await undo.click();
  await expect(names(page)).toHaveText(["Paper Boats"]);
});

test("one title is rated on its page", async ({ page }) => {
  await open(page, { kidFriendly: false, maximumAge: 13 });
  await addTitleRecords();
  await go(page, "title/grim?edit=1");
  await expect(main(page)).toContainText("17+");
  await page.getByRole("button", { name: "Visibility" }).click();
  await expect(page.getByRole("combobox", { name: "Kid" })).toContainText("hidden");
  await page.getByRole("combobox", { name: "Age rating" }).selectOption("10+");
  await expect(page.getByRole("combobox", { name: "Kid" })).toContainText("shown");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(main(page)).toContainText("10+");
});

test("the country of the ratings applies on every device", async ({ page }) => {
  await open(page, null);
  await go(page, "settings");
  await expect(page.getByLabel("Country")).toHaveValue("US");
  await page.getByLabel("Country").selectOption("United Kingdom");
  await expect(page.getByLabel("Country")).toHaveValue("GB");
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByLabel("Country")).toHaveValue("GB");
});

test("a correction keeps a title whose other files are hidden here", async ({ page }) => {
  const hidden = { type: "folder", rootId: "root", path: "Movies" };
  await open(page, { alwaysHide: [hidden] });
  await addTitleRecords();
  const library = `libraries/${await ownerId()}`;
  const file = fileSchema.parse({
    rootId: "root", path: "Kids/meadow.mkv", titleId: "unrated", type: "movie", identifiedBy: "claude", needsReview: true,
    size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
  }); // prettier-ignore
  // Where the app itself keeps this title, so that removing it would show.
  const { unrated, ...titles } = pack(TITLES);
  const updatedAt = new Date();
  const files = { ...pack(FILES), copy: packFile(file) };
  await write({
    [`${library}/files/copy`]: file,
    [`${library}/index/00`]: { titles, files, updatedAt },
    [`${library}/index/${shardOf("unrated")}`]: { titles: { unrated }, updatedAt },
  });
  await switchTo(page, "Kid");
  await go(page, "review");
  await page.getByRole("button", { name: "Change…" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Another Meadow");
  await page.getByText("as typed").click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await switchTo(page, "Me");
  await go(page, "movies?show=wall");
  await expect(names(page)).toHaveCount(4);
  await expect(main(page)).toContainText("Another Meadow");
  await expect(main(page)).toContainText("Unrated Meadow");
});
