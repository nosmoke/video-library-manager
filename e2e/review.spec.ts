import { expect, test, type Page } from "@playwright/test";
import {
  fileSchema,
  packFile,
  packTitle,
  shardOf,
  titleSchema,
  unpackFile,
} from "../packages/core/src/index.ts";

/** Works through the review list on the website, with a made-up TMDB. */
const OWNER = "owner@example.com";
const DATABASE = "http://127.0.0.1:8080";
const DOCUMENTS = "projects/demo-vlm/databases/(default)/documents";
const asAdmin = { Authorization: "Bearer owner", "Content-Type": "application/json" };

type Value = Record<string, unknown>;
function encode(value: unknown): Value {
  if (value === null) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number")
    return Number.isInteger(value) ? { integerValue: value } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  return { mapValue: { fields: fieldsOf(value as object) } };
}
const fieldsOf = (record: object) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, encode(value)]));

async function write(path: string, record: object) {
  const response = await fetch(`${DATABASE}/v1/${DOCUMENTS}/${path}`, {
    method: "PATCH",
    headers: asAdmin,
    body: JSON.stringify({ fields: fieldsOf(record) }),
  });
  expect(response.ok).toBe(true);
}
async function read(path: string) {
  const response = await fetch(`${DATABASE}/v1/${DOCUMENTS}/${path}`, { headers: asAdmin });
  return ((await response.json()) as { fields?: Record<string, Value> }).fields;
}

const file = (path: string, titleId: string, fields: object) =>
  fileSchema.parse({
    rootId: "r", path, titleId, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
    identifiedBy: "claude", confidence: 0.4, needsReview: true, ...fields,
  }); // prettier-ignore
const title = (kind: string, name: string, year: number) =>
  titleSchema.parse({ kind, name, year, source: "claude", createdAt: 1, updatedAt: 1 });

const files = {
  office1: file("TV/The Office/The.Office.S01E01.mkv", "office", { type: "episode", season: 1, episode: 1, durationSeconds: 1325 }),
  office2: file("TV/The Office/The.Office.S01E02.mkv", "office", { type: "episode", season: 1, episode: 2 }),
  crash: file("Movies/Crash.avi", "crash", { type: "movie", reviewReason: "several", durationSeconds: 6723 }),
}; // prettier-ignore
const titles = {
  office: title("series", "The Office", 2005),
  crash: title("movie", "Crash", 2004),
};

async function openReview(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  const uid = await page.evaluate(async (email) => {
    type Test = { signInForTest(a: string): Promise<{ user: { uid: string } }> };
    return (await (window as unknown as Test).signInForTest(email)).user.uid;
  }, OWNER);
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();

  await write(`libraries/${uid}/settings/shared`, { tmdbKey: "0".repeat(32) });
  const shards = new Map<
    string,
    { titles: Record<string, string>; files: Record<string, string> }
  >();
  const shard = (id: string) => {
    const found = shards.get(shardOf(id)) ?? { titles: {}, files: {} };
    shards.set(shardOf(id), found);
    return found;
  };
  for (const [id, record] of Object.entries(files)) {
    await write(`libraries/${uid}/files/${id}`, record);
    shard(id).files[id] = packFile(record);
  }
  for (const [id, record] of Object.entries(titles)) {
    await write(`libraries/${uid}/titles/${id}`, record);
    shard(id).titles[id] = packTitle(record);
  }
  for (const [id, record] of shards)
    await write(`libraries/${uid}/index/${id}`, { ...record, updatedAt: new Date() });
  await page.goto("/#/review");
  return uid;
}

test.beforeEach(async ({ page }) => {
  await fetch(`${DATABASE}/emulator/v1/${DOCUMENTS}`, { method: "DELETE" });
  await page.route("https://image.tmdb.org/**", (route) => route.abort());
  await page.route("https://static.tvmaze.com/**", (route) => route.abort());
  await page.route("https://api.tvmaze.com/**", (route) =>
    route.fulfill({ json: [], headers: { "Access-Control-Allow-Origin": "*" } }),
  );
  await page.route("https://api.themoviedb.org/3/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const crash = { id: 884, title: "Crash", original_title: "Crash", release_date: "1996-07-17", vote_count: 900, poster_path: "/crash.jpg" }; // prettier-ignore
    return route.fulfill({
      json: path.includes("/search/")
        ? { results: [crash] }
        : { ...crash, genres: [{ name: "Drama" }] },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
});

test("a guess is confirmed for all episodes, and another one is corrected", async ({ page }) => {
  const uid = await openReview(page);
  const items = page.getByRole("main").getByRole("listitem");
  await expect(page.getByText("Several titles have this name.")).toBeVisible();
  await expect(items).toHaveCount(2);
  await expect(page.getByText("Movie · 2004 · 1:52:03")).toBeVisible();
  await page.getByText("Show the 2 files").click();
  await expect(page.getByText("Season 1, episode 1 · 22:05")).toBeVisible();
  await expect(page.getByText("Season 1, episode 2 · Length not known")).toBeVisible();
  // The website cannot play.
  await expect(page.getByRole("button", { name: /^Play/ })).toHaveCount(0);
  await page.getByText("Show the 2 files").click();

  await items.filter({ hasText: "The Office" }).getByRole("button", { name: "Correct" }).click();
  await expect(items).toHaveCount(1);
  for (const id of ["office1", "office2"])
    expect(await read(`libraries/${uid}/files/${id}`)).toMatchObject({
      identifiedBy: { stringValue: "user" },
      needsReview: { booleanValue: false },
      titleId: { stringValue: "office" },
    });

  await items.getByRole("button", { name: "Change…" }).click();
  const dialog = page.getByRole("dialog", { name: "What is this?" });
  await dialog.getByLabel("Year").fill("1996");
  await dialog.getByRole("radio", { name: "Crash (1996)" }).check();
  await dialog.getByLabel("Edition").fill("Uncut");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Nothing to review" })).toBeVisible();

  const record = await read(`libraries/${uid}/files/crash`);
  const titleId = String(record!.titleId!.stringValue);
  expect(titleId).not.toBe("crash");
  expect(await read(`libraries/${uid}/titles/${titleId}`)).toMatchObject({
    year: { integerValue: "1996" },
  });
  // The wrong title has no files left.
  await expect.poll(() => read(`libraries/${uid}/titles/crash`)).toBeUndefined();
  const index = await read(`libraries/${uid}/index/${shardOf("crash")}`);
  const packed = (index!.files as { mapValue: { fields: Record<string, Value> } }).mapValue.fields;
  expect(unpackFile(String(packed.crash!.stringValue))).toMatchObject({
    titleId,
    edition: "Uncut",
  });
});

test("the review list and its dialog fit the screen", async ({ page }) => {
  await openReview(page);
  await page.getByText("Show the 2 files").click();
  await page.getByRole("button", { name: "Change…" }).first().click();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const dialog = (await page.getByRole("dialog").boundingBox())!;
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(width);
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/review-${width}.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/list-${width}.png` });
});
