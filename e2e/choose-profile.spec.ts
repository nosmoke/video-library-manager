import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, enter, list, ownerId, signInOnly } from "./emulator.ts";
import { fill, write } from "./library.ts";
import { sampleLibrary } from "../packages/core/src/sample.ts";

/** The page that every start begins with. */
const question = (page: Page) => page.getByRole("heading", { name: "Who is watching?" });
const choice = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const now = (page: Page, name: string) =>
  page.getByRole("button", { name: `Switch profile, now ${name}`, exact: true });

/** Signs in to a library with Ann and Ben, without choosing one of them. */
async function start(page: Page): Promise<string> {
  await page.goto("/");
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".who li")).toHaveCount(1);
  const library = `libraries/${await ownerId()}`;
  await fill(library, sampleLibrary(60));
  const person = (name: string, at: number) => ({
    name, color: "#e0678f", createdAt: at, updatedAt: at,
  }); // prettier-ignore
  await write({
    [`${library}/profiles/first`]: person("Ann", 1),
    [`${library}/profiles/ben`]: person("Ben", 2),
  });
  await expect(page.locator(".who li")).toHaveCount(2);
  return library;
}

/** Opens the address again, as a new visit does. */
async function visit(page: Page, address = "/") {
  await page.goto("about:blank");
  await page.goto(address);
}

test.beforeEach(clearDatabase);

test("nothing opens before a profile is chosen, also with only one", async ({ page }) => {
  await page.goto("/");
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".who li")).toHaveCount(1);

  // It is the whole page, and no way leads around it.
  const viewport = page.viewportSize()!;
  expect(await page.locator(".who").boundingBox()).toMatchObject({ x: 0, y: 0, ...viewport });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Menu/ })).toHaveCount(0);
  for (const key of ["Escape", "m", "u", "Control+k", "?"]) await page.keyboard.press(key);
  await page.evaluate(() => (window.location.hash = "#/movies"));
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await enter(page);
  // Nor does any of those keys open something late.
  await expect(page.getByRole("button", { name: "Menu, now Movies" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("each visit asks again and goes on to its address, but a refresh does not", async ({
  page,
}) => {
  await start(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
  await page.reload();
  await expect(now(page, "Ben")).toBeVisible();
  await expect(question(page)).toHaveCount(0);

  await visit(page, "/#/movies?show=wall");
  await expect(question(page)).toBeVisible();
  await expect(page.locator("[data-target]")).toHaveCount(0);
  // The keys start at the last one.
  await expect(choice(page, "Ben")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(choice(page, "Ann")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(now(page, "Ann")).toBeVisible();
  await expect(page.locator(".grid [data-target]").first()).toBeVisible();

  // In a second tab too, while the first one stays as it is.
  const other = await page.context().newPage();
  await other.goto("/");
  await expect(question(other)).toBeVisible();
  await expect(now(page, "Ann")).toBeVisible();
});

test("signing out, or deleting the profile in use, asks again", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  const library = await start(page);
  await choice(page, "Ben").click();
  await page.keyboard.press("u");
  await page.getByRole("button", { name: "Edit Ben" }).click();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("button", { name: "Delete profile" }).click();
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".who li")).toHaveCount(1);
  // The page shows it before the server has it.
  await expect.poll(async () => (await list(`${library}/profiles`)).length).toBe(1);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.evaluate(() => (window.location.hash = "#/settings"));
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInOnly(page, OWNER);
  await expect(question(page)).toBeVisible();
});

test("watching together goes on after a restart, but not for someone else", async ({ page }) => {
  await start(page);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
  await page.keyboard.press("Shift+U");
  const together = page.getByRole("button", { name: "Switch profile, now Ann, together with Ben" });
  await expect(together).toBeVisible();
  await visit(page);
  await choice(page, "Ann").click();
  await expect(together).toBeVisible();
  await visit(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
  await visit(page);
  await choice(page, "Ann").click();
  await expect(now(page, "Ann")).toBeVisible();
});

test("several profiles can enter together", async ({ page }) => {
  const library = await start(page);
  await write({
    [`${library}/profiles/cleo`]: { name: "Cleo", color: "#4fb286", createdAt: 3, updatedAt: 3 },
  });
  await expect(page.locator(".who li")).toHaveCount(3);
  const together = page.getByRole("button", { name: "Watching together" });
  const begin = page.getByRole("button", { name: "Start", exact: true });
  const hint = page.locator(".together-hint");
  const top = async () => (await page.locator(".who h1").boundingBox())!.y;
  const before = await top();

  // Back to one click, by button and by key.
  await together.click();
  await expect(choice(page, "Ann")).toBeFocused();
  await expect(choice(page, "Ann")).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(together).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(begin).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(together).toBeFocused();
  await expect(choice(page, "Ann")).not.toHaveAttribute("aria-pressed");

  // The first one picked is the main one, and the next one takes over when that is undone.
  await together.click();
  await choice(page, "Ann").click();
  await expect(begin).toBeDisabled();
  await choice(page, "Cleo").click();
  await expect(hint).toContainText("home page and favorites of Ann");
  await choice(page, "Ann").click();
  await expect(choice(page, "Ann")).toHaveAttribute("aria-pressed", "false");
  await expect(hint).toContainText("home page and favorites of Cleo");
  await expect(begin).toBeDisabled();
  await choice(page, "Ben").click();
  await expect(hint).toContainText("is saved to Cleo and Ben");
  expect(await top()).toBe(before);
  await begin.click();
  await expect(
    page.getByRole("button", { name: "Switch profile, now Cleo, together with Ben" }),
  ).toBeVisible();

  // It replaces who was there before, also for the same profile, and works with the keys alone.
  await visit(page);
  await expect(choice(page, "Cleo")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(together).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(choice(page, "Cleo")).toBeFocused();
  await page.keyboard.press("Enter");
  await choice(page, "Ann").focus();
  await page.keyboard.press("Space");
  await begin.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Switch profile, now Cleo, together with Ann" }),
  ).toBeVisible();

  // One click still enters at once.
  await visit(page);
  await choice(page, "Ben").click();
  await expect(now(page, "Ben")).toBeVisible();
});

test("many profiles with long names fit the screen", async ({ page }) => {
  const library = await start(page);
  await write(
    Object.fromEntries(
      ["Cleo", "דנה", "Maximiliana-Alexandrina von Example", "Eve", "Finn", "Gil"].map(
        (name, index) => [
          `${library}/profiles/p${index}`,
          { name, color: "#4fb286", createdAt: 3 + index, updatedAt: 1 },
        ],
      ),
    ),
  );
  await expect(page.locator(".who li")).toHaveCount(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
  await page.getByRole("button", { name: "Gil", exact: true }).click();
  await expect(now(page, "Gil")).toBeVisible();
});
