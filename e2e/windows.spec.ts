import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { hostname } from "node:os";
import versions from "../versions.json" with { type: "json" };

/** Starts the real app and connects to the web view inside its window. */
const app = process.env.VLM_WINDOWS_APP;
const PORT = 9222;

let running: ChildProcess;
let browser: Browser;
let page: Page;

test.beforeAll(async () => {
  if (!app) throw new Error("Set VLM_WINDOWS_APP to the path of the built app");
  running = spawn(app, {
    env: {
      ...process.env,
      // Ignored when running as an administrator; ci.yml sets a policy instead.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    },
    stdio: "inherit",
  });
  await expect(async () => {
    expect(running.exitCode, "the app must keep running").toBeNull();
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    page = browser.contexts()[0]!.pages()[0]!;
    expect(page).toBeTruthy();
  }).toPass({ timeout: 25_000 });
});

test.afterAll(async () => {
  await browser?.close();
  running?.kill();
});

test("the app starts and shows its version", async () => {
  await expect(page.getByRole("heading", { name: "Video Library Manager" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(`Windows app ${versions.windows}`);
});

test("the native part answers, and Windows-only pages are there", async () => {
  const call = (command: string) =>
    page.evaluate(
      (name) =>
        (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> };
          }
        ).__TAURI_INTERNALS__.invoke(name),
      command,
    );
  expect(String(await call("computer_name")).toLowerCase()).toBe(hostname().toLowerCase());
  expect(await call("plugin:app|version")).toBe(versions.windows);

  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByTestId("app-version")).toHaveText(versions.windows);
  await expect(page.getByRole("link", { name: "This PC" })).toBeVisible();
});
