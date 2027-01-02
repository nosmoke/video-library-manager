import { expect, test, type Page } from "@playwright/test";
import { episodeInfoSchema, fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** Series that were watched to the end, or not in order. */
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const SEASONS = [
  ["The Pier", "Low Tide", "A Letter", "The Ferry", "Fog"],
  ["Nets", "Salt", "The Bell", "Lanterns", "High Water"],
  ["Anchors", "The Visitor", "Two Boats", "Last Light", "Home Port"],
];
const numbers = SEASONS.flatMap((names, s) =>
  names.map((name, e) => ({ key: `s${s + 1}e${e + 1}`, season: s + 1, episode: e + 1, name })),
);
const SERIES = { done: "Harbor Tales", late: "Night Shift", order: "Paper Town" };
type Id = keyof typeof SERIES;

/** Each series has 15 episodes. In `late`, the fourth of season 2 came after all were watched. */
async function open(page: Page): Promise<string> {
  await clearDatabase();
  const library = await openLibrary(page);
  const ids = Object.keys(SERIES) as Id[];
  const files = new Map(
    ids.flatMap((titleId) =>
      numbers.map(({ key, season, episode, name }) => {
        const addedAt = titleId === "late" && key === "s2e4" ? START + 300 * DAY : START;
        const file = fileSchema.parse({
          rootId: "root", path: `TV/${SERIES[titleId]}/${season}x0${episode} - ${name}.mkv`, titleId,
          type: "episode", season, episode, size: 1, modifiedAt: 1, fingerprint: `${titleId}${key}`,
          addedAt, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 2700, height: 1080,
        }); // prettier-ignore
        return [`${titleId}-${key}`, file] as const;
      }),
    ),
  );
  const titles = new Map(
    ids.map((id) => [
      id,
      titleSchema.parse({
        kind: "series", name: SERIES[id], source: "tmdb", createdAt: 1, updatedAt: 1,
      }), // prettier-ignore
    ]),
  );
  const episodes = numbers.map(({ season, episode, name }) =>
    episodeInfoSchema.parse({ season, episode, name, airDate: `201${season}-03-0${episode}` }),
  );
  const marks = (without: string[], more = {}) => ({
    watched: Object.fromEntries(
      numbers.flatMap(({ key }, at) =>
        without.includes(key) ? [] : [[key, START + (at + 1) * 10 * DAY]],
      ),
    ),
    updatedAt: 1,
    syncedAt: new Date(),
    ...more,
  });
  const itemOf = (id: Id) => `${library}/profiles/first/items/title_${id}`;
  await write({
    ...Object.fromEntries([...files].map(([id, one]) => [`${library}/files/${id}`, one])),
    [itemOf("done")]: marks([], { favoriteEpisodes: { s1e4: 1, s2e3: 1 } }),
    [itemOf("late")]: marks(["s2e4"]),
    [itemOf("order")]: marks(["s1e3", "s2e2", "s2e5", "s3e2", "s3e3", "s3e4", "s3e5"]),
  });
  await fill(
    library,
    { titles, files, episodes: new Map(ids.map((id) => [id, { episodes, updatedAt: 1 }])) },
    titles.keys(),
  );
  return library;
}

/** One series. Seasons 2 and 3 have episodes that are not in the library. */
async function openMissing(page: Page): Promise<string> {
  await clearDatabase();
  const library = await openLibrary(page);
  const all = [
    [1, 1, "One A"], [2, 1, "Two A"], [2, 2, "Two B"], [2, 3, "Two C"], [3, 1, "Three A"],
    [4, 1, "Four A"], [4, 2, "Four B"],
  ] as const; // prettier-ignore
  const files = new Map(
    (["One A", "Two A", "Two B", "Four A"] as const).map((name) => {
      const [season, episode] = all.find((one) => one[2] === name)!;
      const file = fileSchema.parse({
        rootId: "root", path: `TV/Gaps/${season}x0${episode} - ${name}.mkv`, titleId: "gaps",
        type: "episode", season, episode, size: 1, modifiedAt: 1, fingerprint: name,
        addedAt: START, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 2700, height: 1080,
      }); // prettier-ignore
      return [`gaps-${season}-${episode}`, file] as const;
    }),
  );
  const title = titleSchema.parse({
    kind: "series", name: "Gaps", source: "tmdb", createdAt: 1, updatedAt: 1,
  }); // prettier-ignore
  const episodes = all.map(
    ([season, episode, name]) =>
    episodeInfoSchema.parse({
      season, episode, name, airDate: name === "Four B" ? "2999-01-01" : "2015-01-01",
    }), // prettier-ignore
  );
  await write({
    ...Object.fromEntries([...files].map(([id, one]) => [`${library}/files/${id}`, one])),
    [`${library}/profiles/first/items/title_gaps`]: {
      watched: { s1e1: START, s2e1: START }, updatedAt: 1, syncedAt: new Date(),
    },
  }); // prettier-ignore
  await fill(
    library,
    { titles: new Map([["gaps", title]]), files, episodes: new Map([["gaps", { episodes, updatedAt: 1 }]]) },
    ["gaps"],
  ); // prettier-ignore
  return library;
}

const go = (page: Page, id: string) =>
  page.evaluate((to) => (window.location.hash = `#/${to}`), id);
const rows = (page: Page) => page.locator(".episodes > li");
const show = (page: Page, name: RegExp) =>
  page.getByRole("group", { name: "Show" }).getByRole("button", { name });

/** Nothing may be wider than the page. */
const fits = async (page: Page) =>
  expect(await page.locator("main").evaluate((main) => main.scrollWidth <= main.clientWidth)).toBe(
    true,
  );

async function shot(page: Page, name: string, isMobile: boolean) {
  if (!process.env.VLM_SCREENSHOTS) return;
  await page.waitForTimeout(400);
  const path = `${process.env.VLM_SCREENSHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`;
  await page.screenshot({ path });
}

test("a series that was watched to the end offers a surprise and the favorite episodes", async ({
  page,
  isMobile,
}) => {
  const library = await open(page);
  await go(page, "title/done");
  await expect(page.getByText("You have watched all of it.")).toBeVisible();
  await expect(page.getByText(/^Next/)).toHaveCount(0);
  await expect(page.locator(".unwatched")).toHaveCount(0);
  await expect(rows(page).first()).toContainText("Watched 11 Jan 2026");

  const surprise = page.locator(".surprise");
  await page.getByRole("button", { name: "Surprise episode" }).click();
  const first = await surprise.getByRole("link").textContent();
  expect(first).toMatch(/^S\d E\d: [A-Z]/);
  await shot(page, "all-watched", isMobile);
  await surprise.getByRole("button", { name: "Another one" }).click();
  await expect(surprise.getByRole("link")).not.toHaveText(first!);
  await fits(page);
  // Its name leads to its place in the list.
  const other = (await surprise.getByRole("link").textContent())!.split(": ")[1]!;
  await surprise.getByRole("link").click();
  await expect(page.locator(".wanted .file-name")).toHaveText(other);

  await show(page, /^Favorites/).click();
  await expect(rows(page).locator(".file-name")).toHaveText(["The Ferry", "The Bell"]);
  await expect(rows(page).locator(".episode-number")).toHaveText(["S1 E4", "S2 E3"]);
  await shot(page, "favorite-episodes", isMobile);
  await page.getByRole("button", { name: "Favorite The Ferry" }).click();
  await expect(rows(page)).toHaveCount(1);
  await show(page, /^All episodes/).click();
  // The surprise can have led to any season.
  await page.getByRole("button", { name: "Season 1", exact: true }).click();
  await page.getByRole("button", { name: "Favorite Fog" }).click();
  await expect(show(page, /^Favorites/)).toHaveText("Favorites (2)");
  const starred = async () => {
    const items = await list(`${library}/profiles/first/items`);
    const item = items.find(({ name }) => name.endsWith("/title_done"))!;
    const { mapValue } = item.fields.favoriteEpisodes as { mapValue: { fields: object } };
    return Object.keys(mapValue.fields).toSorted();
  };
  await expect.poll(starred).toEqual(["s1e5", "s2e3"]);
});

test("an episode that came late is on Home until it is watched or passed on", async ({
  page,
  isMobile,
}) => {
  await open(page);
  await go(page, "home");
  const row = page.getByRole("tab", { name: "Continue watching" });
  await row.click();
  await expect(row).toContainText("1 of 2");
  await expect(page.locator(".front-row h2")).toHaveText("Night Shift");
  await expect(page.getByText("Now in your library: S2 E4")).toBeVisible();
  await shot(page, "home-late", isMobile);
  await go(page, "title/late");
  await expect(page.getByText("S2 E4 is now in your library.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Season 2", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Season 2", exact: true }).click();
  await expect(page.locator(".unwatched .file-name")).toHaveText(["Lanterns"]);
  await shot(page, "late", isMobile);
  await fits(page);

  await page.getByRole("button", { name: "Not interested in S2 E4" }).click();
  await expect(page.getByText("S2 E4 is now in your library.")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("S2 E4 is now in your library.")).toBeVisible();
  await page.getByRole("button", { name: "Not interested in S2 E4" }).click();
  // It still says that it is not watched, but Home does not.
  await expect(page.locator(".unwatched .file-name")).toHaveText(["Lanterns"]);
  await go(page, "home");
  await row.click();
  await expect(row).toContainText("1 of 1");
});

test("episodes that were skipped stand out, and can be shown alone in their seasons", async ({
  page,
  isMobile,
}) => {
  await open(page);
  await go(page, "title/order");
  await expect(page.getByText("3 earlier episodes are not watched yet")).toBeVisible();
  await page.getByRole("button", { name: "Season 2", exact: true }).click();
  await expect(page.locator(".unwatched .file-name")).toHaveText(["Salt", "High Water"]);
  await shot(page, "any-order", isMobile);
  await fits(page);
  // A season is only its number, and the filter keeps the seasons that have something left.
  const seasons = page.getByRole("group", { name: "Seasons" }).getByRole("button");
  await expect(seasons).toHaveText(["1", "2", "3"]);
  await show(page, /^Not watched/).click();
  await expect(show(page, /^Not watched/)).toHaveText("Not watched (7)");
  await expect(seasons).toHaveText(["1", "2", "3"]);
  await expect(rows(page).locator(".file-name")).toHaveText(["Salt", "High Water"]);
  await rows(page).last().scrollIntoViewIfNeeded();
  await shot(page, "not-watched", isMobile);
  await seasons.first().click();
  await expect(rows(page).locator(".file-name")).toHaveText(["A Letter"]);
  // The last one of a season takes the season out of the list, and the next one opens.
  await page.getByRole("button", { name: "Watched A Letter" }).click();
  await expect(seasons).toHaveText(["2", "3"]);
  await expect(rows(page).locator(".file-name")).toHaveText(["Salt", "High Water"]);
  // Home goes on after the last one, and says nothing about those that were skipped.
  await go(page, "home");
  const row = page.getByRole("tab", { name: "Continue watching" });
  await row.click();
  await expect(page.locator(".front-row")).toContainText(/Next: S\d E\d|Now in your library/);
});

test("the Windows app plays what came late and the surprise, and keeps the place", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "scan", "The website does not play");
  const played: string[] = [];
  await standInForNative(page, () => null, {
    play_video: ({ file }: { file: string }) => played.push(file),
    playback_report: () => ({
      openSeconds: 2700, handedOver: false, playedSeconds: 2690, furthestSeconds: 2690,
      stoppedSeconds: 2690, durationSeconds: 2700,
    }), // prettier-ignore
    playback_saved: () => null,
  });
  await page.addInitScript(() =>
    localStorage.setItem(
      "vlm.localSettings",
      JSON.stringify({ rootLocations: { root: "/videos" } }),
    ),
  );
  const library = await open(page);
  await go(page, "home");
  await page.getByRole("tab", { name: "Continue watching" }).click();
  await page.getByRole("button", { name: "Play S2 E4" }).click();
  await expect(page.getByText("Marked Night Shift S2 E4 as watched")).toBeVisible();
  expect(played.at(-1)).toContain("2x04 - Lanterns.mkv");

  await go(page, "title/done");
  await page.getByRole("button", { name: "Surprise episode" }).click();
  await page
    .locator(".surprise")
    .getByRole("button", { name: /^Play S/ })
    .click();
  await expect(page.getByText(/^Marked Harbor Tales .* as watched$/)).toBeVisible();

  // An old episode of a series with skipped ones does not change what is next.
  await go(page, "title/order");
  await expect(page.getByRole("button", { name: "Play next: S3 E2" })).toBeVisible();
  await page.getByRole("button", { name: "Season 1", exact: true }).click();
  await page.getByRole("button", { name: "Play The Pier" }).click();
  await expect(page.getByText("Marked Paper Town S1 E1 as watched")).toBeVisible();
  const first = async () => {
    const items = await list(`${library}/profiles/first/items`);
    return JSON.stringify(
      items.find(({ name }) => name.endsWith("/title_order"))!.fields.firstWatched,
    );
  };
  await expect.poll(first).toContain("s1e1");
  await expect(page.getByRole("button", { name: "Play next: S3 E2" })).toBeVisible();
});

test("what is not watched and what is here can be chosen together", async ({ page, isMobile }) => {
  const library = await openMissing(page);
  await go(page, "title/gaps");
  const seasons = page.getByRole("group", { name: "Seasons" }).getByRole("button");
  const names = rows(page).locator(".file-name");
  const only = page.getByRole("button", { name: "Only episodes I have" });
  await expect(seasons).toHaveText(["1", "2", "3", "4"]);
  // Season 1 was watched. The last episode of season 4 is not out yet.
  await show(page, /^Not watched/).click();
  await expect(show(page, /^Not watched/)).toHaveText("Not watched (4)");
  await expect(seasons).toHaveText(["2", "3", "4"]);
  await seasons.nth(0).click();
  await expect(names).toHaveText(["Two B", "Two C"]);
  await seasons.nth(2).click();
  await expect(names).toHaveText(["Four A"]);
  await seasons.nth(0).click();
  await only.click();
  await expect(show(page, /^Not watched/)).toHaveText("Not watched (2)");
  await expect(seasons).toHaveText(["2", "4"]);
  await expect(names).toHaveText(["Two B"]);
  await rows(page).last().scrollIntoViewIfNeeded();
  await shot(page, "both-filters", isMobile);
  await fits(page);
  await show(page, /^All episodes/).click();
  await expect(seasons).toHaveText(["1", "2", "4"]);
  await expect(names).toHaveText(["Two A", "Two B"]);

  await write({
    [`${library}/profiles/first/items/title_gaps`]: {
      watched: { s1e1: START, s2e1: START, s2e2: START, s4e1: START }, updatedAt: 2, syncedAt: new Date(),
    },
  }); // prettier-ignore
  await show(page, /^Not watched/).click();
  await expect(page.getByText("You have watched everything that is here.")).toBeVisible();
  await expect(seasons).toHaveCount(0);
});
