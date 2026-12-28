import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWNER, clearDatabase, signInHere } from "./emulator.ts";
import { putVideos, standInForNative } from "./native-stand-in.ts";

/** The guide on Home, from an empty library to the first title. */
let folder: string;
let hasClaude: boolean;

test.beforeEach(async ({ page }) => {
  await clearDatabase();
  folder = await mkdtemp(join(tmpdir(), "vlm-"));
  hasClaude = false;
  await standInForNative(page, () => folder, {
    has_claude_api_key: () => false,
    still_image: () => null,
    ask_claude: ({ question, schema }: { question: string; schema: string }) => {
      // The native part fails with a plain text.
      if (!hasClaude) return Promise.reject("claude-not-installed");
      const entries = JSON.parse(question) as { n: number }[];
      const items = schema.includes('"items"')
        ? entries.map(({ n }) => ({
            n, kind: "home-video", role: "main", title: "Lake", label: "A day at the lake", confidence: 0.9,
          })) // prettier-ignore
        : [];
      return JSON.stringify({ is_error: false, structured_output: { items } });
    },
  });
  await page.route("https://api.themoviedb.org/3/**", (route) =>
    route.fulfill({ json: { results: [] }, headers: { "Access-Control-Allow-Origin": "*" } }),
  );
});
test.afterEach(() => rm(folder, { recursive: true, force: true }));

async function choosePin(page: Page) {
  await page.getByRole("button", { name: "Choose a PIN…" }).click();
  const dialog = page.getByRole("dialog", { name: "PIN" });
  await dialog.getByLabel("New PIN, 4 to 8 digits").fill("2468");
  await dialog.getByLabel("The same PIN again").fill("2468");
  await dialog.getByRole("button", { name: "Save" }).click();
}

test("a new library is set up on Home, one step at a time", async ({ page }) => {
  await page.goto("/");
  await signInHere(page, OWNER);
  const main = page.getByRole("main");
  const step = main.locator("[aria-current=step]");
  const button = (name: string) => step.getByRole("button", { name });
  await expect(main.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await expect(main.getByRole("listitem")).toHaveCount(5);

  await expect(step).toContainText("Turn on editing");
  await choosePin(page);
  await expect(step).toContainText("Choose your folders");
  await button("Add a folder…").click();

  // A folder without videos keeps the step open, with the way to add another one.
  await expect(step).toContainText("Scan them");
  await button("Scan now").click();
  await expect(step).toContainText("Scan finished: no changes.");
  await expect(button("Add a folder…")).toBeVisible();
  await putVideos(folder, ["Home/lake.mkv"]);
  await button("Scan now").click();

  await expect(step).toContainText("Add a TMDB key", { timeout: 20_000 });
  await expect(main.getByRole("heading", { name: "Your library is almost ready" })).toBeVisible();
  await step.getByLabel("TMDB key").fill("0".repeat(32));
  await button("Save").click();

  // Without Claude Code it says what is missing, and can be tried again.
  await expect(step).toContainText("Let Claude identify your videos");
  await button("Start").click();
  await expect(step.getByRole("alert")).toContainText("Install Claude Code");
  hasClaude = true;
  await button("Try again").click();
  await expect(page.getByText("A day at the lake").first()).toBeVisible({ timeout: 30_000 });
  await expect(step).toHaveCount(0);
});

test("the guide can be left once there are videos", async ({ page }) => {
  await putVideos(folder, ["Home/lake.mkv"]);
  await page.goto("/");
  await signInHere(page, OWNER);
  const skip = page.getByRole("button", { name: "Skip the rest" });
  await choosePin(page);
  await page.getByRole("button", { name: "Add a folder…" }).click();
  await expect(skip).toHaveCount(0);
  await page.getByRole("button", { name: "Scan now" }).click();
  await skip.click({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "lake" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "lake" })).toBeVisible();
  await expect(skip).toHaveCount(0);
});
