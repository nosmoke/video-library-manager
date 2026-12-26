import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

/** Chooses between the pictures of titles without a poster, on the website. */
const title = (kind: string, name: string, year: number, picture: object | null) =>
  titleSchema.parse({ kind, name, year, picture, source: "claude", createdAt: 1, updatedAt: 1 });
const file = (path: string, titleId: string) =>
  fileSchema.parse({
    rootId: "r", path, titleId, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
    hasThumbnail: true, type: "short",
  }); // prettier-ignore

/** A picture with a word on it, so that a person can tell them apart in a screenshot. */
async function draw(page: Page, text: string, color: string, width: number, height: number) {
  const base64 = await page.evaluate(
    ([word, shadeOf, w, h]) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [w, h];
      const context = canvas.getContext("2d")!;
      const shade = context.createLinearGradient(0, 0, w, h);
      shade.addColorStop(0, shadeOf);
      shade.addColorStop(1, "#101018");
      context.fillStyle = shade;
      context.fillRect(0, 0, w, h);
      context.fillStyle = "white";
      context.textAlign = "center";
      context.font = `bold ${Math.round(w / 9)}px sans-serif`;
      word.split("\n").forEach((line, i) => context.fillText(line, w / 2, h / 2 + (i * w) / 7));
      return canvas.toDataURL("image/jpeg").split(",")[1]!;
    },
    [text, color, width, height] as const,
  );
  return { width, height, image: new Uint8Array(Buffer.from(base64, "base64")) };
}

async function openPosters(page: Page) {
  await clearDatabase();
  const library = await openLibrary(page);
  const waiting = { state: "review", changedAt: 5000 };
  const sample = {
    titles: new Map([
      ["harbor", title("short", "Silent Harbor", 2007, waiting)],
      ["lantern", title("other", "The Paper Lantern", 2015, waiting)],
      ["done", title("short", "Velvet Bridge", 2011, { state: "settled", changedAt: 5000 })],
    ]),
    files: new Map([
      ["f1", file("Shorts/Silent Harbor (2007).mkv", "harbor")],
      ["f2", file("Web/The Paper Lantern.mp4", "lantern")],
      ["f3", file("Shorts/Velvet Bridge.mkv", "done")],
    ]),
    episodes: new Map(),
  };
  await fill(library, sample, sample.titles.keys());
  const poster = await draw(page, "SILENT\nHARBOR", "#3478c0", 400, 600);
  const moment = await draw(page, "Silent Harbor", "#803050", 400, 225);
  const still = await draw(page, "", "#60a070", 400, 225);
  const web = { from: "web", page: "https://www.example.com/silent-harbor", seconds: null };
  const lantern = await draw(page, "The Paper Lantern", "#c07020", 400, 225);
  await write({
    [`${library}/files/f1`]: sample.files.get("f1")!,
    [`${library}/files/f2`]: sample.files.get("f2")!,
    [`${library}/thumbnails/f1`]: { ...poster, mime: "image/jpeg", createdAt: 5000 },
    [`${library}/thumbnails/f2`]: { ...lantern, mime: "image/jpeg", createdAt: 5000 },
    [`${library}/pictures/harbor`]: {
      createdAt: 5000,
      chosen: 0,
      options: [
        { ...web, ...poster },
        { from: "title", page: null, seconds: 64, ...moment },
        { from: "video", page: null, seconds: null, ...still },
      ],
    },
    [`${library}/pictures/lantern`]: {
      createdAt: 5000,
      chosen: 0,
      options: [
        { from: "title", page: null, seconds: 12, ...lantern },
        { from: "video", page: null, seconds: null, ...still },
      ],
    },
  });
  await page.goto("/#/review");
  await page.getByRole("link", { name: "Posters 2" }).click();
  return library;
}

const pressed = (page: Page, name: string) =>
  page.getByRole("list", { name: `Pictures for ${name}` }).getByRole("button", { pressed: true });

test("a person keeps the chosen picture, takes another one, or wants none", async ({ page }) => {
  const library = await openPosters(page);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 2 })).toHaveText([
    "Silent Harbor",
    "The Paper Lantern",
  ]);
  await expect(pressed(page, "Silent Harbor")).toHaveAccessibleName("From the web: example.com");
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.VLM_SCREENSHOTS}/posters-${page.viewportSize()!.width}.png`,
    });

  // Another one, and then once more, because the first click was a slip.
  await main.getByRole("button", { name: "From the video", exact: true }).first().click();
  await expect(main.getByText("Saved")).toHaveCount(1);
  await main.getByRole("button", { name: "Title in the video, at 1:04" }).click();
  await expect(pressed(page, "Silent Harbor")).toHaveAccessibleName("Title in the video, at 1:04");
  const record = async (collection: string, id: string) =>
    (await list(`${library}/${collection}`)).find(({ name }) => name.endsWith(`/${id}`))?.fields;
  const options = await record("titles", "harbor");
  expect(options).toMatchObject({
    userFields: { arrayValue: { values: [{ stringValue: "picture" }] } },
  });
  expect(await record("pictures", "harbor")).toBeUndefined();

  // The poster in the library changes at once, although this device had kept the old one.
  await main.getByRole("link", { name: "Silent Harbor" }).click();
  const shown = page.locator("main img.poster").first();
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalHeight)).toBe(225); // prettier-ignore

  await page.goto("/#/review/posters");
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["The Paper Lantern"]);
  await main.getByRole("button", { name: "No picture" }).click();
  await expect(main.getByText("Saved")).toBeVisible();
  await page.goto("/#/title/lantern");
  await expect(page.locator("main .no-poster").first()).toBeVisible();
});

test("all pictures on the page are kept at once, and the page fits the screen", async ({
  page,
}) => {
  const library = await openPosters(page);
  await expect(page.getByRole("list", { name: "Pictures for Silent Harbor" })).toBeVisible();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  await expect(page.getByRole("button", { name: "More from the video" })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep all 2 on this page" }).click();
  await expect(page.getByText("Saved")).toHaveCount(2);
  await expect.poll(async () => (await list(`${library}/pictures`)).length).toBe(0);
  await page.getByRole("link", { name: "Identification 0" }).click();
  await page.getByRole("link", { name: "Posters 0" }).click();
  await expect(page.getByRole("heading", { name: "No posters to review" })).toBeVisible();
  // The website cannot look for more.
  await expect(page.getByRole("button", { name: "Look for posters now" })).toHaveCount(0);
});
