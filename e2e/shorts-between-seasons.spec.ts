import { expect, test } from "@playwright/test";
import { episodeInfoSchema, fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary, write } from "./library.ts";

const file = (path: string, season: number, episode: number) =>
  fileSchema.parse({
    rootId: "root", path: `TV/Harbor Tales/${path}`, titleId: "harbor", type: "episode", season, episode,
    size: 1, modifiedAt: 1, fingerprint: path, addedAt: 1, updatedAt: 1, identifiedBy: "claude",
    confidence: 1, durationSeconds: 180, height: 2160,
  }); // prettier-ignore
const names = ["The Kite", "The Lantern Race", "A Boat for Two"];
const files = new Map([
  ...names.map((name, i) => [`a${i}`, file(`Season 0 - Shorts/Tales - 0x${i + 1} - ${name} (720p).mp4`, 0, i + 1)] as const),
  ...names.map((name, i) => [`b${i}`, file(`Season 1.5 - Shorts/Tales - 1.5x0${i + 1} - ${name} Again (2160p).mp4`, 10015, i + 1)] as const),
  ...[1, 2, 3].map((season) => [`s${season}`, file(`Season ${season}/Tales - ${season}x01.mkv`, season, 1)] as const),
]); // prettier-ignore

test("shorts are between the seasons where they came out", async ({ page, isMobile }) => {
  await clearDatabase();
  const library = await openLibrary(page);
  const titles = new Map([
    ["harbor", titleSchema.parse({ kind: "series", name: "Harbor Tales", source: "tmdb", createdAt: 1, updatedAt: 1 })],
  ]); // prettier-ignore
  const episodes = [1, 2, 3].map((season) =>
    episodeInfoSchema.parse({ season, episode: 1, name: `The Mill ${season}` }),
  );
  await write(Object.fromEntries([...files].map(([id, one]) => [`${library}/files/${id}`, one])));
  await fill(
    library,
    { titles, files, episodes: new Map([["harbor", { episodes, updatedAt: 1 }]]) },
    titles.keys(),
  );
  await page.goto("/#/title/harbor");
  const seasons = page.getByRole("group", { name: "Seasons" }).getByRole("button");
  await expect(seasons).toHaveText(["Shorts", "1", "1.5 Shorts", "2", "3"]);
  await expect(page.locator(".facts").first()).toContainText("3 seasons, 9 episodes");
  const shot = async (name: string) => {
    if (!process.env.VLM_SCREENSHOTS) return;
    await seasons.first().scrollIntoViewIfNeeded();
    const size = isMobile ? "phone" : "desktop";
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/${name}-${size}.png` });
  };
  await expect(page.getByRole("heading", { name: /^Shorts/ })).toBeVisible();
  await expect(page.locator(".episodes .file-name")).toHaveText(names);
  await shot("before-season-1");
  await page.getByRole("button", { name: "Season 1.5: Shorts", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Season 1\.5: Shorts/ })).toBeVisible();
  await expect(page.locator(".episodes .file-name")).toHaveText(
    names.map((name) => `${name} Again`),
  );
  await shot("season-1.5");
});
