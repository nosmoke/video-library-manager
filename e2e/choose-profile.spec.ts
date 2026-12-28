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
  expect(await list(`${library}/profiles`)).toHaveLength(1);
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
