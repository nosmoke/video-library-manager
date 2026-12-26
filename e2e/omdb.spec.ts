import { expect, test, type Page } from "@playwright/test";
import {
  fileSchema,
  omdbFacts,
  titleSchema,
  type OmdbAnswer,
  type OmdbFacts,
  type Title,
} from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** Scores, awards and what only OMDb knows, on every screen that shows them. */
const title = (name: string, id: number, fields: object = {}) =>
  titleSchema.parse({
    kind: "movie", name, source: "tmdb", createdAt: 1, updatedAt: 1, year: 1999, people: {},
    tmdb: { type: "movie", id, fetchedAt: 1 }, ...fields,
  }); // prettier-ignore
const titles = new Map<string, Title>([
  ["harbor", title("Harbor", 1)],
  ["lantern", title("Lantern", 2, { overview: "A light goes out.", genres: ["Comedy"], minimumAge: 13, ratingLabel: "PG-13" })],
  ["meadow", title("Meadow", 3)],
  ["quiet", title("Quiet", 4)],
]); // prettier-ignore
const files = new Map(
  [...titles.keys()].map((id) => [
    `f-${id}`,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId: id, type: "movie", size: 1, modifiedAt: 1, fingerprint: id,
      addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 5400,
    }),
  ]),
); // prettier-ignore
const answers: Record<string, Partial<OmdbAnswer>> = {
  harbor: {
    imdb: 8.1, votes: 1_234_567, rottenTomatoes: 89, metacritic: 82, boxOffice: 28_767_189, rated: "PG",
    awards: "Won 2 Oscars. 21 wins & 43 nominations total", plot: "A boat is late.", genres: ["Drama"],
    directors: ["Dana Finch"], actors: ["Ann Lee"], posterPath: "imdb:harbor.jpg",
  },
  lantern: { imdb: 7, rated: "R", plot: "Not this one.", genres: ["Drama"], awards: "1 win" },
  meadow: { imdb: 9.2, rottenTomatoes: 60 },
}; // prettier-ignore
const omdb = new Map(
  Object.entries(answers).map(([id, answer]): [string, OmdbFacts] => [
    id,
    omdbFacts(
      {
        of: `m${titles.get(id)!.tmdb!.id}`,
        checkedAt: Date.now(),
        imdbId: "tt0000001",
        answer: {
          imdb: null, votes: null, rottenTomatoes: null, metacritic: null, awards: null, boxOffice: null, rated: null,
          genres: [], plot: null, directors: [], actors: [], posterPath: null, ...answer,
        }, // prettier-ignore
      },
      titles.get(id)!,
    ),
  ]),
);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  await page.route("https://m.media-amazon.com/**", (route) => route.abort());
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys(), new Map(), omdb);
});
const cards = (page: Page) => page.locator("main .card-name");
const shot = async (page: Page, name: string, isMobile: boolean) => {
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/omdb-${name}-${isMobile ? "phone" : "desktop"}.png`,
      fullPage: name !== "filters",
    });
};

test("the page of a title shows its scores, awards and box office, and fills what is missing", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/title/harbor");
  const scores = page.getByRole("list", { name: "Scores" });
  await expect(scores.getByRole("listitem")).toHaveText([
    "IMDb 8.11.23M votes",
    "Rotten Tomatoes 89%",
    "Metacritic 82",
  ]);
  // The names are those of the logos.
  for (const name of ["IMDb", "Rotten Tomatoes", "Metacritic"])
    await expect(scores.getByRole("img", { name })).toBeVisible();
  await expect(scores.getByRole("link")).toHaveAttribute(
    "href",
    "https://www.imdb.com/title/tt0000001/",
  );
  const main = page.getByRole("main");
  await expect(main.getByText("Won 2 Oscars. 21 wins & 43 nominations total")).toBeVisible();
  await expect(main.getByText("$28,767,189 in the US and Canada")).toBeVisible();
  await expect(main.getByText("A boat is late.")).toBeVisible();
  await expect(main.getByRole("link", { name: "OMDb" })).toBeVisible();
  await expect(page.locator(".facts").first()).toContainText("PG");
  for (const name of ["Drama", "Dana Finch", "Ann Lee"])
    await expect(main.getByRole("link", { name, exact: true })).toBeVisible();
  await shot(page, "title", isMobile);

  // What the other sources know stays.
  await page.goto("/#/title/lantern");
  await expect(main.getByText("A light goes out.")).toBeVisible();
  await expect(main.getByText("Not this one.")).toHaveCount(0);
  await expect(page.locator(".facts").first()).toContainText("PG-13");
  await expect(main.getByRole("link", { name: "Drama", exact: true })).toHaveCount(0);

  await page.goto("/#/title/quiet");
  await expect(page.getByRole("heading", { level: 1, name: "Quiet" })).toBeVisible();
  await expect(scores).toHaveCount(0);
});

test("titles are sorted and filtered by score and awards", async ({ page, isMobile }) => {
  await page.goto("/#/movies?show=wall");
  await page.getByLabel("Sort by").selectOption("IMDb score");
  await expect(cards(page)).toHaveText(["Meadow", "Harbor", "Lantern", "Quiet"]);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByRole("checkbox", { name: /^IMDb 8\+/ }).click();
  await shot(page, "filters", isMobile);
  await filters.getByRole("button", { name: "Show 2" }).click();
  await expect(cards(page)).toHaveText(["Meadow", "Harbor"]);
  await expect(page.getByRole("button", { name: /Remove the filter IMDb score/ })).toHaveText(
    "IMDb 8+",
  );
  await page.goto("/#/movies?awards=Won%20an%20Oscar&show=wall");
  await expect(cards(page)).toHaveText(["Harbor"]);
});

test("an age rating from OMDb counts for the limits of a profile", async ({ page }) => {
  const limits = {
    filter: null,
    maximumAge: null,
    kidFriendly: true,
    alwaysShow: [],
    alwaysHide: [],
  };
  const stamps = { createdAt: Date.now() + 60_000, updatedAt: 1 };
  await write({
    [`${library}/profiles/kid`]: { name: "Kid", color: "#4fb286", limits, ...stamps },
  });
  await page.goto("/#/movies?show=wall");
  await expect(cards(page)).toHaveText(["Harbor", "Lantern", "Meadow", "Quiet"]);
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await page.locator(".profile-choice", { hasText: "Kid" }).click();
  // Those that nobody rated stay hidden.
  await expect(cards(page)).toHaveText(["Harbor"]);
});
