import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { pageOf } from "../packages/core/test/purchases-page.ts";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** Movies that were bought on YouTube, from the source of the page there. */
const title = (name: string, year: number, id: number) =>
  titleSchema.parse({
    kind: "movie", source: "tmdb", createdAt: 1, updatedAt: 1, name, year, tmdb: { type: "movie", id, fetchedAt: 1 },
  }); // prettier-ignore
const titles = new Map([
  ["lantern", title("Lantern", 1976, 1)],
  ["signal", title("Signal", 1980, 2)],
  ["harbor", title("Harbor", 1985, 3)],
]);
const files = new Map([
  [
    "s1",
    fileSchema.parse({
      rootId: "root", path: "Signal.mkv", titleId: "signal", type: "movie", size: 1, modifiedAt: 1, fingerprint: "s1", addedAt: 1, updatedAt: 1,
    }),
  ],
]); // prettier-ignore
const bought = [
  { id: "lantern0001", name: "Lantern (1976)", more: "Drama • 1976", length: "1:40:10" },
  { id: "signal00001", name: "Signal Unrated", more: "Drama • 1980", length: "1:50:00" },
  { id: "unknown0001", name: "Old Harbour", more: "Drama • 1985", length: "1:30:00" },
];

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

async function paste(page: Page, source: string) {
  const field = page.getByLabel("Source of the page");
  await expect(field).toBeEnabled();
  await field.evaluate((target, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    target.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, source);
}

const panelOf = (page: Page) => page.getByRole("region", { name: "Add purchases" });

test("purchases are pasted, checked and played on YouTube", async ({ page }) => {
  await page
    .context()
    .route("https://www.youtube.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>YouTube</title>" }),
    );
  await page.goto("/#/purchases");
  await paste(page, pageOf(bought, { params: "store" }));
  await expect(page.getByRole("alert")).toContainText("This is another page of YouTube");
  await paste(page, pageOf(bought));
  const panel = panelOf(page);
  await expect(panel).toContainText("3 purchases found. Nothing is saved yet.");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByRole("status")).toContainText("Your library has 3 purchases");
  const stored = JSON.stringify(await list(`${library}/discs`));
  expect(stored).toContain("yt:lantern0001");
  // Nothing else of the page is kept.
  expect(stored).not.toContain("browseEndpoint");

  await page.goto("/#/movies?show=wall&video=Only+on+YouTube");
  const names = page.locator("main .grid .card-name");
  await expect(names).toHaveText(["Lantern"]);
  await expect(page.locator("main .card .badge")).toHaveText("YouTube");
  await names.first().click();
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Play on YouTube", exact: true }).click();
  expect((await popup).url()).toBe("https://www.youtube.com/watch?v=lantern0001");
  await page.bringToFront();
  await page.getByRole("button", { name: "Mark as watched" }).click();
  await expect(page.getByRole("button", { name: "Watched", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // With a video here, that comes first, and the purchase is in a list.
  await page.goto("/#/title/signal");
  const own = page.locator(".file-list", { hasText: "Purchased on YouTube" });
  await expect(own).toContainText("Unrated");
  await expect(page.getByRole("button", { name: "Play on YouTube", exact: true })).toHaveCount(0);
  await expect(own.getByRole("button", { name: "Play Signal on YouTube" })).toBeVisible();
  const width = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return main.scrollWidth - main.clientWidth;
  });
  expect(width).toBe(0);
});

test("a person says which movie a purchase is, and a new list keeps that", async ({ page }) => {
  await page.goto("/#/purchases");
  await paste(page, pageOf(bought));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(panelOf(page).getByRole("status")).toContainText("Saved");
  await page.goto("/#/purchase/yt%3Aunknown0001");
  await page.getByLabel("Name").fill("harbor");
  await page.getByRole("checkbox", { name: /Harbor/ }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.goto("/#/title/harbor");
  await expect(page.getByRole("button", { name: "Play on YouTube", exact: true })).toBeVisible();

  await page.goto("/#/purchases");
  await paste(page, pageOf(bought.slice(1)));
  await expect(page.getByText("Remove 1 saved purchase that is not on this page")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(panelOf(page).getByRole("status")).toContainText("Your library has 3 purchases");
  await page.goto("/#/title/harbor");
  await expect(page.getByRole("button", { name: "Play on YouTube", exact: true })).toBeVisible();
});
