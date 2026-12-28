import { expect, test, type Page } from "@playwright/test";
import { titleSchema, fileSchema } from "@vlm/core";
import { OWNER, clearDatabase, enter, list, ownerId, signInHere } from "./emulator.ts";
import { fill, openPage, write } from "./library.ts";

/** The PIN, and what is hidden without it. The other tests start with editing on. */
const stamps = { createdAt: 1, updatedAt: 1 };
const titles = new Map([
  ["lantern", titleSchema.parse({ kind: "movie", name: "Lantern", source: "claude", ...stamps })],
]);
const files = new Map([
  [
    "movie",
    fileSchema.parse({
      rootId: "root",
      path: "Movies/Lantern.mkv",
      titleId: "lantern",
      type: "movie",
      size: 1,
      modifiedAt: 1,
      fingerprint: "movie",
      addedAt: 1,
      identifiedBy: "claude",
      ...stamps,
    }),
  ],
]);

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  await page.goto("/");
  await signInHere(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  library = `libraries/${await ownerId()}`;
  await write({ [`${library}/files/movie`]: files.get("movie")! });
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pinDialog = (page: Page) => page.getByRole("dialog", { name: "PIN" });

async function choosePin(page: Page, pin: string) {
  await pinDialog(page).getByLabel("New PIN, 4 to 8 digits").fill(pin);
  await pinDialog(page).getByLabel("The same PIN again").fill(pin);
  await pinDialog(page).getByRole("button", { name: "Save" }).click();
  await expect(pinDialog(page)).toBeHidden();
}
async function enterPin(page: Page, pin: string) {
  await pinDialog(page).getByLabel("PIN", { exact: true }).fill(pin);
  await pinDialog(page).getByRole("button", { name: "Turn on" }).click();
}

test("editing a title asks for the PIN, and the small button hides its buttons again", async ({
  page,
}) => {
  await page.goto("/#/title/lantern");
  await expect(page.getByRole("heading", { name: "Lantern", level: 1 })).toBeVisible();
  const change = button(page, "Change what this is…");
  await expect(change).toHaveCount(0);
  await expect(button(page, "Visibility")).toHaveCount(0);

  // The first time, a person chooses it.
  await button(page, "Edit").click();
  await pinDialog(page).getByLabel("New PIN, 4 to 8 digits").fill("123");
  await pinDialog(page).getByLabel("The same PIN again").fill("123");
  await pinDialog(page).getByRole("button", { name: "Save" }).click();
  await expect(pinDialog(page).getByRole("alert")).toHaveText("Use 4 to 8 digits.");
  await choosePin(page, "2468");
  await expect(change).toBeVisible();
  await expect(button(page, "Visibility")).toBeVisible();
  // The website cannot look into the videos.
  await expect(button(page, "Change picture…")).toHaveCount(0);
  // As a value of its own: the digits can also turn up in a time or in the hash by chance.
  expect(JSON.stringify(await list(`${library}/settings`))).not.toContain('"2468"');

  await button(page, "Edit").click();
  await expect(change).toHaveCount(0);
  await button(page, "Edit").click();
  await expect(change).toBeVisible();
  // Loading the page again changes nothing, and turning editing off hides them at once.
  await page.reload();
  await expect(change).toBeVisible();
  await button(page, "Turn off editing").click();
  await expect(change).toHaveCount(0);

  await button(page, "Edit").click();
  await enterPin(page, "1357");
  await expect(pinDialog(page).getByRole("alert")).toContainText("not the PIN");
  await expect(change).toHaveCount(0);
  await enterPin(page, "2468");
  await expect(change).toBeVisible();
});

test("what manages the library is hidden until editing is on", async ({ page }) => {
  const small = page.getByRole("navigation", { name: "Main" }).locator(".small a");
  await button(page, "Menu, now Home").click();
  await expect(small).toHaveText(["Usage", "Settings", "About"]);
  await page.keyboard.press("Escape");
  for (const id of ["files", "ignored", "review"]) {
    await page.goto(`/#/${id}`);
    await expect(page.getByRole("heading", { name: "Editing is off" })).toBeVisible();
  }
  await page.goto("/#/movies?show=wall");
  const rate = button(page, "Set the age rating of these titles");
  await expect(page.locator("main .card")).toHaveCount(1);
  await expect(rate).toHaveCount(0);
  await page.getByRole("button", { name: /^Switch profile/ }).click();
  await expect(button(page, "Close")).toBeVisible();
  await expect(button(page, "Add a profile")).toHaveCount(0);
  await button(page, "Close").click();

  await page.getByRole("button", { name: /^Menu/ }).click();
  await button(page, "Turn on editing…").click();
  await choosePin(page, "13579");
  await expect(rate).toBeVisible();
  await openPage(page, "Settings");
  await expect(button(page, "Sign out")).toBeVisible();

  await button(page, "Change the PIN…").click();
  await choosePin(page, "8642");
  await expect(page.getByText("The PIN was changed")).toBeVisible();
  await page.goto("/#/files");
  await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
  await button(page, "Turn off editing").click();
  await expect(page.getByRole("heading", { name: "Editing is off" })).toBeVisible();
  await button(page, "Turn on editing…").click();
  await enterPin(page, "13579");
  await expect(pinDialog(page).getByRole("alert")).toContainText("not the PIN");
  await enterPin(page, "8642");
  await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
});

test("Settings need no PIN, but the PIN is changed only while editing", async ({ page }) => {
  await openPage(page, "Settings");
  await expect(page.getByLabel(/counts as watched/)).toBeEnabled();
  await expect(button(page, "Change the PIN…")).toHaveCount(0);

  await page.getByRole("button", { name: /^Menu/ }).click();
  await button(page, "Turn on editing…").click();
  await choosePin(page, "2468");
  await openPage(page, "Settings");
  await expect(button(page, "Change the PIN…")).toBeVisible();
  await button(page, "Turn off editing").click();
  await expect(button(page, "Change the PIN…")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});

test("shortcuts that change a title ask for the PIN first", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard");
  await page.goto("/#/title/lantern");
  await expect(page.getByRole("heading", { name: "Lantern", level: 1 })).toBeVisible();
  await page.keyboard.press("x");
  await choosePin(page, "2468");
  await expect(page.getByText("This video is ignored")).toBeVisible();
  await expect(button(page, "Stop ignoring")).toHaveCount(0);
  await page.keyboard.press("e");
  await expect(button(page, "Stop ignoring")).toBeVisible();
});

test("editing goes off by itself when nobody uses the app", async ({ page }) => {
  await page.clock.install();
  await page.goto("/#/title/lantern");
  await page.reload();
  // The clock of the test hides that this is only a reload.
  await enter(page);
  await button(page, "Edit").click();
  await choosePin(page, "2468");
  await expect(button(page, "Turn off editing")).toBeVisible();
  await page.clock.fastForward("20:00");
  await expect(button(page, "Turn off editing")).toBeVisible();
  await page.clock.fastForward("11:00");
  await expect(button(page, "Turn off editing")).toHaveCount(0);
  await expect(button(page, "Change what this is…")).toHaveCount(0);
});
