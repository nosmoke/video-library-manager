import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWNER, clearDatabase, list, ownerId, signIn } from "./emulator.ts";
import { putVideos, standInForNative } from "./native-stand-in.ts";

/** Scans, identifies and corrects, with stand-ins for Claude Code, TVmaze and TMDB. */
let folder: string;
type Entry = {
  n: number;
  path: string;
  episodes?: number;
  choices?: { key: string; about: string }[];
};
let questions: Entry[][];

const PIXEL =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AR//Z"; // prettier-ignore

function claude({ question, instructions }: { question: string; instructions: string }) {
  const entries = JSON.parse(question) as Entry[];
  if (instructions.startsWith("You choose videos")) {
    const picks = entries
      .filter(({ path }) => !path.includes("Home/"))
      .map(({ n, episodes }) => ({ n, kind: episodes ? "series" : "movie" }));
    return JSON.stringify({ is_error: false, structured_output: { picks } });
  }
  questions.push(entries);
  const items = entries.map(({ n, path, episodes, choices }) => {
    if (episodes)
      return {
        n,
        kind: "series",
        role: "main",
        title: "Lost",
        year: 2004,
        confidence: 1,
        ...(choices && { choice: choices[0]!.key }),
      };
    if (path.includes("Home/"))
      return {
        n,
        kind: "home-video",
        role: "main",
        title: "clip",
        label: "A trip",
        confidence: 0.9,
      };
    const role = path.includes("railer") ? "trailer" : "main";
    return { n, kind: "movie", role, title: "The Matrix", year: 1999, confidence: 0.9 };
  });
  return JSON.stringify({ is_error: false, structured_output: { items } });
}

const LOST = {
  id: 4607, name: "Lost", original_name: "Lost", overview: "Only in TMDB",
  content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-14" }] },
}; // prettier-ignore
const TVMAZE_LOST = {
  id: 123, name: "Lost", premiered: "2004-09-22", language: "English", summary: "<p>From TVmaze</p>",
  externals: { thetvdb: 73739 },
  image: { medium: "https://static.tvmaze.com/uploads/images/medium_portrait/0/1.jpg" },
}; // prettier-ignore
const EPISODES = [1, 2, 3, 4].map((number) => ({
  season: 1,
  number,
  name: `Part ${number}`,
  airdate: number < 4 ? "2004-09-22" : "2999-01-01",
}));
const MATRIX = { id: 603, title: "The Matrix", original_title: "The Matrix", release_date: "1999-03-31", poster_path: "/matrix.jpg", credits: { cast: [{ name: "Keanu Reeves", order: 0 }], crew: [{ job: "Director", name: "Lana Wachowski" }] }, belongs_to_collection: { id: 2344, name: "The Matrix Collection" } }; // prettier-ignore

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  questions = [];
  folder = await mkdtemp(join(tmpdir(), "vlm-"));
  await standInForNative(page, () => folder, {
    has_claude_api_key: () => false,
    ask_claude: claude,
    still_image: ({ path }: { path: string }) =>
      path.includes("damaged") ? null : { width: 1, height: 1, image: PIXEL },
  });
  await page.route("https://image.tmdb.org/**", (route) => route.abort());
  await page.route("https://static.tvmaze.com/**", (route) => route.abort());
  await page.route("https://api.tvmaze.com/**", (route) =>
    route.fulfill({
      json: route.request().url().includes("/search/")
        ? [{ score: 1, show: TVMAZE_LOST }]
        : { ...TVMAZE_LOST, _embedded: { akas: [], episodes: EPISODES } },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.route("https://api.themoviedb.org/3/**", (route) => {
    const url = new URL(route.request().url());
    const title = url.pathname.includes("/tv") ? LOST : MATRIX;
    const name = "name" in title ? title.name : title.title;
    const results = url.searchParams.get("query") === name ? [title] : [];
    return route.fulfill({
      json: url.pathname.includes("/find/")
        ? { tv_results: [LOST] }
        : url.pathname.includes("/search/")
          ? { results }
          : url.pathname.includes("/collection/")
            ? {
                parts: [
                  MATRIX,
                  { id: 604, title: "The Matrix Reloaded", release_date: "2003-05-15" },
                ],
              }
            : title,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
});
test.afterEach(() => rm(folder, { recursive: true, force: true }));

async function scan(page: Page, result: string) {
  await page.getByRole("link", { name: "This PC" }).first().click();
  await page.getByRole("button", { name: "Scan now" }).click();
  await expect(page.getByRole("main").getByText(`Scan finished: ${result}`)).toBeVisible({
    timeout: 20_000,
  });
}

async function readFiles() {
  const files = await list(`libraries/${await ownerId()}/files`);
  return Object.fromEntries(
    files.map(({ fields }) => {
      const value = (name: string) => Object.values(fields[name] ?? { none: null })[0] as unknown;
      return [
        String(value("path")),
        {
          titleId: value("titleId"),
          role: value("role"),
          by: value("identifiedBy"),
          still: value("hasThumbnail"),
        },
      ];
    }),
  );
}

test("scanned videos are identified, and a correction survives moving and rescanning", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await putVideos(folder, [
    "Movies/The.Matrix.1999.mkv",
    "Movies/The Matrix trailer.mp4",
    "TV/Lost.S01E01.mkv",
    "TV/Lost.S01E02.mkv",
    "Home/clip.mkv",
    "Home/damaged.mkv",
  ]);
  await signIn(page, OWNER);
  await page.getByRole("link", { name: "This PC" }).first().click();
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "6 new.");

  await page.getByRole("link", { name: "Identification" }).click();
  await expect(page.getByText("6 videos are not identified yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();
  await page.getByLabel("TMDB key").fill("0".repeat(32));
  await page.getByRole("button", { name: "Save" }).first().click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();
  const share = page.getByLabel("Let Claude choose between TMDB’s results");
  await expect(share).toBeChecked();
  await share.click();
  await expect(share).not.toBeChecked();
  const settings = `libraries/${await ownerId()}/settings`;
  await expect
    .poll(async () => (await list(settings)).some(({ fields }) => fields.tmdbForClaude))
    .toBe(true);
  // The second question is about the show that TVmaze found.
  expect(questions).toHaveLength(2);
  expect(questions[1]).toMatchObject([{ choices: [{ key: "v123", about: "From TVmaze" }] }]);
  expect(JSON.stringify(questions)).not.toContain("Only in TMDB");
  expect(questions[0]!.map((entry) => entry.episodes)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    2,
  ]);

  const files = await readFiles();
  const matrix = files["Movies/The.Matrix.1999.mkv"]!;
  expect(files["Movies/The Matrix trailer.mp4"]).toMatchObject({
    titleId: matrix.titleId,
    role: "trailer",
  });
  expect(files["TV/Lost.S01E01.mkv"]!.titleId).toBe(files["TV/Lost.S01E02.mkv"]!.titleId);
  expect(files["Home/clip.mkv"]!.titleId).not.toBe(files["Home/damaged.mkv"]!.titleId);
  await expect
    .poll(async () => (await readFiles())["Home/clip.mkv"]!.still, { timeout: 30_000 })
    .toBe(true);
  const uid = await ownerId();
  expect(await list(`libraries/${uid}/thumbnails`)).toHaveLength(1);

  // What else there is was saved with them.
  await page.goto("/#/missing");
  const main = page.getByRole("main");
  await expect(main.getByText("S1 E3", { exact: true })).toBeVisible();
  await expect(main.getByText("1 Jan 2999")).toBeVisible();
  await expect(main.getByText("The Matrix Reloaded (2003)")).toBeVisible();
  await page.goto("/#/identification");

  // The person says that the trailer is something else.
  const trailer = files["Movies/The Matrix trailer.mp4"]!;
  expect(trailer.by).toBe("claude");
  const record = (await list(`libraries/${uid}/files`)).find(({ fields }) =>
    JSON.stringify(fields.path).includes("trailer"),
  )!;
  await fetch(
    `http://127.0.0.1:8080/v1/${record.name}?updateMask.fieldPaths=identifiedBy&updateMask.fieldPaths=role`,
    {
      method: "PATCH",
      headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: { identifiedBy: { stringValue: "user" }, role: { stringValue: "featurette" } },
      }),
    },
  );
  await rename(join(folder, "Movies/The Matrix trailer.mp4"), join(folder, "Movies/Renamed.mp4"));
  await putVideos(folder, ["TV/Lost.S01E03.mkv"]);
  await scan(page, "1 new, 1 moved.");
  await expect
    .poll(async () => (await readFiles())["TV/Lost.S01E03.mkv"]!.titleId, { timeout: 30_000 })
    .toBe(files["TV/Lost.S01E01.mkv"]!.titleId);
  expect((await readFiles())["Movies/Renamed.mp4"]).toMatchObject({
    titleId: matrix.titleId,
    role: "featurette",
    by: "user",
  });
  // The new episode of a known series needed no question.
  expect(questions).toHaveLength(2);

  const titles = JSON.stringify(await list(`libraries/${uid}/titles`));
  for (const name of ["Keanu Reeves", "Lana Wachowski"]) expect(titles).toContain(name);
  expect(JSON.stringify(questions)).not.toContain("Keanu Reeves");
  expect(titles).toContain('"minimumAge":{"integerValue":"14"}');
  expect(titles).toContain('"name":{"stringValue":"The Matrix"},"tmdbId":{"integerValue":"2344"}');
});

test("a trial identifies only what Claude chooses, and shows it", async ({ page }) => {
  await putVideos(folder, ["Movies/The.Matrix.1999.mkv", "TV/Lost.S01E01.mkv", "Home/clip.mkv"]);
  await signIn(page, OWNER);
  await page.getByRole("link", { name: "This PC" }).first().click();
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "3 new.");
  await page.getByRole("link", { name: "Identification" }).click();
  const begin = page.getByRole("button", { name: "Choose and identify 250 videos" });
  await expect(begin).toBeDisabled();
  await page.getByLabel("TMDB key").fill("0".repeat(32));
  await page.getByRole("button", { name: "Save" }).first().click();
  await begin.click();
  const trial = page.getByRole("region", { name: "Trial" });
  await expect(trial.getByText("2 videos of 2 identified")).toBeVisible();
  await expect(page.getByText("1 videos are not identified yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Found in the trial" })).toBeVisible();
  // The grid draws only what is near the screen.
  await page.getByRole("main").evaluate((main) => main.scrollTo(0, main.scrollHeight));
  await expect(page.getByRole("link", { name: /The Matrix/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Lost/ })).toBeVisible();
  const files = await readFiles();
  expect(files["Home/clip.mkv"]!.titleId ?? null).toBeNull();
  if (process.env["TRIAL_PICTURE"]) await page.screenshot({ path: process.env["TRIAL_PICTURE"] });
});
