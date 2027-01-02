import { expect, test, type Page } from "@playwright/test";
import { episodeOutline, fileSchema, titleSchema, type VideoFile } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** The Windows app's interface on a TV, with nothing but the arrow keys, Enter and Esc. */
const text = "A longer text about what happens in it. ".repeat(6);
const people = { directors: ["Ann Alder"], writers: ["Ben Birch"], actors: ["Cleo Cedar", "Dan Dogwood"] }; // prettier-ignore
const title = (kind: string, name: string, more: object = {}) =>
  titleSchema.parse({
    kind, name, year: 2003, source: "claude", createdAt: 1, updatedAt: 1, genres: ["Comedy", "Drama"],
    overview: text, people, ...more,
  }); // prettier-ignore
const file = (name: string, titleId: string | null, more: Partial<VideoFile> = {}) =>
  fileSchema.parse({
    rootId: "root", path: `${name}.mkv`, titleId, size: 1, modifiedAt: 1, fingerprint: name,
    addedAt: 1, updatedAt: 1, durationSeconds: 2700, height: 1080, ...more,
  }); // prettier-ignore

const episodes = [1, 2].flatMap((season) =>
  Array.from({ length: 9 }, (_, i) => ({
    season, episode: i + 1, name: `Part ${season}.${i + 1}`, airDate: "2003-01-01", overview: text, runtimeMinutes: 45,
  })),
); // prettier-ignore
const filmSeries = { name: "The Films", tmdbId: 7 };
const song = {
  album: { name: "Album", text, page: "https://en.wikipedia.org/wiki/Example" },
  artist: { name: "Band", text },
  lookedAt: 1,
};
const titles = new Map([
  ["m1", title("movie", "Alder", { filmSeries })],
  ["m2", title("movie", "Birch", { filmSeries })],
  ["show", title("series", "Harbor", { outline: episodeOutline(episodes, false, Date.now()) })],
  ["web", title("series", "Reviews", { isWeb: true })],
  ["song", title("music-video", "Song", { performer: "Band", song })],
  ...Array.from(
    { length: 40 },
    (_, i) => [`more${i}`, title("movie", `Movie ${i}`, { year: 1960 + i })] as const,
  ),
]);
const files = new Map([
  ["m1", file("Alder", "m1", { type: "movie" })],
  ["m1b", file("Alder long", "m1", { type: "movie", edition: "Extended" })],
  ["extra", file("Making of", "m1", { type: "movie", role: "featurette" })],
  ["m2", file("Birch", "m2", { type: "movie" })],
  // The second episode is missing.
  ...episodes
    .filter(({ episode }) => episode !== 2)
    .map(
      ({ season, episode }) =>
        [
          `s${season}e${episode}`,
          file(`Harbor ${season}x${episode}`, "show", { type: "episode", season, episode }),
        ] as const,
    ),
  ["copy", file("Harbor copy", "show", { type: "episode", season: 1, episode: 3, height: 720 })],
  ["bonus", file("Harbor bonus", "show", { type: "episode", season: 1, role: "featurette" })],
  ["w1", file("Talk", "web", { type: "episode" })],
  ["w2", file("Another talk", "web", { type: "episode" })],
  ["song", file("Song", "song", { type: "music-video" })],
  ["loose", file("Loose", null)],
  ["ignored", file("Ignored", null)],
  ...Array.from(
    { length: 40 },
    (_, i) => [`more${i}`, file(`Movie ${i}`, `more${i}`, { type: "movie" })] as const,
  ),
]);

let played: string[];
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  played = [];
  await standInForNative(page, () => null, {
    play_video: ({ file: path }: { file: string }) => played.push(path),
    playback_report: () => null,
    playback_saved: () => null,
  });
  await page.addInitScript(() =>
    localStorage.setItem(
      "vlm.localSettings",
      JSON.stringify({ rootLocations: { root: "/videos" } }),
    ),
  );
  const library = await openLibrary(page);
  await write({
    [`${library}/roots/root`]: { name: "Videos", createdAt: 1, updatedAt: 1 },
    [`${library}/settings/ignored`]: { files: { ignored: true }, folders: [] },
    [`${library}/profiles/first/history/h`]: {
      fileId: "m1", titleId: "m1", watchKey: "main", startedAt: Date.now(), watchedSeconds: 600, completed: true,
    },
  }); // prettier-ignore
  const lists = new Map([["show", { episodes, updatedAt: 1 }]]);
  await fill(library, { titles, files, episodes: lists }, titles.keys());
});

async function go(page: Page, address: string) {
  await page.evaluate((to) => (window.location.hash = `#/${to}`), address);
  await expect(page.locator("main h1").first()).toBeAttached();
  await expect(page.getByText("Loading…")).toHaveCount(0);
}

const nameInFocus = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement!;
    return active.getAttribute("aria-label") ?? active.textContent;
  });

test("the arrow keys go through the episodes of a series, and Enter plays one", async ({
  page,
}) => {
  const { keyboard } = page;
  await go(page, "title/show");
  await expect(page.getByRole("button", { name: "Play Part 1.9" })).toBeEnabled();
  const seen: (string | null)[] = [];
  for (let i = 0; i < 60 && seen.at(-1) !== "Play Part 1.9"; i++) {
    await keyboard.press("ArrowDown");
    seen.push(await nameInFocus(page));
    await expect(page.locator(":focus")).toBeInViewport({ ratio: 0.98 });
  }
  const parts = seen.filter((name) => /^Play Part 1\.\d$/.test(name ?? ""));
  expect([...new Set(parts)]).toEqual([1, 3, 4, 5, 6, 7, 8, 9].map((n) => `Play Part 1.${n}`));
  await expect(page.locator("li", { has: page.locator(":focus") })).toBeInViewport({ ratio: 0.98 });
  await keyboard.press("Enter");
  await expect.poll(() => played).toEqual(["/videos\\Harbor 1x9.mkv"]);
  await keyboard.press("ArrowRight");
  expect(await nameInFocus(page)).toBe("Favorite Part 1.9");
  await keyboard.press("ArrowRight");
  expect(await nameInFocus(page)).toBe("Watched Part 1.9");

  // And back up to the top bar.
  for (let i = 0; i < 80 && !(await page.locator(".top-bar :focus").count()); i++)
    await keyboard.press("ArrowUp");
  await expect(page.locator(".top-bar :focus")).toHaveCount(1);
  expect(await page.locator("main").evaluate((main) => main.scrollTop)).toBe(0);
});

test("above the first row are the buttons of the title and the top bar", async ({ page }) => {
  const { keyboard } = page;
  await go(page, "movies");
  await expect(page.locator(".front-row h2")).toBeVisible();
  await expect(page.locator(".now-buttons").getByRole("button", { name: "Play" })).toBeEnabled();
  await keyboard.press("ArrowUp");
  await expect(page.locator(".now-buttons :focus")).toHaveText("Play");
  await keyboard.press("ArrowRight");
  expect(await nameInFocus(page)).toBe("Watched");
  await keyboard.press("ArrowUp");
  await expect(page.locator(".top-bar :focus")).toHaveCount(1);
  await keyboard.press("ArrowDown");
  await expect(page.locator(".now-buttons :focus")).toHaveCount(1);
  await keyboard.press("ArrowDown");
  const name = await page.locator(".front-row h2").textContent();
  await keyboard.press("ArrowRight");
  await expect(page.locator(".front-row h2")).not.toHaveText(name!);
});

test("a list in a form is passed by, and Enter opens it", async ({ page }) => {
  const { keyboard } = page;
  await go(page, "movies?show=wall");
  const sort = page.getByLabel("Sort by");
  const before = await sort.inputValue();
  await sort.focus();
  await keyboard.press("ArrowDown");
  await expect(sort).not.toBeFocused();
  await expect(sort).toHaveValue(before);
  await sort.focus();
  await keyboard.press("Enter");
  await keyboard.press("ArrowDown");
  await keyboard.press("Enter");
  await expect(sort).not.toHaveValue(before);
});

/** Whether the app keeps the browser from acting on this. */
const isTaken = (page: Page, type: "keydown" | "contextmenu", keys: object = {}) =>
  page.evaluate(
    ([name, init]) => {
      const options = { ...init, bubbles: true, cancelable: true };
      const event =
        name === "keydown" ? new KeyboardEvent(name, options) : new MouseEvent(name, options);
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    },
    [type, keys] as const,
  );

test("the browser's print, save and right-click menu never open", async ({ page }) => {
  const print = { key: "p", code: "KeyP", ctrlKey: true };
  const save = { key: "s", code: "KeyS", ctrlKey: true };
  const expectNone = async () => {
    for (const keys of [print, save]) {
      expect(await isTaken(page, "keydown", keys)).toBe(true);
      const { key } = keys;
      const shifted = { ...keys, key: key.toUpperCase(), shiftKey: true };
      expect(await isTaken(page, "keydown", shifted)).toBe(true);
      expect(await isTaken(page, "keydown", { ...keys, key: "פ" })).toBe(true); // Hebrew
    }
    expect(await isTaken(page, "contextmenu")).toBe(true);
  };
  await go(page, "title/m1");
  await expectNone();
  await page.getByRole("searchbox", { name: "Search" }).focus();
  await expectNone();
  for (const key of ["c", "v", "x", "a"]) {
    const keys = { key, code: `Key${key.toUpperCase()}`, ctrlKey: true };
    expect(await isTaken(page, "keydown", keys)).toBe(false);
  }
  await page.locator("main").focus();
  await page.keyboard.press("m");
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
  await expectNone();
  await page.keyboard.press("Escape");
  expect(played).toEqual([]);

  // P alone still plays.
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  await page.keyboard.press("p");
  await expect.poll(() => played).toHaveLength(1);
});

/** What the arrows never get to, from wherever they start on this page or in the open dialog. */
const unreached = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const main = document.querySelector("dialog:modal") ?? document.querySelector("main")!;
    const all = () =>
      [
        ...main.querySelectorAll<HTMLElement>("a[href], button, summary, input, select, textarea"),
      ].filter((one) => one.tabIndex >= 0 && !one.matches(":disabled") && one.checkVisibility());
    main.scrollTop = 0;
    const start = all()[0];
    if (!start) return [];
    const queue = [start];
    const reached = new Set(queue);
    const covered: string[] = [];
    for (const from of queue) {
      for (const key of ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"]) {
        from.focus();
        // Through a long text it takes more than one press.
        for (let press = 0; press < 40; press++) {
          const before = main.scrollTop;
          const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
          document.activeElement!.dispatchEvent(event);
          if (event.defaultPrevented || document.activeElement !== from) break;
          if (key === "ArrowDown") main.scrollTop += 60;
          if (key === "ArrowUp") main.scrollTop -= 60;
          await frame();
          if (main.scrollTop === before) break;
        }
        const to = document.activeElement as HTMLElement;
        if (!main.contains(to) || reached.has(to)) continue;
        reached.add(to);
        queue.push(to);
        const { left, top, width, height } = to.getBoundingClientRect();
        const there = document.elementFromPoint(left + width / 2, top + height / 2);
        if (there && !to.contains(there) && !there.contains(to))
          covered.push(`Covered: ${to.outerHTML.slice(0, 140)}`);
      }
    }
    return [
      ...covered,
      ...all()
        .filter((one) => !reached.has(one))
        .map((one) => one.outerHTML.slice(0, 200)),
    ];
  });

test("the arrow keys reach everything on every page", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const addresses = [
    ..."title/m1 title/show title/web title/song file/loose file/ignored".split(" "),
    ..."movies series web-series music other".split(" ").map((id) => `${id}?show=wall`),
    ..."pick search?q=a performer/Band album/Album".split(" "),
    ..."missing discs favorites wishlist history history/statistics files ignored review identification".split(
      " ",
    ),
    ..."this-pc backup usage settings about".split(" "),
  ];
  // The poster under the mouse is larger, and must not be passed by.
  await page.mouse.move(640, 432);
  const missed: Record<string, string[]> = {};
  for (const address of addresses) {
    await go(page, address);
    await page.waitForTimeout(150);
    const found = await unreached(page);
    if (found.length > 0) missed[address] = found.slice(0, 5);
  }

  const button = (name: string) => page.getByRole("button", { name }).first();
  const edit = async (name: string) => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(button(name)).toBeVisible();
    const found = await unreached(page);
    if (found.length > 0) missed[`Editing, ${name}`] = found.slice(0, 5);
    await button(name).click();
  };
  const opened: [string, () => Promise<void>][] = [
    ["movies?show=wall", () => page.keyboard.press("f")],
    ["movies?show=wall", () => button("Set the age rating").click()],
    ["settings", () => page.keyboard.press("?")],
    ["title/web", () => edit("YouTube…")],
    ["title/m1", () => edit("Film series…")],
    ["title/m1", () => edit("Visibility")],
  ];
  for (const [address, open] of opened) {
    await go(page, address);
    await page.waitForTimeout(150);
    await open();
    await expect(page.locator("dialog:modal")).toBeVisible();
    // Some fields wait for their record.
    await expect(page.locator("dialog:modal select:disabled")).toHaveCount(0);
    const name = await page.locator("dialog:modal").getAttribute("aria-label");
    const found = await unreached(page);
    if (found.length > 0) missed[`${address}, ${name}`] = found.slice(0, 5);
    await page.keyboard.press("Escape");
  }
  expect(missed).toEqual({});
});

/** Counts the clicks that were really started. */
async function countClicks(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const counter = window as unknown as { clicks: number };
    counter.clicks = 0;
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.context.state === "running") counter.clicks++;
      start.apply(this, args);
    };
  });
  return () => page.evaluate(() => (window as unknown as { clicks: number }).clicks);
}

test("a key that moves makes a soft click, unless it is turned off", async ({ page }) => {
  await go(page, "movies?show=wall");
  await expect(page.locator(".grid [data-target]").first()).toBeVisible();
  const clicks = await countClicks(page);
  const press = async (key: string, expected: number) => {
    await page.keyboard.press(key);
    await expect.poll(clicks, { message: key }).toBe(expected);
  };
  await press("ArrowDown", 1);
  await expect(page.locator(".grid [data-target]:focus")).toHaveCount(1);
  await press("ArrowRight", 2);
  await press("End", 3);
  // Nothing to move to, a key that does something else, and the mouse.
  await page.keyboard.press("End");
  await page.keyboard.press("Shift");
  await page.locator("main").hover();
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  expect(await clicks()).toBe(3);
  await press("Home", 4);

  // Held down, it goes on moving but clicks once.
  const before = await nameInFocus(page);
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  expect(await nameInFocus(page)).not.toBe(before);
  await page.waitForTimeout(300);
  expect(await clicks()).toBe(5);

  // The full screen pages and the command box have keys of their own.
  await go(page, "movies");
  await press("ArrowRight", 6);
  await press("Home", 7);
  await page.keyboard.press("Home");
  await press("ArrowUp", 8);
  await page.keyboard.press("Control+k");
  await expect(page.locator("dialog:modal")).toBeVisible();
  await press("ArrowDown", 9);
  await page.keyboard.press("Escape");

  await go(page, "settings");
  const setting = page.getByRole("checkbox", { name: /^Click softly/ });
  await expect(setting).toBeChecked();
  await setting.uncheck();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(300);
  expect(await clicks()).toBe(9);
  // Turning it on lets it be heard.
  await setting.check();
  await expect.poll(clicks).toBe(10);
});
