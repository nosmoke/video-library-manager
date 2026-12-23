import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

const call = (command: string, args: object = {}) =>
  page.evaluate(
    ([name, values]) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke(command: string, args: object): Promise<unknown> };
        }
      ).__TAURI_INTERNALS__.invoke(name, values),
    [command, args] as const,
  );

test("the app starts and shows its version", async () => {
  await expect(page.getByRole("heading", { name: "Video Library Manager" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(`Windows app ${versions.windows}`);
});

test("the native part answers, and Windows-only pages are there", async () => {
  expect(String(await call("computer_name")).toLowerCase()).toBe(hostname().toLowerCase());
  expect(await call("plugin:app|version")).toBe(versions.windows);

  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByTestId("app-version")).toHaveText(versions.windows);
  await expect(page.getByRole("link", { name: "This PC" })).toBeVisible();
});

test("the title bar follows the theme", async () => {
  const titleBar = () => call("plugin:window|theme", { label: "main" });
  await page.keyboard.press("t");
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await expect.poll(titleBar).toBe(theme);
  await page.keyboard.press("t");
  await expect.poll(titleBar).toBe(theme === "light" ? "dark" : "light");
});

test("the app reads real folders with long and non-English names", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vlm-"));
  try {
    const long = `${"Long name ".repeat(12)}/${"שם ארוך ".repeat(14)}`.replaceAll(" /", "/").trim();
    const path = `${long}/סרט.mp4`;
    // Node, like Windows, needs this prefix for paths over 260 characters.
    const onDisk = `\\\\?\\${join(folder, path)}`;
    mkdirSync(dirname(onDisk), { recursive: true });
    copyFileSync("apps/windows/src-tauri/fixtures/two-seconds.mp4", onDisk);
    copyFileSync("apps/windows/src-tauri/fixtures/two-seconds.mp4", join(folder, "short.mp4"));
    writeFileSync(join(folder, "notes.txt"), "not a video");

    const listing = (await call("list_videos", { folder })) as { files: { path: string }[] };
    expect(listing.files.map((file) => file.path).toSorted()).toEqual(
      [path, "short.mp4"].toSorted(),
    );
    const [far, near] = (await call("inspect_videos", { folder, paths: [path, "short.mp4"] })) as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(far.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(far.fingerprint).toBe(near.fingerprint);
    expect(near).toMatchObject({ width: 320, height: 240 });
    expect(near.durationSeconds).toBeCloseTo(2, 0);

    copyFileSync("apps/windows/src-tauri/fixtures/tracks.mkv", onDisk);
    writeFileSync(join(folder, "short.en.srt"), "");
    const report = await call("read_tracks", { folder, paths: [path, "short.mp4"] });
    expect(report).toMatchObject({
      reached: [true, true],
      tracks: [{ audio: [{ language: "eng", channels: 6 }, {}], subtitles: [{}, {}] }, {}],
      subtitles: ["short.en.srt"],
    });

    expect(await call("read_marker", { folder })).toBeNull();
    await call("write_marker", { folder, contents: "{}" });
    expect(await call("read_marker", { folder })).toBe("{}");
    await expect(call("list_videos", { folder: join(folder, "offline") })).rejects.toThrow();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
