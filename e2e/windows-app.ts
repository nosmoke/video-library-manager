import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";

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
    // The first web view on a new machine often takes 15 seconds, and on a slow one more than 25.
    test.setTimeout(90_000);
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
    }).toPass({ timeout: 60_000 });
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

const WINDOWS_API =
  "Add-Type -Namespace W -Name U -MemberDefinition '" +
  '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();' +
  '[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr w, out int p);' +
  '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int how);' +
  "'; ";
const powershell = (script: string) =>
  // As a file name, the quotes inside would be lost.
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-EncodedCommand",
      Buffer.from(WINDOWS_API + script, "utf16le").toString("base64"),
    ],
    { encoding: "utf8" },
  ).trim();

/** The program whose window is in front, such as "video-library-manager". */
export const programInFront = (): string =>
  powershell(
    "$id = 0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(), [ref]$id); " +
      "(Get-Process -Id $id).ProcessName",
  );

/** The folders that are open in Windows Explorer, and what is selected in them. */
export function inExplorer(): { folders: string[]; selected: string[] } {
  const paths = (what: string) =>
    powershell(
      // Otherwise the names would only have the letters of the console's code page.
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
        "(New-Object -ComObject Shell.Application).Windows() | " +
        `ForEach-Object { ${what} } | ForEach-Object { $_.Path }`,
    )
      .split(/\r?\n/)
      .filter(Boolean);
  return {
    folders: paths("$_.Document.Folder.Self"),
    selected: paths("$_.Document.SelectedItems()"),
  };
}

export const closeExplorer = (): string =>
  powershell(
    "@((New-Object -ComObject Shell.Application).Windows()) | ForEach-Object { $_.Quit() }",
  );

/** As the button in the title bar does. */
export const maximize = (): string =>
  powershell(
    "Get-Process video-library-manager | Where-Object MainWindowHandle -ne 0 | " +
      "ForEach-Object { [void][W.U]::ShowWindow($_.MainWindowHandle, 3) }",
  );

/** Whether the page has all of the screen, so that nothing is left for a title bar or the taskbar. */
export const coversScreen = (): Promise<boolean> =>
  page.evaluate(
    () =>
      window.innerWidth === screen.width &&
      window.innerHeight === screen.height &&
      window.screenX === 0 &&
      window.screenY === 0,
  );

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
