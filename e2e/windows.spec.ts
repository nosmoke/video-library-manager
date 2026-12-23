import { expect, test } from "@playwright/test";
import { hostname } from "node:os";
import versions from "../versions.json" with { type: "json" };
import { appPage, call, startApp } from "./windows-app.ts";

startApp();

test("the app starts and shows its version", async () => {
  const page = appPage();
  await expect(page.getByRole("heading", { name: "Video Library Manager" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(`Windows app ${versions.windows}`);
});

test("the native part answers, and Windows-only pages are there", async () => {
  const page = appPage();
  expect(String(await call("computer_name")).toLowerCase()).toBe(hostname().toLowerCase());
  expect(await call("plugin:app|version")).toBe(versions.windows);

  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByTestId("app-version")).toHaveText(versions.windows);
  await expect(page.getByRole("link", { name: "This PC" })).toBeVisible();
});
