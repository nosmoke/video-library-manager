import { expect, test, type Page } from "@playwright/test";
import { OWNER, clearDatabase, signInHere } from "./emulator.ts";
import { standInForNative } from "./native-stand-in.ts";

/** Editing in the Windows app's interface, where signing in again can be simulated. */
test("a forgotten PIN is replaced only by the owner's Google account", async ({ page }) => {
  await clearDatabase();
  let account = "other@example.com";
  await standInForNative(page, () => null, {
    google_sign_in: () => JSON.stringify({ sub: account, email: account, email_verified: true }),
  });
  await page.goto("/#/this-pc");
  await signInHere(page, OWNER);
  await expect(page.getByRole("heading", { name: "Editing is off" })).toBeVisible();
  await page.getByRole("button", { name: /^Menu/ }).click();
  await expect(page.getByRole("link", { name: "This PC" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Identification" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const dialog = page.getByRole("dialog", { name: "PIN" });
  const turnOn = page.getByRole("button", { name: "Turn on editing…" });
  await turnOn.click();
  await choose(page, "2468");
  await expect(page.getByTestId("computer-name")).toBeVisible();
  await page.getByRole("button", { name: "Turn off editing" }).click();
  await expect(page.getByTestId("computer-name")).toHaveCount(0);

  await turnOn.click();
  const forgotten = dialog.getByRole("button", { name: "Forgot the PIN?" });
  await forgotten.click();
  await expect(dialog.getByRole("alert")).toHaveText("Use the account that owns this library.");
  account = OWNER;
  await forgotten.click();
  await choose(page, "9753");
  await expect(page.getByTestId("computer-name")).toBeVisible();

  await page.getByRole("button", { name: "Turn off editing" }).click();
  await turnOn.click();
  await dialog.getByLabel("PIN", { exact: true }).fill("9753");
  await dialog.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByTestId("computer-name")).toBeVisible();
});

async function choose(page: Page, pin: string) {
  await page.getByLabel("New PIN, 4 to 8 digits").fill(pin);
  await page.getByLabel("The same PIN again").fill(pin);
  await page.getByRole("button", { name: "Save" }).click();
}
