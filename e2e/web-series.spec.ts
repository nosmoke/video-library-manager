import { expect, test, type Page } from "@playwright/test";
import { fileSchema, sharedSettingsSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** A web series with and without numbers, a television series, and shorts that belong together. */
const title = (kind: string, name: string, fields: object = {}) =>
  titleSchema.parse({ kind, name, source: "claude", createdAt: 1, updatedAt: 1, ...fields });
const file = (path: string, titleId: string, type: string, fields: object = {}) =>
  fileSchema.parse({
    rootId: "root", path, titleId, type, size: 1, modifiedAt: 1, fingerprint: path, addedAt: 1,
    updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 95, ...fields,
  }); // prettier-ignore

const titles = new Map([
  ["reviews", title("series", "Lantern Reviews", { isWeb: true })],
  ["harbor", title("series", "Harbor")],
  ["o1", title("short", "Meadow, Told by Otters")],
  ["o2", title("short", "Castle, Told by Otters")],
  ["lamp", title("short", "Lamp")],
]);
const files = new Map([
  ["r1", file("Clips/Lantern Reviews - The Mill.mp4", "reviews", "episode")],
  ["r2", file("Clips/2015-03-24 Lantern Reviews - The Ferry.mp4", "reviews", "episode")],
  ["r3", file("Clips/2014-01-02 Lantern Reviews - The Tower.mp4", "reviews", "episode")],
  ["h1", file("TV/Harbor.S01E01.mkv", "harbor", "episode", { season: 1, episode: 1 })],
  ["f1", file("Shorts/Meadow - Told by Otters.mp4", "o1", "short")],
  ["f2", file("Shorts/Castle - Told by Otters.mp4", "o2", "short")],
  ["f3", file("Shorts/Lamp.mp4", "lamp", "short")],
]);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await write(Object.fromEntries([...files].map(([id, f]) => [`${library}/files/${id}`, f])));
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});
const cards = (page: Page) => page.locator("main .card-name");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`,
    });
};

test("web series have a section, and list their videos by date and name", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/web-series?show=wall");
  await expect(cards(page)).toHaveText(["Lantern Reviews"]);
  await expect(page.locator("main .card-more")).toHaveText("3 videos");
  await page.locator("main .card").click();
  await expect(page.locator(".facts").first()).toContainText("Web series");
  await expect(page.locator(".file-list .file-name")).toHaveText([
    "The Tower",
    "The Ferry",
    "The Mill",
  ]);
  await expect(page.getByText("Episode not known")).toBeHidden();
  await shot(page, "page", isMobile);
  await page.goto("/#/series?show=wall");
  await expect(cards(page)).toHaveText(["Harbor"]);
});

test("a person moves a series to the web and back", async ({ page }) => {
  await page.goto("/#/title/harbor?edit=1");
  await page.getByRole("button", { name: "Move to Web series" }).click();
  await expect(page.locator(".facts").first()).toContainText("Web series");
  await page.goto("/#/web-series?show=wall");
  await expect(cards(page)).toHaveText(["Harbor", "Lantern Reviews"]);
  const saved = (await list(`${library}/titles`)).find(({ name }) => name.endsWith("/harbor"))!;
  expect(JSON.stringify(saved.fields.userFields)).toContain("isWeb");
  await page.goto("/#/title/harbor?edit=1");
  await page.getByRole("button", { name: "Move to TV series" }).click();
  await expect(page.locator(".facts").first()).toContainText("TV series");
});

test("a person groups shorts into a new web series", async ({ page, isMobile }) => {
  await page.goto("/#/shorts?show=wall");
  await page.getByRole("button", { name: "Choose titles to group into a series" }).click();
  const group = page.getByRole("button", { name: "Group into a series…" });
  await expect(group).toBeDisabled();
  await page.getByRole("checkbox", { name: /Meadow/ }).click();
  await page.getByRole("checkbox", { name: /Castle/ }).click();
  await expect(page.getByText("2 titles chosen")).toBeVisible();
  await shot(page, "choose", isMobile);
  await group.click();
  const dialog = page.getByRole("dialog", { name: "Group into a series" });
  await expect(dialog.getByLabel("Kind")).toHaveValue("web-series");
  await dialog.getByLabel("Title").fill("Told by Otters");
  await dialog.getByRole("radio", { name: "Use “Told by Otters” as typed" }).check();
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(heading(page, "Told by Otters")).toBeVisible();
  await expect(page.locator(".file-list .file-name")).toHaveText(["Castle", "Meadow"]);
  await page.goto("/#/shorts?show=wall");
  await expect(cards(page)).toHaveText(["Lamp"]);
  await expect.poll(async () => (await list(`${library}/titles`)).length).toBe(4);
});

test("grouping files shows what they are identified as now", async ({ page, isMobile }) => {
  const harbor = title("series", "Harbor", { year: 2006, episodeNames: ["1x1 The Kite"] });
  const own = {
    titles: new Map([...titles, ["harbor", harbor]]),
    files: new Map([
      ...files,
      ["x1", fileSchema.parse({ ...files.get("h1"), path: "TV/Unsorted.mkv", titleId: null })],
    ]),
    episodes: new Map(),
  };
  await fill(library, own, own.titles.keys());
  await page.goto("/#/files");
  const group = page.getByRole("button", { name: "Group into a series…" });
  const now = page.getByRole("region", { name: "Identified now as" }).getByRole("listitem");
  await page.getByRole("checkbox", { name: /Harbor/ }).click();
  await group.click();
  await expect(now).toHaveText(["Harbor (2006) · TV series · Season 1, episode 1 · The Kite"]);
  await expect(page.getByRole("dialog").getByLabel("Title")).toHaveValue("");
  await shot(page, "identified-one", isMobile);
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("checkbox", { name: /The Mill/ }).click();
  await page.getByRole("checkbox", { name: /The Ferry/ }).click();
  await page.getByRole("checkbox", { name: /Unsorted/ }).click();
  await group.click();
  await expect(now).toHaveCount(3);
  await expect(now.first()).toHaveText("Lantern Reviews · Web series · 2 files");
  await expect(now.filter({ hasText: "Harbor" })).toHaveText("Harbor (2006) · TV series · 1 file");
  await expect(now.filter({ hasText: "Nothing yet" })).toHaveText("Nothing yet · 1 file");
  await shot(page, "identified-several", isMobile);
});

test("a person puts different videos on one page of Other, and adds one later", async ({
  page,
  isMobile,
}) => {
  const clip = (name: string, titleId: string) =>
    file(`Sketches/Dana Finch/${name}.mp4`, titleId, "other");
  const own = {
    titles: new Map([
      ...titles,
      ...["c1", "c2", "c3"].map((id) => [id, title("other", `Clip ${id}`)] as const),
    ]),
    files: new Map([
      ...files,
      ["k1", clip("01 - Dana Finch Live - The Boat", "c1")],
      ["k2", clip("02 - The Kite", "c2")],
      ["k3", clip("03 - The Pond (2012)", "c3")],
    ]),
    episodes: new Map(),
  };
  await write(Object.fromEntries([...own.files].map(([id, f]) => [`${library}/files/${id}`, f])));
  await fill(library, own, own.titles.keys());
  await page.goto("/#/files");
  await page.getByRole("checkbox", { name: /The Boat/ }).click();
  await page.getByRole("checkbox", { name: /The Kite/ }).click();
  await page.getByRole("button", { name: "Group into a series…" }).click();
  const group = page.getByRole("dialog", { name: "Group into a series" });
  await group.getByLabel("Kind").selectOption("Other");
  await group.getByLabel("Title").fill("Dana Finch");
  await group.getByRole("radio", { name: "Use “Dana Finch” as typed" }).check();
  await group.getByRole("button", { name: "Save" }).click();

  await expect(heading(page, "Dana Finch")).toBeVisible();
  const rows = page.locator(".file-list .file-name");
  await expect(rows).toHaveText([/The Boat$/, /The Kite$/]);
  await expect(page.getByRole("heading", { name: "Videos", exact: true })).toBeVisible();
  await expect(page.locator(".facts").first()).toContainText("2 videos");
  // Each has a mark of its own.
  await page
    .locator(".file-list li")
    .first()
    .getByRole("button", { name: /watched/i })
    .click();
  await expect(page.locator(".file-list [aria-pressed=true]")).toHaveCount(1);

  await page.goto("/#/title/c3?edit=1");
  await page.getByRole("button", { name: "Change what this is…" }).click();
  const single = page.getByRole("dialog", { name: "What is this?" });
  await single.getByLabel("Title").fill("Dana");
  await single.getByRole("radio", { name: /Dana Finch.*In your library/ }).check();
  await single.getByRole("button", { name: "Save" }).click();
  await expect(rows).toHaveText([/The Boat$/, /The Kite$/, /The Pond/]);
  await expect(page.locator(".file-list [aria-pressed=true]")).toHaveCount(1);
  await shot(page, "group", isMobile);

  await page.goto("/#/other?show=wall");
  await expect(cards(page)).toHaveText(["Dana Finch"]);
  await expect(page.locator("main .card-more")).toHaveText("3 videos");
  await page.goto("/#/review");
  await expect(page.locator("main")).not.toContainText("Dana Finch");
});

test("a person chooses a playlist, and the page shows its videos by year", async ({
  page,
  isMobile,
}) => {
  const snippet = { title: "Lantern Reviews", channelTitle: "Lantern", channelId: "c" };
  const video = (videoId: string, name: string, day: string) => ({
    snippet: { title: `${name} | Lantern Review`, videoOwnerChannelId: "c" },
    contentDetails: { videoId, videoPublishedAt: `${day}T10:00:00Z` },
  });
  const answers: Record<string, object[]> = {
    search: [{ id: { playlistId: "PL1" }, snippet }],
    playlists: [{ id: "PL1", snippet }],
    playlistItems: [
      video("v1", "The Tower", "2014-01-02"),
      video("v2", "The Pond", "2015-02-01"),
      video("v3", "The Ferry", "2015-03-24"),
    ],
  };
  await page.route("https://www.googleapis.com/youtube/v3/**", (route) =>
    route.fulfill({ json: { items: answers[new URL(route.request().url()).pathname.slice(12)] } }),
  );
  await write({
    [`${library}/settings/shared`]: sharedSettingsSchema.parse({ youtubeKey: "key" }),
  });
  await page.goto("/#/title/reviews?edit=1");
  await page.getByRole("button", { name: "YouTube…" }).click();
  const dialog = page.getByRole("dialog", { name: "YouTube" });
  await dialog.getByRole("button", { name: "Search" }).click();
  await dialog.getByRole("radio", { name: /Lantern Reviews/ }).check();
  await shot(page, "youtube-dialog", isMobile);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Found 2 of your 3 videos in Lantern Reviews")).toBeVisible();

  const years = page.getByRole("group", { name: "Years" });
  await years.getByRole("button", { name: "2015" }).click();
  await expect(page.locator(".episodes .file-name")).toHaveText([
    "The Pond | Lantern Review",
    "The Ferry | Lantern Review",
  ]);
  await expect(page.getByRole("link", { name: "The Pond" })).toHaveAttribute(
    "href",
    "https://www.youtube.com/watch?v=v2",
  );
  await expect(page.getByRole("heading", { name: "Other videos" })).toBeVisible();
  await expect(page.getByText("Titles and dates from YouTube")).toContainText("by Lantern");
  await shot(page, "youtube-page", isMobile);
  await page.getByRole("button", { name: "Only videos I have" }).click();
  await expect(page.locator(".episodes .file-name")).toHaveText(["The Ferry | Lantern Review"]);

  await page.getByRole("button", { name: "YouTube…" }).click();
  await dialog.getByRole("button", { name: "Don’t use YouTube" }).click();
  await expect(years).toBeHidden();
  await expect.poll(async () => (await list(`${library}/youtube`)).length).toBe(0);
});

test("episodes from TheTVDB are shown with a link to it, also among the missing ones", async ({
  page,
  isMobile,
}) => {
  const credit = page.getByRole("link", { name: "TheTVDB" });
  await page.goto("/#/title/harbor");
  await expect(heading(page, "Harbor")).toBeVisible();
  await expect(credit).toBeHidden();

  const known = ["The Kite", "Rain"].map((name, i) => ({
    season: 1, episode: i + 1, name, airDate: "2020-01-01", overview: null, runtimeMinutes: null,
  })); // prettier-ignore
  const change = { tvdb: { id: 7 }, outline: ["1x1-2"] };
  const own = { titles: new Map([["harbor", title("series", "Harbor", change)]]), files };
  await fill(
    library,
    { ...own, episodes: new Map([["harbor", { episodes: known, updatedAt: 1 }]]) },
    ["harbor"],
  );
  await page.reload();
  await expect(page.locator(".episodes .file-name")).toHaveText(["The Kite", "Rain"]);
  await expect(credit).toHaveAttribute("href", "https://thetvdb.com");
  await shot(page, "tvdb", isMobile);
  await page.goto("/#/missing");
  await expect(page.getByRole("heading", { name: "Missing episodes" })).toBeVisible();
  await expect(credit).toHaveAttribute("href", "https://thetvdb.com");
});
