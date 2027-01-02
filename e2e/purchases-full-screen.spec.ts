import { expect, test } from "@playwright/test";
import { titleSchema } from "@vlm/core";
import { pageOf } from "../packages/core/test/purchases-page.ts";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** What the interface asks of the Windows app. full_screen_video.rs tests the key in a real browser. */
test("a purchase on YouTube opens in full screen, unless that is turned off", async ({ page }) => {
  await clearDatabase();
  const opened: object[] = [];
  await standInForNative(page, () => null, {
    open_full_screen: (args: object) => void opened.push({ isFull: true, ...args }),
    open_link: (args: object) => void opened.push({ isFull: false, ...args }),
  });
  const library = await openLibrary(page);
  const lantern = titleSchema.parse({
    kind: "movie", source: "tmdb", createdAt: 1, updatedAt: 1, name: "Lantern", year: 1976,
    tmdb: { type: "movie", id: 1, fetchedAt: 1 },
  }); // prettier-ignore
  await fill(library, { titles: new Map([["lantern", lantern]]), files: new Map(), episodes: new Map() }, ["lantern"]); // prettier-ignore
  await page.goto("/#/purchases");
  const field = page.getByLabel("Source of the page");
  await expect(field).toBeEnabled();
  const bought = { id: "lantern0001", name: "Lantern (1976)", more: "Drama • 1976", length: "1:40:10" }; // prettier-ignore
  await field.evaluate(
    (target, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      target.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    },
    pageOf([bought]),
  );
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Your library has 1 purchase")).toBeVisible();

  const url = "https://www.youtube.com/watch?v=lantern0001";
  const play = async () => {
    await page.goto("/#/title/lantern");
    await page.getByRole("button", { name: "Play on YouTube", exact: true }).click();
  };
  await play();
  await expect.poll(() => opened).toEqual([{ isFull: true, url, name: "Lantern" }]);

  await page.goto("/#/settings");
  const setting = page.getByRole("checkbox", { name: "Play YouTube purchases in full screen" });
  await expect(setting).toBeChecked();
  await setting.uncheck();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/youtube-full-screen.png` });
  await play();
  await expect.poll(() => opened.slice(1)).toEqual([{ isFull: false, url }]);
});
