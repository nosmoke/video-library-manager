import { expect, test, type Page } from "@playwright/test";
import { episodeOutline, fileSchema, titleSchema, type FilmList } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** What is missing from series and film series, and what comes out later. */
const DAY = 86_400_000;
const dayFrom = (days: number) => {
  const at = new Date(Date.now() + days * DAY);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};
const shown = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
const short = (day: string) => shown(day).replace(/ \d{4}$/, "");
const [RECENT, SOON] = [dayFrom(-5), dayFrom(10)];

const episode = (season: number, number: number, airDate: string | null) => ({
  season,
  episode: number,
  name: `Part ${number}`,
  airDate,
  overview: null,
  runtimeMinutes: 45,
});
const episodes = [
  ...[1, 2, 3, 4].map((n) => episode(1, n, "2020-01-01")),
  ...[1, 2].map((n) => episode(2, n, "2021-01-01")),
  episode(3, 1, "2022-01-01"),
  episode(3, 2, RECENT),
  episode(3, 3, SOON),
  episode(3, 4, null),
];
const title = (change: object) =>
  titleSchema.parse({ kind: "movie", source: "tmdb", createdAt: 1, updatedAt: 1, ...change });
const titles = new Map([
  [
    "harbor",
    title({
      kind: "series",
      name: "The Harbor",
      tvmaze: { id: 1 },
      outline: episodeOutline(episodes, false, Date.now()),
    }),
  ],
  [
    "lantern",
    title({
      name: "Lantern",
      year: 1976,
      tmdb: { type: "movie", id: 1, fetchedAt: 1 },
      filmSeries: { name: "Lantern", tmdbId: 7 },
    }),
  ],
]);
const file = (id: string, titleId: string, change: object = {}) =>
  [
    id,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId, size: 1, modifiedAt: 1, fingerprint: id, addedAt: 1, updatedAt: 1, ...change,
    }),
  ] as const; // prettier-ignore
const files = new Map([
  file("e1", "harbor", { type: "episode", season: 1, episode: 1, episodeEnd: 2 }),
  file("e4", "harbor", { type: "episode", season: 1, episode: 4 }),
  file("e31", "harbor", { type: "episode", season: 3, episode: 1 }),
  file("m1", "lantern", { type: "movie" }),
]);
const films = new Map<number, FilmList>([
  [
    7,
    {
      fetchedAt: Date.now(),
      parts: [
        { id: 1, name: "Lantern", date: "1976-05-01", posterPath: null },
        { id: 2, name: "Lantern II", date: "1979-05-01", posterPath: null },
        { id: 3, name: "Lantern Forever", date: null, posterPath: null },
      ],
    },
  ],
]);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  const lists = new Map([["harbor", { episodes, updatedAt: 1 }]]);
  await fill(library, { titles, files, episodes: lists }, titles.keys(), films);
});
const line = (page: Page, text: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: text });

test("one page lists what is missing and what comes out later", async ({ page }) => {
  await page.goto("/#/missing");
  await expect(line(page, "4 episodes")).toContainText("S1 E3, season 2, and S3 E2");
  await expect(line(page, shown(RECENT))).toContainText("S3 E2");
  await expect(line(page, shown(SOON))).toContainText("S3 E3, and 1 later episode");
  await expect(line(page, "No date yet")).toContainText("Lantern Forever");
  await expect(line(page, "1 movie")).toContainText("Lantern II (1979)");
  const width = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return main.scrollWidth - main.clientWidth;
  });
  expect(width).toBe(0);
});

test("Home and the pages of the series and film series say it too", async ({ page }) => {
  await page.goto("/#/home");
  await expect(page.getByText(`S3 E2 · Out ${short(RECENT)}`)).toBeVisible();
  await expect(page.getByText(`S3 E3 · On ${short(SOON)}`)).toBeVisible();
  await page.goto("/#/title/harbor?season=3");
  await expect(page.locator(".missing-here")).toHaveText(
    "Missing4 episodesS1 E3, season 2, and S3 E2",
  );
  await expect(page.locator(".coming-up")).toHaveText(`Coming up${shown(SOON)}S3 E3`);
  await expect(line(page, "Part 2")).toContainText("Not in your library");
  await expect(line(page, "Part 4")).toContainText("Not out yet");

  await page.goto("/#/title/lantern");
  await expect(page.getByText("Movie 1 of 2 in Lantern")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Lantern", exact: true }).click();
  await expect(page.locator(".facts")).toContainText("Film series1 of 2 movies");
  await expect(page.getByRole("link", { name: "Lantern II, 1 May 1979" })).toHaveAttribute(
    "href",
    "https://www.themoviedb.org/movie/2",
  );
  await expect(page.getByRole("link", { name: "Lantern Forever, No date yet" })).toBeVisible();
});

test("a series that is not followed stays out of the row on Home only", async ({ page }) => {
  const announced = page.getByText(`S3 E3 · On ${short(SOON)}`);
  const row = page.getByRole("tab", { name: "Just out and coming up" });
  await page.goto("/#/home");
  await expect(announced).toBeVisible();
  await page.goto("/#/title/lantern");
  const button = page.getByRole("button", { name: "Not following", exact: true });
  await expect(page.getByRole("button", { name: "Wishlist", exact: true })).toBeVisible();
  await expect(button).toBeHidden();

  await page.goto("/#/title/harbor");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".coming-up")).toContainText("S3 E3");
  await expect(page.locator(".missing-here")).toContainText("4 episodes");
  await page.goto("/#/home");
  await expect(page.getByRole("link", { name: "About" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(announced).toBeHidden();
  await page.goto("/#/missing");
  await expect(line(page, shown(SOON))).toContainText("The Harbor");

  await page.goto("/#/title/harbor");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.goto("/#/home");
  await row.click(); // Home opens at the row where it was left.
  await expect(announced).toBeVisible();
});

test("a profile that hides Missing has no such row on Home", async ({ page }) => {
  const row = page.getByRole("tab", { name: "Just out and coming up" });
  await page.goto("/#/home");
  await expect(row).toHaveCount(1);
  await page.goto("/#/settings");
  const category = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await category("Missing").click();
  await expect(category("Missing")).not.toBeChecked();
  await page.goto("/#/home");
  await expect(page.getByRole("tab", { name: "TV series" })).toHaveCount(1);
  await expect(row).toHaveCount(0);
  await page.goto("/#/settings");
  await category("Missing").click();
  await category("TV series").click();
  await expect(category("TV series")).not.toBeChecked();
  await page.goto("/#/missing");
  await expect(line(page, "Lantern Forever")).toBeVisible();
  await expect(line(page, "The Harbor")).toHaveCount(0);
});

test("an ignored episode is not missing", async ({ page }) => {
  await write({
    [`${library}/settings/ignored`]: { files: { e4: true }, folders: [] },
  });
  await page.goto("/#/title/harbor");
  await expect(line(page, "Part 4")).toContainText("Ignored");
  await expect(page.locator(".missing-here")).toContainText("4 episodes");
});

test("a limited profile sees no movies whose rating is not known", async ({ page }) => {
  await page.goto("/#/missing");
  await expect(line(page, "Lantern Forever")).toBeVisible();
  await write({
    [`${library}/profiles/kids`]: {
      name: "Kids",
      limits: { maximumAge: 12, alwaysShow: [{ type: "title", id: "lantern" }] },
      createdAt: 0,
      updatedAt: 0,
    },
  });
  await page.evaluate(
    (key) => localStorage.setItem(key, "kids"),
    `vlm.profile.${library.split("/")[1]}`,
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "Missing and upcoming" })).toBeVisible();
  await expect(line(page, "The Harbor").first()).toBeVisible();
  await expect(line(page, "Lantern Forever")).toBeHidden();
});

test("a series page can show only what is in the library, and remembers it", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/title/harbor");
  const main = page.getByRole("main");
  const seasons = main.getByRole("group", { name: "Seasons" }).getByRole("button");
  const names = main.locator(".episodes > li .file-name");
  const only = main.getByRole("button", { name: "Only episodes I have" });
  await expect(seasons).toHaveText(["1", "2", "3"]);
  await expect(names).toHaveText(["Part 1", "Part 2", "Part 3", "Part 4"]);
  await only.click();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(seasons).toHaveText(["1", "3"]);
  await expect(names).toHaveText(["Part 1", "Part 2", "Part 4"]);
  await expect(main.getByText("3 of 4 episodes")).toBeVisible();

  // A season that is not here cannot stay open.
  await page.goto("/#/title/harbor?season=2");
  await page.reload();
  await expect(names).toHaveText(["Part 1", "Part 2", "Part 4"]);
  if (isMobile) await only.click();
  else await page.keyboard.press("o");
  await expect(names).toHaveText(["Part 1", "Part 2"]);
  await expect(only).toHaveAttribute("aria-pressed", "false");
});
