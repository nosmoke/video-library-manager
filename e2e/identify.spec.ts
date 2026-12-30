import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWNER, clearDatabase, list, ownerId, signIn } from "./emulator.ts";
import { fileSchema, sharedSettingsSchema, titleSchema } from "@vlm/core";
import { fill, openLibrary, write, openPage } from "./library.ts";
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
let played: string[];
/** The titles whose posters were searched for on the web. */
let searched: object[];
/** The moments of videos that pictures were taken of. */
let pictured: number[][];
/** Whether Windows can look into the videos. */
let hasFrames: boolean;
/** Whether Claude knows more than the first time. */
let isWiser: boolean;

const PIXEL =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AR//Z"; // prettier-ignore

/** What follows the end of a JPEG is not shown, and makes each of them another picture. */
const pictureOf = (what: string | number) =>
  Buffer.concat([Buffer.from(PIXEL, "base64"), Buffer.from(String(what))]).toString("base64");

/** A black picture, and then the name of the video. */
const FRAMES = [
  { seconds: 0, lines: [], brightness: 0, contrast: 0 },
  {
    seconds: 64,
    lines: [{ text: "HARBOR", top: 0.4, height: 0.2, width: 0.5 }],
    brightness: 0.2,
    contrast: 0.2,
  },
];

function claude({ question, schema }: { question: string; schema: string }) {
  const entries = JSON.parse(question) as Entry[];
  if (schema.includes('"videos"')) {
    const videos = entries.flatMap(({ n, path }) => (path.includes("Otters") ? [n] : []));
    const series = [{ title: "Told by Otters", videos, confidence: 0.9 }];
    return JSON.stringify({ is_error: false, structured_output: { series } });
  }
  if (schema.includes('"concerts"'))
    return JSON.stringify({ is_error: false, structured_output: { concerts: [] } });
  if (schema.includes('"pages"')) {
    searched.push(...entries);
    const items = entries.map(({ n }) => ({ n, pages: ["https://example.com/poster"] }));
    return JSON.stringify({ is_error: false, structured_output: { items } });
  }
  questions.push(entries);
  const items = entries.map(({ n, path, episodes, choices }) => {
    if (path.includes("Otters"))
      return {
        n, kind: "series", role: "main", title: "Told by Otters", choice: "none", confidence: 0.9,
      }; // prettier-ignore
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
    if (path.includes("Harbor"))
      return { n, kind: "short", role: "main", title: "Harbor", year: 2007, confidence: 0.4 };
    const role = path.includes("railer") ? "trailer" : "main";
    return {
      n,
      kind: "movie",
      role,
      title: "The Matrix",
      year: 1999,
      confidence: path.includes("unclear") && !isWiser ? 0.4 : 0.9,
    };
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
  searched = [];
  pictured = [];
  hasFrames = false;
  played = [];
  isWiser = false;
  folder = await mkdtemp(join(tmpdir(), "vlm-"));
  await standInForNative(page, () => folder, {
    has_claude_api_key: () => false,
    play_video: ({ file }: { file: string }) => played.push(file),
    playback_report: () => ({
      openSeconds: 3700, handedOver: false, playedSeconds: null, furthestSeconds: null, durationSeconds: null,
    }), // prettier-ignore
    playback_saved: () => void played.push("closed"),
    ask_claude: (question: { question: string; schema: string; search: boolean }) => {
      // Only this question may use the web.
      expect(question.search).toBe(question.schema.includes('"pages"'));
      return claude(question);
    },
    read_frames: ({ parts }: { parts?: number[] }) => {
      if (!hasFrames || !parts) return hasFrames ? FRAMES : [];
      return parts.map((part) => ({
        seconds: Math.round(part * 6000), lines: [], brightness: 0.5, contrast: 0.2,
      })); // prettier-ignore
    },
    pictures_at: ({ seconds }: { seconds: number[] }) => {
      pictured.push(seconds);
      return seconds.map((at) => ({ width: 320, height: 180, image: pictureOf(at) }));
    },
    web_pictures: ({ pages }: { pages: string[] }) =>
      pages.map((from) => ({
        width: 400,
        height: 600,
        image: pictureOf(from),
        page: from,
        lines: [],
      })),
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
  await openPage(page, "This PC");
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
  await openPage(page, "This PC");
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "6 new.");

  await openPage(page, "Identification");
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

test("a video plays from the review list without a trace, and is tried again there", async ({
  page,
}) => {
  await putVideos(folder, ["Movies/unclear.mkv"]);
  await signIn(page, OWNER);
  await openPage(page, "This PC");
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "1 new.");
  await openPage(page, "Identification");
  await page.getByLabel("TMDB key").fill("0".repeat(32));
  await page.getByRole("button", { name: "Save" }).first().click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();

  await page.goto("/#/review");
  await expect(page.getByText("Movie · 1999 · 1:02:05")).toBeVisible();
  await page.getByRole("button", { name: "Play unclear.mkv" }).click();
  await expect(page.getByText("Opening unclear.mkv in your player")).toBeVisible();
  await expect.poll(() => played).toEqual([`${folder}\\Movies\\unclear.mkv`, "closed"]);
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/play-review.png` });

  // Trying again changes nothing until Claude is certain.
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByText("Claude is still not certain, so nothing was changed."),
  ).toBeVisible();
  await expect(page.getByText("Claude is not sure what this is.")).toBeVisible();
  isWiser = true;
  await page.getByRole("button", { name: "Try all again" }).click();
  await expect(page.getByText("1 of 1 video is certain now, and left this list.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Nothing to review" })).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/tried-review.png` });
  await page.goto("/#/history");
  await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
  await expect(page.locator(".rows li")).toHaveCount(0);
});

test("a scan goes first after an update of the app, also when the daily limit delays it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await putVideos(folder, ["Movies/The.Matrix.1999.mkv"]);
  await signIn(page, OWNER);
  await openPage(page, "This PC");
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "1 new.");
  await openPage(page, "Identification");
  await page.getByLabel("TMDB key").fill("0".repeat(32));
  await page.getByRole("button", { name: "Save" }).first().click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();

  await putVideos(folder, ["Movies/unclear.mkv"]);
  const restart = async (writes: number, items: Record<string, string>) => {
    await page.evaluate(
      ([amount, changes]) => {
        const usage = JSON.parse(localStorage.getItem("vlm.usage")!) as {
          days: Record<string, { writes: number }>;
        };
        for (const day of Object.values(usage.days)) day.writes = amount;
        localStorage.setItem("vlm.usage", JSON.stringify(usage));
        for (const [key, value] of Object.entries(changes)) localStorage.setItem(key, value);
      },
      [writes, items] as const,
    );
    await page.reload();
  };
  await restart(17_990, { "vlm.scannedByVersion": "0.0.1" });
  const main = page.getByRole("main");
  await expect(main.getByText("It waits until the library is scanned")).toBeVisible({
    timeout: 40_000,
  });
  await main.getByRole("link", { name: "Look at the scan" }).click();
  await expect(main.getByText("Paused to stay within today’s free Firebase limit")).toBeVisible();
  await expect(main.getByText("New videos are identified after the scan.")).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/scan-first.png` });
  expect(Object.keys(await readFiles())).toEqual(["Movies/The.Matrix.1999.mkv"]);

  // The next day.
  await restart(0, { "vlm.scanContinuesAt": "1" });
  await expect
    .poll(async () => (await readFiles())["Movies/unclear.mkv"]?.titleId, { timeout: 40_000 })
    .toBeTruthy();
});

test("shorts that were identified before are grouped into their web series", async ({ page }) => {
  const library = await openLibrary(page);
  const names = ["Castle - Told by Otters", "Meadow - Told by Otters", "Lamp"];
  const stamps = { createdAt: 1, updatedAt: 1 };
  const titles = new Map(
    names.map((name) => [
      name,
      titleSchema.parse({ kind: "short", name, source: "claude", ...stamps }),
    ]),
  );
  const files = new Map(
    names.map((name) => [
      `file ${name}`,
      fileSchema.parse({
        rootId: "r", path: `Shorts/${name}.mp4`, titleId: name, type: "short", size: 1, modifiedAt: 1,
        fingerprint: name, addedAt: 1, identifiedBy: "claude", hasThumbnail: true, ...stamps,
      }),
    ]),
  ); // prettier-ignore
  await write({
    ...Object.fromEntries([...files].map(([id, file]) => [`${library}/files/${id}`, file])),
    [`${library}/settings/shared`]: { tmdbKey: "0".repeat(32) },
  });
  await fill(library, { titles, files, episodes: new Map() }, names);
  await page.goto("/#/identification");
  await page.getByRole("button", { name: "Start" }).click();
  await page.goto("/#/web-series?show=wall");
  await expect(page.locator("main .card")).toContainText("Told by Otters", { timeout: 30_000 });
  await expect(page.locator("main .card-more")).toHaveText("2 videos");
  await page.goto("/#/shorts?show=wall");
  await expect(page.locator("main .card-name")).toHaveText(["Lamp"]);
  await expect
    .poll(async () => JSON.stringify(await list(`${library}/settings`)))
    .toContain("webSeriesCheckedAt");
});

test("the window responds while the names of a long series are compared", async ({ page }) => {
  const library = await openLibrary(page);
  const words =
    "mill barn wheel harbor river stone lantern garden winter silver forest bridge castle engine " +
    "market orchard shadow thunder valley window copper meadow candle island tunnel feather";
  const all = words.split(" ");
  const nameOf = (n: number, step: number) =>
    [1, 3, 5, 7].map((by, i) => all[(n * by + step * (i + 1)) % all.length]).join(" ");
  const COUNT = 600;
  const stamps = { createdAt: 1, updatedAt: 1 };
  const series = titleSchema.parse({ kind: "series", name: "Kite Club", source: "claude", ...stamps }); // prettier-ignore
  const files = new Map(
    Array.from({ length: COUNT }, (_, n) => [
      `f${n}`,
      fileSchema.parse({
        rootId: "r", path: `Clips/Kite Club - ${nameOf(n, 1)} - ${n} ${nameOf(n, 2)}.mp4`, titleId: "w",
        type: "episode", size: 1, modifiedAt: 1, fingerprint: String(n), addedAt: 1,
        identifiedBy: "claude", hasThumbnail: true, ...stamps,
      }),
    ]),
  ); // prettier-ignore
  const episodes = Array.from({ length: COUNT }, (_, n) => ({
    season: 1 + Math.floor(n / 100), episode: 1 + (n % 100), name: nameOf(n, 5), airDate: null,
    overview: null, runtimeMinutes: null,
  })); // prettier-ignore
  await fill(library, { titles: new Map([["w", series]]), files, episodes: new Map() }, ["w"]);
  await write({
    [`${library}/episodes/w`]: { episodes, updatedAt: 1 },
    [`${library}/settings/shared`]: sharedSettingsSchema.parse({
      tmdbKey: "0".repeat(32), webSeriesCheckedAt: 1, coversCheckedAt: 1, concertsCheckedAt: Date.now(),
      namesCheckedAt: 1, allPairsCheckedAt: 1, numberedPairsCheckedAt: 1,
    }),
  }); // prettier-ignore

  await page.goto("/#/identification");
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();
  await page.evaluate(() => {
    const state = window as unknown as { longest: number };
    let last = performance.now();
    state.longest = 0;
    setInterval(() => {
      const now = performance.now();
      state.longest = Math.max(state.longest, now - last);
      last = now;
    }, 20);
  });
  await page.getByRole("button", { name: "Start" }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("vlm.comparedNames")), { timeout: 60_000 })
    .toContain('"w"');
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest);
  expect(longest).toBeLessThan(1000);
});

test("an episode that was taken for a featurette gets its place in the list", async ({ page }) => {
  const library = await openLibrary(page);
  const stamps = { createdAt: 1, updatedAt: 1 };
  const series = titleSchema.parse({ kind: "series", name: "Animal Rescue", source: "claude", ...stamps }); // prettier-ignore
  const file = fileSchema.parse({
    rootId: "r", path: "Animal Rescue/Season 1/Meet the Owls (1080p).mp4", titleId: "w", type: "other",
    role: "featurette", label: "Meet the Owls", season: 1, size: 1, modifiedAt: 1, fingerprint: "a",
    addedAt: 1, identifiedBy: "claude", hasThumbnail: true, ...stamps,
  }); // prettier-ignore
  const files = new Map([["a", file]]);
  const episodes = ["The Lost Otter", "Meet the Owls"].map((name, i) => ({
    season: 1, episode: i + 1, name, airDate: null, overview: null, runtimeMinutes: null,
  })); // prettier-ignore
  await write({ [`${library}/files/a`]: file });
  await fill(library, { titles: new Map([["w", series]]), files, episodes: new Map() }, ["w"]);
  await write({
    [`${library}/episodes/w`]: { episodes, updatedAt: 1 },
    [`${library}/settings/shared`]: sharedSettingsSchema.parse({
      tmdbKey: "0".repeat(32), webSeriesCheckedAt: 1, coversCheckedAt: 1, concertsCheckedAt: Date.now(),
      namesCheckedAt: 1, allPairsCheckedAt: 1, numberedPairsCheckedAt: 1,
    }),
  }); // prettier-ignore

  await page.goto("/#/title/w");
  await expect(page.getByRole("heading", { name: "Season 1: featurettes" })).toBeVisible();
  await page.goto("/#/identification");
  await page.getByRole("button", { name: "Start" }).click();
  await expect
    .poll(async () => JSON.stringify(await list(`${library}/files`)))
    .toContain('"role":{"stringValue":"main"}');
  const saved = JSON.stringify(await list(`${library}/files`));
  for (const part of ['"type":{"stringValue":"episode"}', '"episode":{"integerValue":"2"}'])
    expect(saved).toContain(part);
  expect(questions).toEqual([]);
  await page.goto("/#/title/w");
  await expect(page.locator(".episodes").getByText("Meet the Owls (1080p).mp4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Season 1: featurettes" })).toHaveCount(0);
});

test("with a key for TheTVDB, videos in the library get a place in the list from there", async ({
  page,
}) => {
  const library = await openLibrary(page);
  const stamps = { createdAt: 1, updatedAt: 1 };
  const series = titleSchema.parse({
    kind: "series", isWeb: true, name: "Lantern Reviews", source: "claude", ...stamps,
  }); // prettier-ignore
  const names = ["The Mill", "The Ferry", "The Tower"];
  const files = new Map(
    names.map((name) => [
      `file ${name}`,
      fileSchema.parse({
        rootId: "r", path: `Clips/${name} - Lantern Reviews.mp4`, titleId: "w", type: "episode", size: 1, modifiedAt: 1,
        fingerprint: name, addedAt: 1, identifiedBy: "claude", hasThumbnail: true, ...stamps,
      }),
    ]),
  ); // prettier-ignore
  await write(Object.fromEntries([...files].map(([id, file]) => [`${library}/files/${id}`, file])));
  await fill(library, { titles: new Map([["w", series]]), files, episodes: new Map() }, ["w"]);
  await write({
    [`${library}/settings/shared`]: sharedSettingsSchema.parse({
      tmdbKey: "0".repeat(32), webSeriesCheckedAt: 1, coversCheckedAt: 1, concertsCheckedAt: Date.now(),
    }),
  }); // prettier-ignore

  const asked: string[] = [];
  await page.route("https://api4.thetvdb.com/v4/**", (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.slice(4);
    asked.push(path);
    if (path === "login" && !request.postData()?.includes("good"))
      return route.fulfill({ status: 401, json: { status: "failure" }, headers });
    const episodes = ["The Tower", "The Pond", "The Mill"].map((name, i) => ({
      seasonNumber: 1, number: i + 1, name, aired: "2015-02-01", overview: null, runtime: 2,
    })); // prettier-ignore
    const data: Record<string, object> = {
      login: { token: "T" },
      search: [{ tvdb_id: "7", name: "Lantern Reviews", year: "2014" }],
      "series/7/episodes/default": { series: { originalLanguage: "eng" }, episodes },
    };
    return route.fulfill({ json: { data: data[path], links: { next: null } }, headers });
  });

  await page.goto("/#/identification");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();
  const key = page.getByLabel("TheTVDB key");
  const save = page.locator("form", { has: key }).getByRole("button", { name: "Save" });
  await key.fill("bad");
  await save.click();
  await expect(page.getByText("TheTVDB did not accept the key.")).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/tvdb-key.png` });
  expect(asked).toEqual(["login"]);
  await key.fill("good");
  await save.click();
  await expect
    .poll(async () => JSON.stringify(await list(`${library}/titles`)))
    .toContain('"id":{"integerValue":"7"}');
  expect(questions).toEqual([]);

  await page.goto("/#/title/w");
  await expect(page.locator(".episodes .file-name")).toHaveText([
    "The Tower",
    "The Pond",
    "The Mill",
  ]);
  await expect(page.getByRole("heading", { name: "Other videos" })).toBeVisible();
  await expect(page.locator(".file-list ul .file-name")).toHaveText(["The Ferry"]);
  await expect(page.getByRole("link", { name: "TheTVDB" })).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/tvdb-page.png`, fullPage: true });
});

test("with a key for OMDb, scores and an age rating come to titles in the library", async ({
  page,
}) => {
  const library = await openLibrary(page);
  const matrix = titleSchema.parse({
    kind: "movie", name: "The Matrix", year: 1999, source: "tmdb", createdAt: 1, updatedAt: 1, filmSeries: {}, people: {},
    art: {}, tmdb: { type: "movie", id: 603, posterPath: "/matrix.jpg", fetchedAt: 1, refreshAt: Date.now() + 1e9 },
  }); // prettier-ignore
  const file = fileSchema.parse({
    rootId: "r", path: "Matrix.mkv", titleId: "m", type: "movie", size: 1, modifiedAt: 1, fingerprint: "m", addedAt: 1,
    updatedAt: 1, identifiedBy: "claude",
  }); // prettier-ignore
  await write({ [`${library}/files/f`]: file });
  await fill(
    library,
    { titles: new Map([["m", matrix]]), files: new Map([["f", file]]), episodes: new Map() },
    ["m"],
  );
  await write({
    [`${library}/settings/shared`]: sharedSettingsSchema.parse({
      tmdbKey: "0".repeat(32), webSeriesCheckedAt: 1, coversCheckedAt: 1, concertsCheckedAt: Date.now(), namesCheckedAt: 1,
    }),
  }); // prettier-ignore
  await page.route("https://api.themoviedb.org/3/movie/603/external_ids*", (route) =>
    route.fulfill({
      json: { imdb_id: "tt0133093" },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  const asked: string[] = [];
  let isUsedUp = false;
  await page.route("https://www.omdbapi.com/**", (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    const query = new URL(route.request().url()).searchParams;
    const refuse = (Error: string) =>
      route.fulfill({ status: 401, json: { Response: "False", Error }, headers });
    if (query.get("apikey") !== "good") return refuse("Invalid API key!");
    asked.push(query.get("i")!);
    if (isUsedUp) return refuse("Request limit reached!");
    return route.fulfill({
      json: {
        Response: "True", Rated: "R", imdbRating: "8.7", imdbVotes: "2,000,000", Metascore: "73",
        Awards: "Won 4 Oscars. 42 wins & 52 nominations total", BoxOffice: "$172,076,928",
        Ratings: [{ Source: "Rotten Tomatoes", Value: "83%" }],
      },
      headers,
    }); // prettier-ignore
  });

  await page.goto("/#/identification");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();
  const key = page.getByLabel("OMDb key");
  const save = page.locator("form", { has: key }).getByRole("button", { name: "Save" });
  await key.fill("bad");
  await save.click();
  await expect(page.getByText("OMDb did not accept the key.")).toBeVisible();
  await key.fill("good");
  await save.click();
  await expect(
    page.getByText("1 of 1 titles were looked up, and 1 of them have a score."),
  ).toBeVisible();
  expect(asked).toContain("tt0133093");
  expect(questions).toEqual([]);
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/omdb-key.png`, fullPage: true });

  await page.goto("/#/title/m");
  await expect(page.getByRole("list", { name: "Scores" })).toContainText("8.7");
  await expect(page.getByText("Won 4 Oscars. 42 wins & 52 nominations total")).toBeVisible();
  await expect(page.locator(".facts").first()).toContainText("R");

  // A key whose lookups are used today is still a good one.
  isUsedUp = true;
  await page.goto("/#/identification");
  await key.fill("good");
  await save.click();
  await expect(key).toHaveValue("");
  await expect(page.getByText("OMDb did not accept the key.")).toHaveCount(0);
});

test("a title without a poster gets one from the web, and the review has the others", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await putVideos(folder, ["Movies/Harbor.mkv", "Home/clip.mkv"]);
  hasFrames = true;
  await signIn(page, OWNER);
  await openPage(page, "This PC");
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await scan(page, "2 new.");
  await openPage(page, "Identification");
  await page.getByLabel("TMDB key").fill("0".repeat(32));
  await page.getByRole("button", { name: "Save" }).first().click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Every video in your library has been identified.")).toBeVisible();

  await openPage(page, "Review");
  // Nothing is searched for before its name is certain.
  await page.getByRole("button", { name: "Correct", exact: true }).click();
  await page.getByRole("link", { name: /^Posters/ }).click();
  await page.getByRole("button", { name: "Look for posters now" }).click();
  const options = page.getByRole("list", { name: /^Pictures for/ }).getByRole("listitem");
  await expect(options).toHaveText(
    ["example.com", "Title in the video, at 1:04", "From the video"],
    {
      timeout: 30_000,
    },
  );
  // A home video is private.
  expect(searched).toHaveLength(1);
  expect(pictured).toEqual([[64]]);

  // Each click offers other moments, below the ones that are there.
  const more = page.getByRole("button", { name: "More from the video" });
  await more.click();
  await expect(options).toHaveCount(9);
  await more.click();
  await expect(options).toHaveCount(15);
  const moments = pictured.flat();
  expect(new Set(moments).size).toBe(moments.length);
  hasFrames = false;
  await more.click();
  await expect(
    page.getByText(/^Windows cannot read this kind of video\. With ffmpeg/),
  ).toBeVisible();
  await expect(options).toHaveCount(15);
  await options.last().getByRole("button").click();
  await expect(page.getByText("Saved")).toBeVisible();
  await expect(options.last().getByRole("button")).toHaveAttribute("aria-pressed", "true");

  // After the review, the title itself offers all of it again.
  hasFrames = true;
  await page.getByRole("link", { name: "Harbor", exact: true }).click();
  const change = page.getByRole("button", { name: "Change picture…" });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await change.click();
  const dialog = page.getByRole("dialog", { name: "Change picture" });
  const choices = dialog.getByRole("listitem");
  await expect(choices).toHaveText([
    "The picture until now",
    "Title in the video, at 1:04",
    "From the video",
  ]);
  const pressed = dialog.getByRole("button", { pressed: true });
  await expect(pressed).toHaveAccessibleName("The picture until now");
  await dialog.getByRole("button", { name: "More from the video" }).click();
  await expect(choices).toHaveCount(9);
  await dialog.getByRole("button", { name: "Search the web" }).click();
  await expect(choices).toHaveCount(10);
  expect(searched).toHaveLength(2);
  await dialog.getByRole("button", { name: "Title in the video, at 1:04" }).click();
  await expect(pressed).toHaveAccessibleName("Title in the video, at 1:04");
  const stateOf = async () =>
    JSON.stringify((await list(`libraries/${await ownerId()}/titles`)).map(({ fields }) => fields));
  expect(await stateOf()).toContain('"settled"');
  await dialog.getByRole("button", { name: "No picture" }).click();
  await expect(pressed).toHaveCount(0);
  await expect.poll(stateOf).toContain('"none"');
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("main .no-poster").first()).toBeVisible();
  // And without a picture, it can still get one.
  await change.click();
  await expect(choices).toHaveText(["Title in the video, at 1:04", "From the video"]);
  await choices.first().getByRole("button").click();
  await expect(pressed).toHaveCount(1);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("main img.poster").first()).toBeVisible();
});
