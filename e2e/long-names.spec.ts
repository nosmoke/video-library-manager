import { expect, test, type Page } from "@playwright/test";
import { episodeOutline, fileSchema, titleSchema, type VideoFile } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** Names of files are often long and without a single space. They must wrap, and never widen a page. */
const long = (name: string) =>
  `${name}.${"The.Very.Long.Name.Of.A.File.".repeat(3)}2003.1080p.BluRay.x264-GROUP`;
const title = (kind: string, name: string, more: object = {}) =>
  titleSchema.parse({
    kind, name: long(name), originalName: long("Original"), year: 2003, source: "claude", createdAt: 1, updatedAt: 1,
    genres: [long("Genre")], overview: long("Overview"),
    people: { directors: [long("Director")], writers: [long("Writer")], actors: [long("Actor")] },
    ...more,
  }); // prettier-ignore
const file = (name: string, titleId: string | null, more: Partial<VideoFile> = {}) =>
  fileSchema.parse({
    rootId: "root", path: `${long("Folder")}/${long(name)}.mkv`, titleId, size: 1, modifiedAt: 1,
    fingerprint: name, addedAt: 1, updatedAt: 1, durationSeconds: 4489, height: 1080, ...more,
  }); // prettier-ignore

const series = { name: long("Films"), tmdbId: 7 };
const titles = new Map([
  ["m1", title("movie", "Alder", { filmSeries: series })],
  ["m2", title("movie", "Birch", { filmSeries: series })],
  ["show", title("series", "Harbor")],
  ["web", title("series", "Reviews", { isWeb: true })],
  ["short", title("short", "Meadow")],
  ["stand", title("stand-up", "Laughs", { performer: long("Comedian") })],
  [
    "song",
    title("music-video", "Song", {
      performer: long("Band"),
      song: { album: { name: long("Album"), text: long("Text") }, artist: { name: long("Band"), text: long("Text") }, lookedAt: 1 },
    }),
  ],
]); // prettier-ignore
const unsure = { needsReview: true, confidence: 0.4, identifiedBy: "claude" } as const;
const files = new Map([
  ["m1", file("Alder", "m1", { type: "movie", ...unsure })],
  ["m1b", file("Copy", "m1", { type: "movie", edition: long("Edition") })],
  ["extra", file("Extra", "m1", { type: "movie", role: "featurette" })],
  ["m2", file("Birch", "m2", { type: "movie" })],
  ["e1", file("Episode", "show", { type: "episode", season: 1, episode: 1 })],
  ["w1", file("Talk", "web", { type: "episode" })],
  ["short", file("Meadow", "short", { type: "short" })],
  ["stand", file("Laughs", "stand", { type: "stand-up" })],
  ["song", file("Song", "song", { type: "music-video" })],
  ["home", file("Beach", null, { type: "home-video" })],
  ["loose", file("Loose", null)],
  ["ignored", file("Ignored", null)],
]);
const episodes = [
  { season: 1, episode: 1, name: long("First"), airDate: "2003-01-01", overview: long("Overview"), runtimeMinutes: 45 },
  { season: 1, episode: 2, name: long("Second"), airDate: "2003-01-08", overview: null, runtimeMinutes: 45 },
]; // prettier-ignore
titles.set("show", {
  ...titles.get("show")!,
  outline: episodeOutline(episodes, false, Date.now()),
});

/** Text and boxes that reach past the edge of the window, unless they are cut off or scroll. */
const tooWide = (page: Page) =>
  page.evaluate(() => {
    // Front row cuts off what does not fit, and its words must.
    const isCut = (element: Element | null) => {
      for (let at = element; at && !at.matches("main, .now"); at = at.parentElement)
        if (getComputedStyle(at).overflowX !== "visible") return true;
      return false;
    };
    const main = document.querySelector("main")!;
    const range = document.createRange();
    const found = [...main.querySelectorAll("*")]
      .filter(
        (element) =>
          element.getBoundingClientRect().right > window.innerWidth + 1 &&
          !isCut(element.parentElement),
      )
      .map((element) => element.outerHTML.slice(0, 160));
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      range.selectNodeContents(texts.currentNode);
      const { parentElement } = texts.currentNode;
      if (range.getBoundingClientRect().right > window.innerWidth + 1 && !isCut(parentElement))
        found.push(`Text of ${parentElement!.outerHTML.slice(0, 160)}`);
    }
    if (main.scrollWidth > main.clientWidth) found.push("The page scrolls sideways");
    return found;
  });

test("long names without spaces wrap on every page", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 800 });
  await clearDatabase();
  const library = await openLibrary(page);
  const now = Date.now();
  await write({
    [`${library}/roots/root`]: { name: long("Videos"), createdAt: 1, updatedAt: 1 },
    [`${library}/settings/ignored`]: { files: { ignored: true }, folders: [] },
    [`${library}/profiles/first/history/h`]: {
      fileId: "m1", titleId: "m1", watchKey: "main", startedAt: now, watchedSeconds: 600, completed: true,
    },
  }); // prettier-ignore
  const lists = new Map([["show", { episodes, updatedAt: 1 }]]);
  await fill(library, { titles, files, episodes: lists }, titles.keys());

  const [album, band, films] = ["Album", "Band", "Films"].map((name) =>
    encodeURIComponent(long(name)),
  );
  const addresses = [
    ..."home movies series web-series shorts music stand-up home-videos other".split(" "),
    ..."movies series music stand-up other".split(" ").map((id) => `${id}?show=wall`),
    `movies?genre=${encodeURIComponent(long("Genre"))}`,
    "search?q=long",
    ...[...titles.keys()].map((id) => `title/${id}`),
    ..."file/home file/loose missing discs favorites history files ignored review settings usage about".split(" "),
    `album/${album}`, `performer/${band}`, `film-series/7`, `film-series/${films}`,
  ]; // prettier-ignore
  const found: Record<string, string[]> = {};
  for (const address of addresses) {
    await page.evaluate((to) => (window.location.hash = `#/${to}`), address);
    await expect(page.locator("main h1").first()).toBeAttached();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    const wide = await tooWide(page);
    if (wide.length > 0) found[address] = wide.slice(0, 3);
  }
  expect(found).toEqual({});
});
