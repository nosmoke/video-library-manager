import { expect, test, type Page } from "@playwright/test";
import { clearDatabase, list } from "./emulator.ts";
import { openLibrary, write } from "./library.ts";

type Packed = Record<string, unknown[]>;

/** Three episodes of a series, with one missing, and one movie. */
const TITLES: Packed = {
  series: [1, "Example Series"],
  movie: [0, "סרט לדוגמה"],
};
const episode = (number: number) => ["root", `s/${number}.mkv`, 1, "series", 1, null, 1, number];
const FILES: Packed = {
  e1: episode(1),
  e2: episode(2),
  e4: episode(4),
  m: ["root", "m/movie.mkv", 1, "movie", 0],
};

/** Signs in with the library above, and returns the name of the library. */
async function open(page: Page): Promise<string> {
  const library = await openLibrary(page);
  const pack = (packed: Packed) =>
    Object.fromEntries(Object.entries(packed).map(([id, entry]) => [id, JSON.stringify(entry)]));
  await write({
    [`${library}/index/00`]: { titles: pack(TITLES), files: pack(FILES), updatedAt: new Date() },
  });
  // The shortcuts of the profile work once its marks are loaded.
  await go(page, "favorites");
  await expect(page.getByText("0 titles")).toBeVisible();
  await go(page, "home");
  await expect(page.locator("main .front-row")).toBeVisible();
  return library;
}

/** The names on the posters. */
const names = (page: Page) => page.locator("main .card-name");

/** By the address, as a link would. */
const go = (page: Page, id: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), id);

/** Stands in for a poster in focus. */
async function onItem(page: Page, target: string, key: string) {
  await page.evaluate((name) => {
    document.querySelector("#poster")?.remove();
    const poster = document.createElement("button");
    poster.id = "poster";
    poster.dataset.target = name;
    document.querySelector("main")!.append(poster);
    poster.focus();
  }, target);
  await page.keyboard.press(key);
}

test.beforeEach(clearDatabase);

test("each profile has its own favorites, wishlist and history", async ({ page }) => {
  await open(page);
  await onItem(page, "title_movie", "s");
  await expect(page.getByText("Added סרט לדוגמה to favorites")).toBeVisible();
  await onItem(page, "title_series", "l");
  await onItem(page, "title_movie", "w");

  await go(page, "favorites");
  await expect(names(page)).toHaveText(["סרט לדוגמה"]);
  await expect(page.getByRole("img", { name: "Watched" })).toBeVisible();
  await go(page, "wishlist");
  await expect(names(page)).toHaveText(["Example Series"]);
  await go(page, "history");
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.getByText("Marked by hand")).toBeVisible();

  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Add a profile" }).click();
  await page.getByLabel("Name").fill("Ben");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Ben", exact: true }).click();
  await expect(page.getByRole("button", { name: "Switch profile, now Ben" })).toBeVisible();
  for (const id of ["history", "favorites", "wishlist"]) {
    await go(page, id);
    await expect(page.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
  }

  // This device remembers the choice, and the marks are still there for the first profile.
  await page.reload();
  await expect(page.getByRole("button", { name: "Switch profile, now Ben" })).toBeVisible();
  await page.keyboard.press("u");
  await page.locator(".profile-choice").first().click();
  await go(page, "favorites");
  await expect(names(page)).toHaveText(["סרט לדוגמה"]);
});

test("removing a viewing from the history can be undone", async ({ page }) => {
  const library = await open(page);
  const at = (hour: number) => new Date(2020, 0, 5, hour).getTime();
  const viewing = (fileId: string, titleId: string, hour: number) => ({
    fileId, titleId, watchKey: "main", startedAt: at(hour), watchedSeconds: 600, completed: false,
  }); // prettier-ignore
  await write({
    [`${library}/profiles/first/history/a`]: viewing("e1", "series", 20),
    [`${library}/profiles/first/history/b`]: viewing("m", "movie", 19),
    [`${library}/profiles/first/history/c`]: viewing("e2", "series", 18),
  });
  const saved = async () =>
    (await list(`${library}/profiles/first/history`)).map(({ name }) => name.split("/").at(-1));
  const rows = page.locator(".rows li");
  const movie = rows.filter({ hasText: "סרט לדוגמה" });
  const undo = page.getByRole("button", { name: "Undo" });
  await go(page, "history");
  await expect(rows).toHaveCount(3);
  const before = await rows.allTextContents();

  const remove = async () => {
    await movie.getByRole("button", { name: /^Remove/ }).click();
    await expect(page.getByText(/^Removed .*סרט לדוגמה.* from the history$/)).toBeVisible();
    await expect(rows).toHaveCount(2);
    await expect.poll(saved).toEqual(["a", "c"]);
  };
  await remove();
  await undo.click();
  await expect(rows).toHaveText(before);
  await expect.poll(saved).toEqual(["a", "b", "c"]);

  // Also after opening the page again.
  await remove();
  await go(page, "favorites");
  await expect(page.getByText("0 titles")).toBeVisible();
  await go(page, "history");
  await expect(rows).toHaveCount(2);
  await undo.click();
  await expect(rows).toHaveText(before);

  // The statistics count it again.
  await remove();
  await go(page, "history/statistics?year=2020");
  const total = page.locator(".statistics");
  await expect(total).toContainText("20 min");
  await undo.click();
  await expect(total).toContainText("30 min");
});

test("two profiles watch together until it is turned off", async ({ page }) => {
  const library = await openLibrary(page);
  const person = (name: string, createdAt: number) => ({
    name, color: "#e0678f", createdAt, updatedAt: createdAt,
  }); // prettier-ignore
  await write({
    [`${library}/index/00`]: {
      titles: { movie: JSON.stringify([0, "Example Movie"]), two: JSON.stringify([0, "Second"]) },
      files: {
        m: JSON.stringify(["root", "m.mkv", 1, "movie", 0]),
        n: JSON.stringify(["root", "n.mkv", 1, "two", 0]),
      },
      updatedAt: new Date(),
    },
    [`${library}/profiles/ben`]: person("Ben", Date.now() + 1000),
  });
  await go(page, "title/movie");
  await page.keyboard.press("u");
  const dialog = page.getByRole("dialog", { name: "Profiles" });
  await dialog.getByRole("button", { name: "Watch together with Ben" }).click();
  await expect(dialog.getByText(/^What you watch now is saved to .* and Ben\./)).toBeVisible();
  expect(await dialog.evaluate((it) => it.scrollWidth <= it.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  const button = page.getByRole("button", { name: /^Switch profile, now .*, together with Ben$/ });
  await expect(button).toBeVisible();

  const watched = page.getByRole("button", { name: "Watched", exact: true });
  await watched.click();
  await expect(page.getByText("Marked Example Movie as watched for you and Ben")).toBeVisible();
  const viewings = async () => (await list(`${library}/profiles/ben/history`)).length;
  await expect.poll(viewings).toBe(1);
  // It is still on after a restart, and the shortcut turns it off.
  await page.reload();
  await expect(button).toBeVisible();
  await page.keyboard.press("Shift+U");
  await expect(page.getByText("Watching alone again")).toBeVisible();
  await expect(button).toHaveCount(0);
  await go(page, "title/two");
  await expect(page.getByRole("heading", { name: "Second" })).toBeVisible();
  await watched.click();
  await expect(page.getByText("Marked Second as watched", { exact: true })).toBeVisible();

  // Switching to the other profile shows only what was watched together, and is alone.
  await page.keyboard.press("Shift+U");
  await expect(button).toBeVisible();
  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Ben", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Switch profile, now Ben", exact: true }),
  ).toBeVisible();
  await go(page, "history");
  await expect(page.locator(".rows li")).toHaveCount(1);
  await expect(page.locator(".rows li")).toContainText("Example Movie");
});

test("marking a series can be undone, and Home offers the next episode", async ({ page }) => {
  const library = await open(page);
  await onItem(page, "title_series", "w");
  await expect(page.getByText("Marked 3 episodes of Example Series as watched")).toBeVisible();
  // Everything is watched, so there is nothing to continue.
  await expect(page.getByRole("tab", { name: "Continue watching" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  const watched = async () => {
    const items = await list(`${library}/profiles/first/items`);
    const item = items.find(({ name }) => name.endsWith("/title_series"));
    const field = item?.fields.watched as { mapValue: { fields?: object } } | undefined;
    return field ? Object.keys(field.mapValue.fields ?? {}) : null;
  };
  await expect.poll(watched).toEqual([]);

  await onItem(page, "file_e1", "w");
  await page.getByRole("tab", { name: "Continue watching" }).click();
  await expect(page.getByText("Next: S1 E2")).toBeVisible();
  // The website does not play.
  await expect(page.getByRole("button", { name: /^Play/ })).toHaveCount(0);
  await onItem(page, "file_e2", "w");
  await expect(page.getByText("Next: S1 E4")).toBeVisible();
});

test("the website shows where a video was stopped, but does not play it", async ({ page }) => {
  const library = await open(page);
  await write({
    [`${library}/profiles/first/items/title_movie`]: {
      stopped: { main: { fileId: "m", seconds: 2590, durationSeconds: 7200, at: 5 } },
      updatedAt: 5,
      syncedAt: new Date(),
    },
  });
  await page.getByRole("tab", { name: "Resume watching" }).click();
  await expect(page.getByText("Stopped at 43:10 of 2:00:00")).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Play|Resume)/ })).toHaveCount(0);
  await go(page, "movies?show=wall");
  await expect(page.getByRole("img", { name: "Stopped at 43:10 of 2:00:00" })).toBeVisible();
  await go(page, "title/movie");
  await page.getByRole("button", { name: "Remove from Resume watching" }).click();
  await expect(page.getByText("Stopped at")).toHaveCount(0);
});

test("the arrow keys choose a profile", async ({ page }) => {
  const library = await open(page);
  const profile = (name: string, at: number) => ({ name, createdAt: at, updatedAt: at });
  await write({
    [`${library}/profiles/first`]: profile("Ann", 1),
    [`${library}/profiles/second`]: profile("Ben", 2),
    [`${library}/profiles/third`]: profile("Cleo", 3),
  });
  await expect(page.getByRole("button", { name: "Switch profile, now Ann" })).toBeVisible();
  const choice = (name: string) => page.locator(".profile-choice", { hasText: name });
  const dialog = page.getByRole("dialog", { name: "Profiles" });

  await page.keyboard.press("u");
  await expect(page.locator(".profile-choice")).toHaveCount(3);
  await expect(choice("Ann")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(choice("Ann")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(choice("Ben")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(choice("Ben")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Switch profile, now Ben" })).toBeVisible();

  // It opens at the current profile, and the arrows reach the buttons too.
  await page.keyboard.press("u");
  await expect(choice("Ben")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Edit Ben" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Edit Cleo" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("button", { name: "Watch together with Cleo" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(choice("Cleo")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Add a profile" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Switch profile, now Ben" })).toBeVisible();
});

test("a profile is renamed and deleted, but never the last one", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Switch profile" }).click();
  await page.getByRole("button", { name: /^Edit/ }).click();
  await expect(page.getByRole("button", { name: "Delete…" })).toHaveCount(0);
  await page.getByLabel("Name").fill("Ann");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".profile-choice")).toHaveText(["AAnn"]);

  await page.getByRole("button", { name: "Add a profile" }).click();
  await page.getByLabel("Name").fill("Ben");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit Ben" }).click();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("button", { name: "Delete profile" }).click();
  await expect(page.locator(".profile-choice")).toHaveText(["AAnn"]);
});

test("the watched threshold is changed for every device", async ({ page }) => {
  await open(page);
  await go(page, "settings");
  const percent = page.getByLabel(/counts as watched/);
  await expect(percent).toHaveValue("85");
  await percent.fill("70");
  await percent.press("Enter");
  await expect(percent).toHaveValue("70");
  // Out of range is not saved.
  await percent.fill("0");
  await percent.press("Enter");
  await expect(percent).toHaveValue("70");
  await page.reload();
  await expect(percent).toHaveValue("70");
  await expect(page.getByText("Media player")).toHaveCount(0);
});

test("title pages have the buttons, and what is watched can be filtered", async ({ page }) => {
  await open(page);
  await go(page, "title/series");
  const first = page.getByRole("button", { name: "Watched Episode 1" });
  const second = page.getByRole("button", { name: "Watched Episode 2" });
  const colors = (button: typeof first) =>
    button.evaluate((it) => [getComputedStyle(it).backgroundColor, getComputedStyle(it).color]);
  await expect(first).toBeVisible();
  const [ground, sign] = await colors(first);
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  // The check is filled in, and those of the other episodes are not.
  await expect.poll(async () => (await colors(first))[0]).not.toBe(ground);
  expect(await colors(second)).toEqual([ground, sign]);
  const all = page.locator(".item-actions").getByRole("button", { name: "Watched" });
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: /^Play/ })).toHaveCount(0);

  await go(page, "title/movie");
  await page.locator(".item-actions").getByRole("button", { name: "Watched" }).click();
  await go(page, "movies?watched=Watched");
  await expect(names(page)).toHaveText(["סרט לדוגמה"]);
  await go(page, "movies?watched=Not+watched");
  await expect(names(page)).toHaveCount(0);

  // The only movie is watched, so the surprise is the series.
  await go(page, "home");
  await page.keyboard.press("r");
  await expect(page.getByRole("heading", { level: 1, name: "Example Series" })).toBeVisible();
});

test("each file of a movie has its own mark, also when an older version marked the movie", async ({
  page,
}) => {
  const library = await openLibrary(page);
  const files = Object.fromEntries(
    ["Director", "Theatrical"].map((name, i) => [
      `m${i}`,
      JSON.stringify(["root", `m/${name}.mkv`, 1, "movie", 0]),
    ]),
  );
  await write({
    [`${library}/index/00`]: {
      titles: { movie: JSON.stringify([0, "Example Movie"]) },
      files,
      updatedAt: new Date(),
    },
    [`${library}/profiles/first/items/title_movie`]: {
      watched: { main: 9 },
      updatedAt: 9,
      syncedAt: new Date(),
    },
    [`${library}/profiles/first/history/one`]: {
      fileId: "m1",
      titleId: "movie",
      watchKey: "main",
      startedAt: 9,
      completed: true,
    },
  });
  await go(page, "title/movie");
  const movie = page.locator(".item-actions").getByRole("button", { name: "Watched" });
  const first = page.getByRole("button", { name: "Watched Director" });
  const second = page.getByRole("button", { name: "Watched Theatrical" });
  const expectMarks = async (...marks: boolean[]) => {
    for (const [i, button] of [movie, first, second].entries())
      await expect(button).toHaveAttribute("aria-pressed", String(marks[i]));
  };
  // The history knows which one it was.
  await expectMarks(true, false, true);
  await first.click();
  await expectMarks(true, true, true);
  await second.click();
  await expectMarks(true, true, false);
  await first.click();
  await expectMarks(false, false, false);
  await second.click();
  await expectMarks(true, false, true);
  await first.click();
  await movie.click();
  await expectMarks(false, false, false);
  await page.getByRole("button", { name: "Undo" }).click();
  await expectMarks(true, true, true);
  await movie.click();
  await expectMarks(false, false, false);
  await movie.click();
  await expectMarks(true, true, false);
  // A save on its way could arrive after the next test has cleared the database.
  const saved = async () => {
    const items = await list(`${library}/profiles/first/items`);
    const { watched } = items[0]!.fields as { watched: { mapValue: { fields?: object } } };
    return Object.keys(watched.mapValue.fields ?? {}).toSorted();
  };
  await expect.poll(saved).toEqual(["f:m0", "main"]);
});

test("the marks that are on look different in full screen and on the title page", async ({
  page,
}) => {
  await open(page);
  for (const place of ["title/movie", "movies"]) {
    await go(page, place);
    for (const name of ["Watched", "Favorite", "Wishlist"]) {
      const button = page.locator(".item-actions").getByRole("button", { name });
      const background = () => button.evaluate((it) => getComputedStyle(it).backgroundColor);
      await expect(button).toHaveAttribute("aria-pressed", "false");
      const before = await background();
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect.poll(background).toBe("rgb(255, 255, 255)");
      await expect(button.locator(".filled")).toHaveCount(name === "Watched" ? 0 : 1);
      await button.click();
      await expect.poll(background).toBe(before);
    }
  }
});
