import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const PORT = 9222;
let page: Page;

/** The web view inside the window of the running app. */
export const appPage = (): Page => page;

/**
 * Starts the real app for the tests of one file, and connects to its web view.
 * VLM_WINDOWS_APP is the installed app, and VLM_WINDOWS_TEST_APP the same app
 * built for the test database, which a test can sign in to.
 */
export function startApp(from: "VLM_WINDOWS_APP" | "VLM_WINDOWS_TEST_APP" = "VLM_WINDOWS_APP") {
  let running: ChildProcess;
  let browser: Browser;
  let isClosing = false;

  test.beforeAll(async () => {
    const app = process.env[from];
    if (!app) throw new Error(`Set ${from} to the path of the built app`);
    isClosing = false;
    running = spawn(app, {
      env: {
        ...process.env,
        // Ignored when running as an administrator; ci.yml sets a policy instead.
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      },
      stdio: "inherit",
    });
    // A test only sees that the page is gone. These lines tell a crash of the app from an app that
    // closed itself (code 0), and from a web view that ended alone.
    const tell = (what: string) =>
      !isClosing && console.error(`${new Date().toISOString()} ${what} during the tests`);
    running.once("exit", (code, signal) => {
      tell(`The app ended with code ${code === null ? signal : `0x${code.toString(16)}`}`);
      if (!isClosing) tellCrashes();
    });
    await expect(async () => {
      expect(running.exitCode, "the app must keep running").toBeNull();
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      const [first] = browser.contexts()[0]?.pages() ?? [];
      if (!first) {
        // Playwright would record a connection that is left open, and fail the last test when the
        // app closes under it.
        await browser.close();
        throw new Error("The app has no page yet");
      }
      page = first;
    }).toPass({ timeout: 25_000 });
    browser.once("disconnected", () => tell("The web view was disconnected"));
    page.once("crash", () => tell("The page crashed"));
    // The page exists before its content does.
    await expect(page.getByRole("contentinfo")).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    isClosing = true;
    await browser?.close();
    if (!running || running.exitCode !== null) return;
    // The next file starts the app again, which would only find this one still open.
    const closed = new Promise((resolve) => running.once("exit", resolve));
    running.kill();
    await closed;
  });
}

/** Prints what Windows noted about crashes in the last minutes. */
function tellCrashes(): void {
  const script =
    "Get-WinEvent -FilterHashtable @{LogName='Application'; Level=2; StartTime=(Get-Date).AddMinutes(-3)}" +
    " -ErrorAction SilentlyContinue | Format-List TimeCreated, ProviderName, Message";
  spawnSync("powershell", ["-NoProfile", "-Command", script], { stdio: "inherit" });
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
