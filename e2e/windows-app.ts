import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";

const PORT = 9222;
let page: Page;

/** The web view inside the window of the running app. */
export const appPage = (): Page => page;

/** Starts the real app for the tests of one file, and connects to its web view. */
export function startApp(): void {
  let running: ChildProcess;
  let browser: Browser;

  test.beforeAll(async () => {
    const app = process.env.VLM_WINDOWS_APP;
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
    // The page exists before its content does.
    await expect(page.getByRole("contentinfo")).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    await browser?.close();
    if (!running || running.exitCode !== null) return;
    // The next file starts the app again, which would only find this one still open.
    const closed = new Promise((resolve) => running.once("exit", resolve));
    running.kill();
    await closed;
  });
}

/** Calls the native part. A refusal becomes an error with its details as JSON. */
export function call<T = unknown>(command: string, args: object = {}): Promise<T> {
  return page.evaluate(
    ([name, input]) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke(command: string, args: object): Promise<unknown> };
        }
      ).__TAURI_INTERNALS__
        .invoke(name, input)
        .catch((error: unknown) => {
          throw new Error(JSON.stringify(error));
        }),
    [command, args] as const,
  ) as Promise<T>;
}
