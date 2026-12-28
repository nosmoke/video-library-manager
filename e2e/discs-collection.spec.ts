import { expect, test, type Page } from "@playwright/test";
import {
  discShardOf,
  episodeListSchema,
  episodeOutline,
  fileSchema,
  packDisc,
  titleSchema,
  type Disc,
  type DiscMatch,
} from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** The discs from DVD Profiler, on the website: they were added with the Windows app. */
const title = (change: object) =>
  titleSchema.parse({ kind: "movie", source: "tmdb", createdAt: 1, updatedAt: 1, ...change });
const tmdb = (type: string, id: number) => ({ type, id, fetchedAt: 1 });
const titles = new Map([
  [
    "lantern",
    title({
      name: "Lantern",
      year: 1976,
      minimumAge: 8,
      tmdb: { ...tmdb("movie", 1), posterPath: "/lantern.jpg" },
    }),
  ],
  ["signal", title({ name: "Signal", year: 1980, tmdb: tmdb("movie", 2) })],
  ["compass", title({ name: "Compass", year: 1990, genres: ["Drama"], tmdb: tmdb("movie", 20) })],
  ["harbor", title({ kind: "series", name: "The Harbor", year: 1980, tmdb: tmdb("tv", 9) })],
]);
const file = (id: string, titleId: string, change: object = {}) =>
  [
    id,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId, size: 1, modifiedAt: 1, fingerprint: id, addedAt: 1, updatedAt: 1, ...change,
    }),
  ] as const; // prettier-ignore
const files = new Map([
  file("m1", "lantern", { type: "movie" }),
  file("s1", "signal", { type: "movie" }),
  file("e1", "harbor", { type: "episode", season: 1, episode: 1 }),
]);

const disc = (name: string, match: Partial<DiscMatch>, change: Partial<Disc> = {}): Disc => ({
  title: name,
  originalTitle: null,
  edition: null,
  year: 1976,
  minutes: 100,
  count: 1,
  formats: ["DVD"],
  number: null,
  boxSet: null,
  seasons: [],
  isSeries: false,
  isSet: false,
  match: { title: null, posterPath: null, doubt: null, lookedOn: 1, ...match },
  ...change,
});
const discs: Record<string, Disc> = {
  "001.4": disc("Lantern: Anniversary Edition", { title: "m1" }, {
    formats: ["Blu-ray", "3D Blu-ray", "4K Blu-ray"], edition: "Steelbook", number: "17", boxSet: "Lights",
  }),
  "002": disc("Lantern", { title: "m1" }),
  "003": disc("The Harbor: Season 2", { title: "t9" }, { seasons: [2], isSeries: true, count: 4 }),
  "004": disc("Compass", { title: "m20" }, { year: 1990 }),
  "005": disc("Two Lights", { doubt: "set" }, { isSet: true }),
}; // prettier-ignore

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
  const shards: Record<string, { discs: Record<string, string>; updatedAt: Date }> = {};
  for (const [id, each] of Object.entries(discs)) {
    const shard = (shards[`${library}/discs/${discShardOf(id)}`] ??= {
      discs: {},
      updatedAt: new Date(),
    });
    shard.discs[id] = packDisc(each);
  }
  await write(shards);
});

/** Two seasons of The Harbor, of which the second is on disc. The last episode is not out yet. */
const harbor = episodeListSchema.parse({
  updatedAt: 1,
  episodes: [
    [1, 1, "1980-01-01"], [1, 2, "1980-01-08"],
    [2, 1, "1981-01-01"], [2, 2, "1981-01-08"], [2, 3, "2999-01-01"],
  ].map(([season, episode, airDate]) => ({ season, episode, airDate, name: `Part ${season}.${episode}` })),
}); // prettier-ignore

const names = (page: Page) => page.locator("main .grid .card-name");
const show = (page: Page, name: RegExp) =>
  page.getByRole("group", { name: "Show" }).getByRole("button", { name });

test("the Discs page tells what is only on disc", async ({ page }) => {
  await page.goto("/#/discs");
  await expect(names(page)).toHaveText(["Compass"]);
  await show(page, /Also a video 2/).click();
  await expect(names(page)).toHaveText(["The Harbor", "Lantern"]);
  await expect(page.locator(".card", { hasText: "Lantern" })).toContainText(
    "4K Blu-ray + 3D Blu-ray + Blu-ray",
  );
  await page.getByLabel("Format").selectOption("3D Blu-ray");
  await expect(names(page)).toHaveText(["Lantern"]);
  await page.getByLabel("Format").selectOption("");
  await show(page, /All 4/).click();
  await page.getByRole("searchbox", { name: "Find a disc" }).fill("lights");
  await expect(names(page)).toHaveText(["Lantern", "Two Lights"]);
  // The website cannot reach DVD Profiler, and does not offer it.
  await expect(page.getByRole("button", { name: /DVD Profiler/ })).toHaveCount(0);
  await page.goto("/#/dvd-profiler");
  await expect(page.getByRole("heading", { name: "DVD Profiler" })).toHaveCount(0);
  await page.goto("/#/discs");
  const width = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return main.scrollWidth - main.clientWidth;
  });
  expect(width).toBe(0);
});

test("the page of a title lists its discs", async ({ page }) => {
  await page.goto("/#/title/lantern");
  const own = page.locator(".file-list", { hasText: "Physical copy" });
  await expect(own.locator("ul > li", { hasText: "Steelbook" }).first()).toContainText("No. 17");
  await expect(own).toContainText("In the box set Lights");
  await expect(page.locator(".file-list h2").first()).toHaveText("Physical copy");
  await expect(page.locator(".hero .facts").nth(1)).toHaveText(
    "On 4K Blu-ray + 3D Blu-ray + Blu-ray + DVD",
  );
  await page.goto("/#/title/harbor");
  await expect(page.locator(".file-list", { hasText: "Physical copy" })).toContainText("Season 2");
});

test("titles are filtered by their physical copies", async ({ page }) => {
  await page.goto("/#/movies?show=wall");
  await expect(names(page)).toHaveText(["Compass", "Lantern", "Signal"]);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await expect(filters.getByRole("group", { name: "Physical copy" }).locator(".option")).toHaveText(
    [
      "Any physical copy 2",
      "4K Blu-ray 1",
      "3D Blu-ray 1",
      "Blu-ray 1",
      "DVD 2",
      "No physical copy 1",
    ],
  );
  await filters.getByLabel("No physical copy").check();
  await filters.getByRole("button", { name: "Show 1" }).click();
  await expect(names(page)).toHaveText(["Signal"]);
  await page.getByRole("button", { name: "Remove the filter Physical copy" }).click();
  await page.goto("/#/movies?physical=3D+Blu-ray");
  await expect(names(page)).toHaveText(["Lantern"]);
  await page.goto("/#/movies?video=Yes");
  await expect(names(page)).toHaveText(["Lantern", "Signal"]);
});

test("what is only on disc is among the movies, and the main view tells what is on disc", async ({
  page,
}) => {
  await page.route("https://image.tmdb.org/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>',
    }),
  );
  await page.goto("/#/movies?show=wall");
  await expect(names(page)).toHaveText(["Compass", "Lantern", "Signal"]);
  const card = (name: string) => page.locator("main .card", { hasText: name });
  await expect(card("Compass").getByTitle("On DVD")).toBeVisible();
  await expect(card("Lantern").getByTitle(/^Also on 4K Blu-ray/)).toBeVisible();
  await expect(card("Signal").locator(".badge")).toHaveCount(0);
  // One line in a corner, also over a poster with a picture.
  const badge = await card("Lantern").locator(".badge").boundingBox();
  expect(badge!.height).toBeLessThan(30);

  await page.goto("/#/movies");
  const now = page.locator(".front-row .now");
  // The discs come last, so that they do not hide which videos are new.
  await expect(page.getByRole("tab", { selected: true })).toContainText("1 of 2");
  await page.getByRole("tab", { name: "A to Z" }).click();
  await expect(now.getByRole("heading")).toHaveText("Compass");
  await expect(now.locator(".facts")).toContainText("On DVD");
  await expect(now.locator(".facts")).toContainText("1:40:00");
  await expect(now.getByRole("button", { name: /Play/ })).toHaveCount(0);

  await now.getByRole("link", { name: "About" }).click();
  await expect(page.locator(".file-list h2")).toHaveText("Physical copy");
  await expect(page.getByText("Not in your library")).toHaveCount(0);
  const watched = page.getByRole("button", { name: "Watched", exact: true });
  await watched.click();
  await expect(watched).toHaveAttribute("aria-pressed", "true");
});

test("a person says what is on a disc, and can take it back", async ({ page }) => {
  await page.goto("/#/discs?show=check");
  await names(page).filter({ hasText: "Two Lights" }).click();
  await expect(page.getByText("This is a box set")).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Name").fill("lantern");
  await page.getByRole("checkbox", { name: /Lantern/ }).check();
  await page.getByLabel("Name").fill("harbor");
  await page.getByRole("checkbox", { name: /The Harbor/ }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Also a video in your library.")).toHaveCount(2);
  await page.goto("/#/title/lantern");
  await expect(page.locator(".file-list", { hasText: "Physical copy" })).toContainText(
    "Two Lights",
  );

  // The disc itself is still there, for the next update from DVD Profiler.
  const stored = await list(`${library}/discs`);
  expect(JSON.stringify(stored)).toContain("Two Lights");
  await page.goto("/#/disc/005?edit=1");
  await page.getByRole("button", { name: "Take back my answer" }).click();
  await expect(page.getByText("This is a box set")).toBeVisible();
});

test("a profile with limits sees only the discs of what it may see", async ({ page }) => {
  const [profile] = await list(`${library}/profiles`);
  const limits = { maximumAge: 10, kidFriendly: true, alwaysShow: [], alwaysHide: [] };
  await write({
    [profile!.name.split("/documents/")[1]!]: {
      name: "Kid", color: "#5b8def", createdAt: 1, updatedAt: 2, limits: { filter: null, ...limits },
    },
  }); // prettier-ignore
  await page.goto("/#/discs?show=all");
  await expect(names(page)).toHaveText(["Lantern"]);
  await page.goto("/#/disc/004");
  await expect(page.getByRole("heading", { name: "No disc here" })).toBeVisible();
});

test("episodes and seasons on disc are marked as watched, beside those with a video", async ({
  page,
}) => {
  const episodes = new Map([["harbor", harbor]]);
  await fill(library, { titles, files, episodes }, titles.keys());
  await page.goto("/#/title/harbor");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const season = (name: string) =>
    page.getByRole("group", { name: "Seasons" }).getByRole("button", { name });
  const isOn = (name: string, on: boolean) =>
    expect(button(name)).toHaveAttribute("aria-pressed", String(on));

  // Only what is here can be marked in the first season, and it is all that the button needs.
  await expect(page.getByText("Part 1.2")).toBeVisible();
  await expect(button("Watched Part 1.2")).toHaveCount(0);
  await button("Watched all of Season 1").click();
  await expect(page.getByText("Marked 1 episode of The Harbor, Season 1 as watched")).toBeVisible();
  await isOn("Watched Part 1.1", true);
  await isOn("Watched all of Season 1", true);

  await season("Season 2").click();
  await isOn("Watched all of Season 2", false);
  await expect(button("Watched Part 2.3")).toHaveCount(0);
  await button("Watched Part 2.1").click();
  await isOn("Watched Part 2.1", true);
  await isOn("Watched all of Season 2", false);
  await button("Watched Part 2.2").click();
  await isOn("Watched all of Season 2", true);
  await page.reload();
  await isOn("Watched all of Season 2", true);
  await button("Watched all of Season 2").click();
  await isOn("Watched Part 2.1", false);
  await button("Undo").click();
  await isOn("Watched Part 2.1", true);

  // Those that were marked one by one are in the history, the latest first.
  await page.goto("/#/history");
  const rows = page.locator(".rows li");
  await expect(rows.locator("bdi")).toHaveText(["The Harbor S2 E2", "The Harbor S2 E1"]);
  await expect(rows.first()).toContainText("Marked by hand");
  await page.goto("/#/title/harbor");
  await season("Season 2").click();
  await button("Watched Part 2.2").click();
  await isOn("Watched Part 2.2", false);
  await page.goto("/#/history");
  await expect(rows.locator("bdi")).toHaveText(["The Harbor S2 E1"]);
});

test("each season of a series that is only on disc can be marked", async ({ page }) => {
  const episodes = new Map([["harbor", harbor]]);
  const others = new Map([...files].filter(([id]) => id !== "e1"));
  await fill(library, { titles, files: others, episodes }, titles.keys());
  await page.goto("/#/title/harbor");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  // Only the second season is on disc, so that is what comes next.
  await button("Watched Part 1.1").click();
  await expect(page.getByText("Next is S2 E1, which is on disc.")).toContainText(
    "Not in your library before that: S1 E2.",
  );
  await button("Watched all of Season 1").click();
  await expect(button("Watched Part 1.2")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Next is S2 E1, which is on disc.")).toBeVisible();
});

test("Home continues a series on disc, and marks its next episode as watched", async ({ page }) => {
  // The outline is what the app knows without opening the page.
  const outline = episodeOutline(harbor.episodes, false, Date.now());
  const known = new Map(titles).set("harbor", { ...titles.get("harbor")!, outline });
  const episodes = new Map([["harbor", harbor]]);
  await fill(library, { titles: known, files, episodes }, titles.keys());
  await page.goto("/#/title/harbor");
  const mark = (number: string) =>
    page.getByRole("button", { name: `Mark ${number} as watched`, exact: true });
  await expect(page.getByText("Part 1.1")).toBeVisible();
  // The first episode is a video.
  await expect(mark("S1 E1")).toHaveCount(0);
  await page.getByRole("button", { name: "Watched Part 1.1", exact: true }).click();
  await expect(mark("S2 E1")).toBeVisible();

  await page.goto("/#/home");
  const row = page.getByRole("tab", { name: "Continue watching" });
  await row.click();
  const now = page.locator(".front-row .now");
  await expect(now.getByRole("heading")).toHaveText("The Harbor");
  await expect(now.locator(".facts")).toContainText("Next: S2 E1 on disc");
  // It fits on one line, and beside or above the other buttons.
  const box = await mark("S2 E1").boundingBox();
  expect(box!.height).toBeLessThan(60);
  await mark("S2 E1").click();
  await expect(page.getByText("Marked The Harbor S2 E1 as watched")).toBeVisible();
  await expect(now.locator(".facts")).toContainText("Next: S2 E2 on disc");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(now.locator(".facts")).toContainText("Next: S2 E1 on disc");
  await mark("S2 E1").click();
  await mark("S2 E2").click();
  // The next one is not out yet.
  await expect(row).toHaveCount(0);
  await page.goto("/#/title/harbor");
  await expect(page.getByText(/Next is S2 E3, expected on/)).toBeVisible();
});
