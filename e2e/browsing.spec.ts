import { expect, test, type Page } from "@playwright/test";
import {
  SECTIONS,
  buildCatalog,
  fileSchema,
  musicOf,
  packFile,
  packTitle,
  shardOf,
  titleSchema,
  unpackFile,
  unpackTitle,
} from "@vlm/core";
import { sampleIndex, sampleLibrary } from "../packages/core/src/sample.ts";
import { clearDatabase, enter } from "./emulator.ts";
import { fill, openLibrary, openPage, write } from "./library.ts";

const sample = sampleLibrary(2000);
const songs = [...sample.titles].filter(([, title]) => title.kind === "music-video").slice(0, 2);
const [songId, songTitle] = songs[0]!;
const COVER = "11111111-1111-4111-8111-111111111111";
const WIKI = "https://en.wikipedia.org/wiki";
for (const [, title] of songs)
  title.song = {
    released: "1985-04-05",
    page: `${WIKI}/Song`,
    album: { name: "Harbor Songs", text: "Harbor Songs is an album.", page: `${WIKI}/Album`, released: "1985-05" },
    artist: { name: title.performer!, text: "A band from nowhere.", page: `${WIKI}/Band` },
    cover: { of: "album", releaseGroup: COVER },
    isCover: false,
    lookedAt: 1,
  }; // prettier-ignore
const catalog = buildCatalog(
  new Map([...sample.titles].map(([id, title]) => [id, unpackTitle(packTitle(title))])),
  new Map([...sample.files].map(([id, file]) => [id, unpackFile(packFile(file))])),
);
const movies = catalog.items.filter((item) => SECTIONS.movies(item) && item.owned);
const withExtras = movies.find((item) => item.extras > 3)!;
const series = catalog.items.find((item) => SECTIONS.series(item) && item.seasons > 2)!;

const cards = (page: Page) => page.locator("main .card");
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const inFocus = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.target ?? null);

/** Opens the sample library on a page. */
async function open(page: Page, address: string) {
  const library = await openLibrary(page);
  await fill(library, sample, [withExtras.target.id, series.target.id, ...songs.map(([id]) => id)]);
  await page.goto(`/#/${address}`);
  return library;
}

test.beforeEach(clearDatabase);
test.beforeEach(({ page }) =>
  page.route("https://coverartarchive.org/**", (route) => route.abort()),
);

test("a section shows its titles, and back returns to the same poster", async ({ page }) => {
  await open(page, "movies?show=wall");
  await expect(page.getByText(`${movies.length} movies`)).toBeVisible();
  await expect(cards(page).first()).toContainText(movies[0]!.name);
  expect(await cards(page).count()).toBeLessThan(80); // only what is near the screen

  await page.locator("main").evaluate((main) => main.scrollTo(0, 4000));
  // Wait until the posters there are drawn.
  await expect(cards(page).first()).not.toHaveAttribute("data-target", movies[0]!.key);
  const card = cards(page).nth(20);
  const place = () => page.locator("main").evaluate((main) => main.scrollTop);
  await card.focus();
  const before = await place();
  await page.keyboard.press("Enter");
  await expect(page.locator(".title-page")).toBeVisible();
  expect(await place()).toBe(0);
  await page.goBack();
  await expect(heading(page, "Movies")).toBeVisible();
  await expect.poll(place).toBe(before);
});

test("the buttons go back and forward", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone has its own way back");
  await open(page, "movies?show=wall");
  const back = page.getByRole("button", { name: "Back", exact: true });
  const forward = page.getByRole("button", { name: "Forward", exact: true });
  const nothingForward = () => expect(forward).toBeDisabled();
  await cards(page).first().click();
  await expect(page.locator(".title-page")).toBeVisible();
  await expect(back).toBeEnabled();
  await nothingForward();

  await back.click();
  await expect(heading(page, "Movies")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Movies")).toBeVisible();
  await forward.click();
  await expect(page.locator(".title-page")).toBeVisible();
  await nothingForward();

  // Another way from here leaves nothing to go forward to.
  await back.click();
  await expect(forward).toBeEnabled();
  await openPage(page, "TV series");
  await expect(heading(page, "TV series")).toBeVisible();
  // Over artwork, a button that does nothing is left out.
  await expect(forward).toBeHidden();
});

test("Esc does nothing when there is no page to go back to", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "movies?show=wall");
  // Opened anew, so that the app starts on this page.
  await page.goto("about:blank");
  await page.goto("/#/movies?show=wall");
  await enter(page);
  await expect(cards(page).first()).toBeVisible();
  const back = page.getByRole("button", { name: "Back", exact: true });
  const forward = page.getByRole("button", { name: "Forward", exact: true });
  const steps = () => page.evaluate(() => window.history.length);
  await expect(back).toBeDisabled();
  const before = await steps();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/#\/movies\?show=wall$/);
    await expect(back).toBeDisabled();
    await expect(forward).toBeDisabled();
  }
  expect(await steps()).toBe(before);

  await cards(page).first().click();
  await expect(page.locator(".title-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(heading(page, "Movies")).toBeVisible();
  await expect(back).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/movies\?show=wall$/);
  await expect(forward).toBeEnabled();
});

test("filters and sorting change the address and what is shown", async ({ page }) => {
  await open(page, "movies?show=wall");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByRole("checkbox", { name: /^Comedy/ }).check();
  await filters
    .getByRole("group", { name: "Original language" })
    .getByRole("checkbox", { name: /^Hebrew/ })
    .check();
  await filters.getByRole("button", { name: /^Show/ }).click();
  await expect(filters).toBeHidden();
  const wanted = movies.filter((m) => m.genres.includes("Comedy") && m.language === "he");
  await expect(page.getByText(`${wanted.length} movies`)).toBeVisible();
  expect(page.url()).toContain("genre=Comedy&language=Hebrew");

  await page.getByLabel("Sort by").selectOption("Year");
  const newest = Math.max(...wanted.map((item) => item.year!));
  await expect(cards(page).first()).toContainText(String(newest));
  await page.getByRole("button", { name: "Reverse the order" }).click();
  const oldest = Math.min(...wanted.map((item) => item.year!));
  await expect(cards(page).first()).toContainText(String(oldest));

  await page.reload();
  await expect(cards(page).first()).toContainText(String(oldest));
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText(`${movies.length} movies`)).toBeVisible();
});

test("each further genre narrows the results", async ({ page }) => {
  await open(page, "movies?show=wall");
  const quick = page.getByRole("group", { name: "Quick filters" });
  const both = movies.filter((m) => m.genres.includes("Comedy") && m.genres.includes("Drama"));
  expect(both.length).toBeGreaterThan(0);
  await quick.getByRole("button", { name: "Comedy", exact: true }).click();
  await quick.getByRole("button", { name: "Drama", exact: true }).click();
  await expect(page.getByText(`${both.length} movies`)).toBeVisible();
  // The sample movies have two genres at most, so a third would leave nothing.
  await expect(quick.getByRole("button", { name: "Action", exact: true })).toBeHidden();
  await quick.getByRole("button", { name: "Remove the filter Genre: Comedy" }).click();
  await expect(quick.getByRole("button", { name: "Action", exact: true })).toBeVisible();
});

test("a filter finds Dolby Atmos", async ({ page }) => {
  await open(page, "movies?sound=Dolby+Atmos");
  const wanted = movies.filter((m) => m.audio?.some((track) => track.endsWith("Atmos")));
  expect(wanted.length).toBeGreaterThan(0);
  await expect(page.getByText(`${wanted.length} movies`)).toBeVisible();
  await cards(page).first().click();
  // Another copy of the movie may not have it.
  await expect(page.getByText("English 5.1 Atmos", { exact: true }).first()).toBeVisible();
});

test("a filter finds HDR, which is shown beside the resolution", async ({ page }) => {
  await open(page, "movies?hdr=Dolby+Vision");
  const wanted = movies.filter((movie) => movie.hdr === "dolby-vision");
  expect(wanted.length).toBeGreaterThan(0);
  await expect(page.getByText(`${wanted.length} movies`)).toBeVisible();
  await cards(page).first().click();
  await expect(page.getByText("4K Dolby Vision", { exact: true }).first()).toBeVisible();
});

test("each page opens with the sort last used on it", async ({ page }) => {
  await open(page, "movies?show=wall");
  const sort = page.getByLabel("Sort by");
  const reverse = page.getByRole("button", { name: "Reverse the order" });
  const to = async (name: string) => {
    await openPage(page, name);
    await page.locator(".view-switch").click();
    await expect(cards(page).first()).toBeVisible();
  };
  await sort.selectOption("Year");
  await reverse.click();
  await to("TV series");
  await expect(heading(page, "TV series")).toBeVisible();
  await expect(sort).toHaveValue("name");
  await sort.selectOption("File date");

  // As after a restart, which opens the app at its first page.
  await page.goto("/#/home");
  await page.reload();
  await to("Movies");
  await expect(sort).toHaveValue("year");
  await expect(reverse).toHaveAttribute("aria-pressed", "true");
  // The wall opens at the title that filled the screen.
  await page.locator("main").evaluate((main) => main.scrollTo(0, 0));
  const oldest = Math.min(...movies.map((item) => item.year ?? Infinity));
  await expect(cards(page).first()).toContainText(String(oldest));
  await to("TV series");
  await expect(sort).toHaveValue("added");

  // Also when it is the usual one again.
  await sort.selectOption("Name");
  await to("Movies");
  await expect(sort).toHaveValue("year");
  await to("TV series");
  await expect(sort).toHaveValue("name");

  await page.goto("/#/search?q=harbor");
  await sort.selectOption("Year");
  await sort.selectOption("Best match");
  await expect(sort).toHaveValue("");
});

test("filters find audio languages and videos without subtitles", async ({ page }) => {
  await open(page, "movies?audio=Hebrew&subtitles=No+subtitles");
  const wanted = movies.filter((m) => m.audio?.includes("he 5.1") && m.subtitles?.length === 0);
  expect(wanted.length).toBeGreaterThan(0);
  await expect(page.getByText(`${wanted.length} movies`)).toBeVisible();
  await cards(page).first().click();
  const tracks = page.locator(".tracks").first();
  await expect(tracks.getByRole("group", { name: "Audio" })).toHaveText("Hebrew 5.1");
  await expect(tracks.getByRole("group", { name: "Subtitles" })).toHaveText("No subtitles");
});

test("the people of a movie lead to all their titles, and filter them", async ({ page }) => {
  const person = withExtras.actors[0]!;
  const involved = catalog.items.filter((item) =>
    [item.directors, item.writers, item.actors].some((names) => names.includes(person)),
  );
  await open(page, `title/${withExtras.target.id}`);
  await page.locator(".people").getByRole("link", { name: person, exact: true }).last().click();
  await expect(heading(page, "Search")).toBeVisible();
  await expect(cards(page).filter({ hasText: withExtras.name }).first()).toBeVisible();
  await expect(page.getByText(new RegExp(`^${involved.length} results?$`))).toBeVisible();

  const acted = movies.filter((item) => item.actors.includes(person));
  await page.goto("/#/movies?show=wall");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  const actors = filters.getByRole("group", { name: "Actor" });
  await expect(actors.getByRole("checkbox")).toHaveCount(8);
  await actors.getByRole("searchbox").fill(person.toLowerCase());
  await actors.getByRole("checkbox", { name: person }).check();
  await filters.getByRole("button", { name: /^Show/ }).click();
  await expect(page.getByText(new RegExp(`^${acted.length} movies?$`))).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remove the filter Actor/ })).toBeVisible();
});

test("a music video tells about its song, performer and album", async ({ page }) => {
  await open(page, `title/${songId}`);
  const main = page.getByRole("main");
  await expect(main.getByText("5 Apr 1985")).toBeVisible();
  await expect(main.getByRole("heading", { name: songTitle.performer! })).toBeVisible();
  await expect(main.getByRole("heading", { name: /Harbor Songs Album, May 1985/ })).toBeVisible();
  await expect(main.getByText("A band from nowhere.")).toBeVisible();
  const links = main.getByRole("link", { name: "More on Wikipedia" });
  await expect(links).toHaveCount(3);
  await expect(links.first()).toHaveAttribute("href", `${WIKI}/Song`);

  await main.getByRole("link", { name: "Harbor Songs" }).click();
  await expect(heading(page, "Harbor Songs")).toBeVisible();
  await expect(main.getByText("2 music videos")).toBeVisible();
  await expect(main.getByText("Harbor Songs is an album.")).toBeVisible();
  await expect(main.locator(".file-list li > a")).toHaveCount(2);
  await main.getByRole("link", { name: songTitle.performer!, exact: true }).click();
  await expect(heading(page, songTitle.performer!)).toBeVisible();
  await expect(main.getByText("A band from nowhere.")).toBeVisible();
  await expect(main.getByRole("heading", { name: "Harbor Songs 1985" })).toBeVisible();
  await main.getByRole("link", { name: songTitle.name, exact: true }).first().click();
  await expect(heading(page, songTitle.name)).toBeVisible();
  await page.goto("/#/music?album=Harbor+Songs&view=videos");
  await expect(cards(page)).toHaveCount(2);
});

test("music videos are shown by performer, album or one by one, and the last view stays", async ({
  page,
}) => {
  const cover = `https://coverartarchive.org/release-group/${COVER}`;
  await page.route(`${cover}/**`, (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>" }),
  ); // prettier-ignore
  await open(page, "music?show=wall");
  const view = page.getByRole("group", { name: "Show" });
  const pressed = (name: string) =>
    expect(view.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  await pressed("Performers");
  await expect(page.getByText(/^\d+ performers, \d+ music videos$/)).toBeVisible();
  const performer = [...musicOf(catalog).performers.values()][0]!;
  await expect(cards(page).first()).toContainText(performer.name);
  await cards(page).first().click();
  await expect(heading(page, performer.name)).toBeVisible();
  await page.goBack();

  await view.getByRole("button", { name: "Albums" }).click();
  await expect(page.getByText(/^1 album, \d+ music videos$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unknown album" })).toBeVisible();
  await expect(cards(page).first()).toContainText("Harbor Songs");
  await expect(cards(page).first().locator("img")).toHaveAttribute("src", `${cover}/front-500`);
  await expect(page.getByLabel("Sort by").getByRole("option", { name: "Length" })).toHaveCount(0);

  // As after a restart, which opens the app at its first page.
  await page.goto("/#/home");
  await page.reload();
  await expect(heading(page, "Home")).toBeVisible();
  await page.goto("/#/music?show=wall");
  await pressed("Albums");
  await view.getByRole("button", { name: "All videos" }).click();
  await expect(page.getByText(/^\d+ music videos$/)).toBeVisible();
  await page.goto("/#/home");
  await page.goto("/#/music?show=wall");
  await pressed("All videos");
});

test("search follows typing, in either language", async ({ page }) => {
  await open(page, "home");
  const box = page.getByRole("searchbox");
  await box.fill("quiet harbor");
  await expect(heading(page, "Search")).toBeVisible();
  await expect(cards(page).filter({ hasText: "הנמל השקט" })).toBeVisible();
  await box.fill("הנמל");
  await expect(page.getByText("1 result", { exact: true })).toBeVisible();
  await box.fill("no such thing");
  await expect(page.getByText("Nothing in your library matches")).toBeVisible();
  await page.goBack(); // typing is one step
  await expect(heading(page, "Home")).toBeVisible();
  await expect(box).toHaveValue("");
});

test("a movie page holds its copies and extras", async ({ page }) => {
  await open(page, `title/${withExtras.target.id}`);
  await expect(heading(page, withExtras.name)).toBeVisible();
  await expect(page.getByText("A made-up story")).toBeVisible();
  for (const name of ["2 copies", "Trailers", "Featurettes", "Behind the scenes", "Deleted scenes"])
    await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("On the set")).toBeVisible();
  await expect(page.getByText("Director’s cut")).toBeVisible();
});

test("a series page shows seasons, episodes and gaps", async ({ page }) => {
  await open(page, `title/${series.target.id}`);
  await page.getByRole("button", { name: "Season 2" }).click();
  await expect(page.getByRole("heading", { name: /^Season 2/ })).toBeVisible();
  const season = sample.episodes.get(series.target.id)!.episodes.filter((e) => e.season === 2);
  await expect(page.locator(".episodes > li")).toHaveCount(season.length);
  await expect(page.locator(".episodes")).toContainText(season[0]!.name!);
});

test("an extra of an episode says what it is", async ({ page, isMobile }) => {
  const library = await openLibrary(page);
  const file = (path: string, fields: object) =>
    fileSchema.parse({
      rootId: "root", path, titleId: "harbor", type: "episode", size: 1, modifiedAt: 1,
      fingerprint: path, addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1,
      durationSeconds: 1994, height: 1080, season: 1, episode: 1, ...fields,
    }); // prettier-ignore
  const talk = { type: "other", role: "featurette", durationSeconds: 279 };
  const titles = new Map([
    [
      "harbor",
      titleSchema.parse({ kind: "series", name: "Harbor", source: "claude", createdAt: 1, updatedAt: 1 }),
    ],
  ]); // prettier-ignore
  const files = new Map([
    ["main", file("Harbor/Season 1/Harbor - 1x01 - The Pier.mkv", {})],
    [
      "talk",
      file("Harbor/Season 1/Featurettes/After Show/Harbor Talk - Episode 1 - Who Did It.mkv", {
        ...talk,
        label: "Harbor Talk: Who Did It?",
      }),
    ],
    ["unnamed", file("Harbor/Season 1/Featurettes/1.mkv", talk)],
  ]);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
  await page.goto("/#/title/harbor");

  const episode = page.locator(".episodes > li");
  await expect(episode).toHaveCount(1);
  const extras = episode.locator("ul:not(.facts) > li");
  await expect(extras).toHaveCount(2);
  const named = extras.filter({ hasText: "Harbor Talk: Who Did It?" });
  await expect(named.locator(".facts li").first()).toHaveText("Featurette");
  // The name of the other says it already.
  await expect(extras.getByText("Featurette", { exact: true })).toHaveCount(2);
  if (process.env.VLM_SCREENSHOTS)
    await episode.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/${isMobile ? "phone" : "desktop"}.png`,
    });
});

test("many subtitles are cut to three, with a sign that shows them all", async ({
  page,
  isMobile,
}) => {
  const library = await openLibrary(page);
  const subtitles = (languages: string[]) => ({
    subtitles: languages.map((language) => ({
      language, format: "SRT", title: null, forced: false, hearingImpaired: false, file: null,
    })),
  }); // prettier-ignore
  const file = (episode: number, fields: object) =>
    fileSchema.parse({
      rootId: "root", path: `Harbor/Harbor 1x0${episode}.mkv`, titleId: "harbor", type: "episode",
      size: 1, modifiedAt: 1, fingerprint: `${episode}`, addedAt: 1, updatedAt: 1,
      identifiedBy: "claude", confidence: 1, durationSeconds: 1994, height: 1080, season: 1, episode,
      audio: [{ language: "en", channels: 6 }], ...fields,
    }); // prettier-ignore
  const many = ["ar", "da", "nl", "en", "fi", "fr", "de", "he", "it", "no", "es", "sv"];
  const files = new Map([
    ["many", file(1, subtitles(many))],
    ["few", file(2, subtitles(["da", "en", "fr"]))],
  ]);
  const titles = new Map([
    [
      "harbor",
      titleSchema.parse({ kind: "series", name: "Harbor", source: "claude", createdAt: 1, updatedAt: 1 }),
    ],
  ]); // prettier-ignore
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
  await write({ [`${library}/settings/shared`]: { knownLanguages: ["en", "he"] } });
  await page.goto("/#/title/harbor");

  const groups = page.locator(".episodes").getByRole("group", { name: "Subtitles" });
  // Those in known languages come first.
  await expect(groups).toHaveText(["EnglishHebrewArabic+9", "EnglishDanishFrench"]);
  const more = groups.getByRole("button", { name: "+9, show all 12 subtitles" });
  const all = page.getByRole("list", { name: "All subtitles" });
  await expect(all).toHaveCount(0);

  if (isMobile) {
    await more.tap();
  } else {
    await more.hover();
    await expect(all.getByRole("listitem")).toHaveCount(12);
    // A click does not close what the mouse has opened, and the list itself can be pointed at.
    await more.click();
    await expect(all).toBeVisible();
    await all.getByText("Swedish").hover();
  }
  await expect(all.getByRole("listitem")).toHaveCount(12);
  await expect(all.getByText("Swedish")).toBeInViewport();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/subtitles-${isMobile ? "phone" : "desktop"}.png`,
    });
  if (isMobile) await more.tap();
  else await page.mouse.move(0, 0);
  await expect(all).toHaveCount(0);

  await more.focus();
  await page.keyboard.press("Enter");
  await expect(all).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(all).toHaveCount(0);

  await page.goto("/#/files");
  const row = page.locator('[data-target="file_many"]');
  await expect(row).toContainText("Audio: English 5.1 · Subtitles: English, Hebrew, Arabic +9");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
});

test("something that is gone says so", async ({ page }) => {
  await open(page, "title/unknown");
  await expect(heading(page, "Not in your library")).toBeVisible();
});

test("a video without a poster shows its still image", async ({ page }) => {
  const library = await openLibrary(page);
  const file = { ...[...sample.files.values()][0]!, titleId: null, hasThumbnail: true };
  await fill(library, {
    titles: new Map(),
    files: new Map([["still", file]]),
    episodes: new Map(),
  });
  const image = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  await write({ [`${library}/thumbnails/still`]: { image, mime: "image/webp" } });
  await page.goto("/#/other?show=wall");
  await expect(page.locator("img.poster")).toHaveAttribute("src", /^blob:/);
});

test("the arrow keys reach everything in the menu", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "home");
  const { keyboard } = page;
  await expect(page.locator(".front-row")).toBeVisible();
  const menu = page.getByRole("dialog", { name: "Menu" });
  const link = (name: string) => menu.getByRole("link", { name, exact: true });

  await keyboard.press("m");
  await expect(link("Home")).toBeFocused();
  await keyboard.press("ArrowDown");
  await expect(link("Home")).not.toBeFocused();
  await keyboard.press("ArrowUp");
  await expect(link("Home")).toBeFocused();

  const choices = menu.locator("a, button");
  const focused = () =>
    choices.evaluateAll((all) => all.indexOf(document.activeElement as HTMLElement));
  const reached = [await focused()];
  for (const from of reached) {
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      await choices.nth(from).focus();
      await keyboard.press(key);
      const to = await focused();
      if (!reached.includes(to)) reached.push(to);
    }
  }
  expect(reached.length).toBe(await choices.count());

  await link("Movies").focus();
  await keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(heading(page, "Movies")).toBeVisible();
  await keyboard.press("m");
  await expect(link("Movies")).toBeFocused();
  await keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("every screen works by keyboard alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "home");
  const { keyboard } = page;
  // front-row.spec.ts goes through the titles there.
  await expect(page.locator(".front-row")).toBeVisible();

  await keyboard.press("g");
  await keyboard.press("m");
  await expect(heading(page, "Movies")).toBeVisible();
  await keyboard.press("v");
  await expect(cards(page).first()).toBeVisible();
  await keyboard.press("ArrowDown");
  await keyboard.press("Home");
  await expect.poll(() => inFocus(page)).toBe(movies[0]!.key);
  for (let i = 0; i < 12; i++) await keyboard.press("ArrowDown");
  const deep = (await inFocus(page))!;
  const columns = movies.findIndex((item) => item.key === deep) / 12;
  expect(columns).toBeGreaterThan(1);
  expect(Number.isInteger(columns)).toBe(true); // straight down
  await keyboard.press("Enter");
  await expect(page.locator(".title-page")).toBeVisible();
  await keyboard.press("Escape");
  await expect(heading(page, "Movies")).toBeVisible();
  await expect.poll(() => inFocus(page)).toBe(deep);
  await keyboard.press("End");
  await expect.poll(() => inFocus(page)).toBe(movies.at(-1)!.key);
  await keyboard.press("Home");
  await expect.poll(() => inFocus(page)).toBe(movies[0]!.key);

  // Filters
  await keyboard.press("f");
  const filters = page.getByRole("dialog", { name: "Filters" });
  await expect(filters).toBeVisible();
  await keyboard.press("Space");
  await expect(filters.getByRole("checkbox").first()).toBeChecked();
  await keyboard.press("Escape");
  await expect(filters).toBeHidden();
  await expect(page.getByRole("button", { name: /^Remove the filter/ })).toBeVisible();

  // Search
  await keyboard.press("/");
  await keyboard.type("gmrf"); // letters are text here, not shortcuts
  await expect(page.getByRole("searchbox")).toHaveValue("gmrf");
  await keyboard.press("Control+a");
  await keyboard.type(withExtras.name);
  await expect(cards(page).first()).toContainText(withExtras.name);
  await keyboard.press("ArrowDown");
  expect(await inFocus(page)).not.toBeNull();

  // Surprise me and the list of shortcuts
  await keyboard.press("r");
  await expect(page.locator(".title-page")).toBeVisible();
  await keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toContainText("Surprise me");
  await keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(page.locator(".title-page")).toBeVisible();
});

test("an arrow key right after End or Home goes one row", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "movies?show=wall");
  await expect(cards(page).first()).toBeVisible();
  // The browser reports scrolling a moment later, and a quick key comes before that. Here it never
  // reports it, so that the test does not depend on how quick the computer is.
  await page.evaluate(() =>
    window.addEventListener("scroll", (event) => event.isTrusted && event.stopPropagation(), true),
  );
  const { keyboard } = page;
  await keyboard.press("ArrowDown");
  const columns = await page.locator("main .grid [data-target]").evaluateAll((all) => {
    const tops = all.map((one) => Math.round(one.getBoundingClientRect().top));
    return tops.filter((top) => top === tops[0]).length;
  });
  for (const [far, near, end, next] of [
    ["End", "ArrowUp", movies.length - 1, movies.length - 1 - columns],
    ["Home", "ArrowDown", 0, columns],
  ] as const) {
    await keyboard.press(far);
    await expect.poll(() => inFocus(page)).toBe(movies[end]!.key);
    await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
    await keyboard.press(near);
    expect(await inFocus(page)).toBe(movies[next]!.key);
  }
});

test("the command box finds titles and actions", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "home");
  const { keyboard } = page;
  await expect(page.locator(".front-row")).toBeVisible();
  await keyboard.press("Control+k");
  const box = page.getByRole("dialog", { name: "Command box" });
  await keyboard.type("go stand");
  await expect(box.getByRole("option", { selected: true })).toContainText("Go to Stand-up");
  await keyboard.press("Enter");
  await expect(heading(page, "Stand-up")).toBeVisible();

  await keyboard.press("Control+k");
  await keyboard.type(series.name);
  await expect(box.getByRole("option", { selected: true })).toContainText(series.name);
  await keyboard.press("Enter");
  await expect(heading(page, series.name)).toBeVisible();
  await expect(box).toBeHidden();
});

test("a shortcut can be changed and reset", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await open(page, "settings");
  const { keyboard } = page;
  // Other parts of the app add pages and actions, and two may not share keys.
  const rows = await page.locator(".shortcut-settings li .more").allInnerTexts();
  expect(rows.length).toBeGreaterThan(15);
  expect(new Set(rows).size).toBe(rows.length);

  await page.getByRole("button", { name: "Change the keys for “Surprise me”" }).click();
  await keyboard.press("f");
  await expect(page.getByText("already used for “Show filters”")).toBeVisible();
  await keyboard.press("z");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.reload();
  await openPage(page, "Movies");
  await expect(page.locator(".front-row")).toBeVisible();
  await keyboard.press("r");
  await expect(heading(page, "Movies")).toBeVisible();
  await keyboard.press("z");
  await expect(page.locator(".title-page")).toBeVisible();

  await page.goto("/#/settings");
  await page.getByRole("button", { name: "Reset the keys for “Surprise me”" }).click();
  await expect(page.getByText("The original keys are back")).toBeVisible();
});

for (const [name, size] of [
  ["phone", { width: 360, height: 740 }],
  ["tablet", { width: 820, height: 1180 }],
] as const) {
  test(`every screen fits and can be touched at ${name} size`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "tested with a touch screen");
    await page.setViewportSize(size);
    await open(page, "home");
    for (const address of [
      "home",
      "pick",
      "movies",
      "movies?genre=Drama",
      "stand-up?show=wall",
      "music?show=wall",
      "search?q=harbor",
      `title/${withExtras.target.id}`,
      `title/${series.target.id}`,
      "review",
      "settings",
      "about",
    ]) {
      await page.goto(`/#/${address}`);
      await expect(page.locator("main h1")).toBeVisible();
      if (/show=|genre|search/.test(address)) await expect(cards(page).first()).toBeVisible();
      if (address === "home") await expect(page.locator(".pick-link")).toBeVisible();
      if (address === "pick") await expect(page.locator(".reel").first()).toBeVisible();
      const width = await page.evaluate(() =>
        Math.max(document.documentElement.scrollWidth, document.querySelector("main")!.scrollWidth),
      );
      expect(width, address).toBeLessThanOrEqual(size.width);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main :is(a, button, select, input), nav a")]
          // The letters beside the posters are one strip to slide over.
          .filter((element) => !element.closest(".rail"))
          .filter((element) => {
            // The words beside a checkbox are part of what a finger can press.
            const box = (element.closest("label.check") ?? element).getBoundingClientRect();
            return box.width > 0 && (box.width < 40 || box.height < 36);
          })
          .map((element) => element.outerHTML.slice(0, 120)),
      );
      expect(small, address).toEqual([]);
    }

    await page.goto("/#/movies?show=wall");
    await expect(cards(page).first()).toBeVisible();
    const top = (await cards(page).first().boundingBox())!.y;
    const boxes = await Promise.all((await cards(page).all()).map((card) => card.boundingBox()));
    const across = boxes.filter((box) => Math.abs(box!.y - top) < 2).length;
    if (name === "phone") expect([2, 3]).toContain(across);
    else expect(across).toBeGreaterThan(3);

    await page.getByRole("button", { name: "Filters", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByText(/^Comedy/)
      .tap();
    await page.getByRole("button", { name: /^Show/ }).tap();
    await expect(page.getByRole("button", { name: /^Remove the filter/ })).toBeVisible();
    if (name === "phone") {
      await openPage(page, "Stand-up");
      await expect(heading(page, "Stand-up")).toBeVisible();
      await page.locator(".view-switch").tap();
    }
    await cards(page).first().tap();
    await expect(page.locator(".title-page")).toBeVisible();
  });
}

test("20,000 videos: few database reads, and quick to browse", async ({ page, isMobile }) => {
  test.skip(isMobile, "measured once");
  test.setTimeout(60_000);
  const reads = () =>
    page.evaluate(() => {
      const { days } = JSON.parse(localStorage.getItem("vlm.usage") ?? '{"days":{}}') as {
        days: Record<string, { reads: number }>;
      };
      return Object.values(days).reduce((sum, day) => sum + day.reads, 0);
    });
  const library = await openLibrary(page);
  const empty = await reads();
  const big = sampleLibrary();
  await fill(library, big);
  await page.goto("/#/movies?show=wall");
  await expect(page.getByText("2,500 movies")).toBeVisible();
  // Changes arrive in up to 32 records, and the emulator may deliver one more than once.
  await expect.poll(reads).toBeLessThanOrEqual(empty + 64);
  const first = await reads();

  await page.reload();
  const start = Date.now();
  await expect(page.getByText("2,500 movies")).toBeVisible();
  expect(Date.now() - start).toBeLessThan(5000);
  await page.waitForTimeout(500);
  // The library record, this device and the checks for changes, of which one is for the discs.
  expect((await reads()) - first).toBeLessThan(11);

  // One changed record costs one read, and the page follows.
  const before = await reads();
  const [id, title] = [...big.titles].find(([, each]) => each.kind === "movie")!;
  const changed = new Map([[id, { ...title, name: "000 Changed" }]]);
  const only = sampleIndex({
    titles: new Map([...big.titles, ...changed]),
    files: big.files,
  });
  await write({
    [`${library}/index/${shardOf(id)}`]: { ...only.get(shardOf(id))!, updatedAt: new Date() },
  });
  await expect(cards(page).first()).toContainText("000 Changed");
  expect((await reads()) - before).toBeLessThanOrEqual(2);

  // Typing and scrolling to the end stay quick, with few posters drawn.
  const typing = Date.now();
  await page.getByRole("searchbox").pressSequentially("lantern");
  await expect(heading(page, "Search")).toBeVisible();
  await expect(cards(page).first()).toContainText(/lantern/i);
  expect(Date.now() - typing).toBeLessThan(4000);
  await page.goto("/#/movies?show=wall");
  await page.locator("main").evaluate((main) => main.scrollTo(0, main.scrollHeight));
  await expect(cards(page).last()).toBeVisible();
  expect(await cards(page).count()).toBeLessThan(120);
});
