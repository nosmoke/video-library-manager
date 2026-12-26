import { expect, test } from "@playwright/test";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import versions from "../versions.json" with { type: "json" };
import {
  appPage,
  call,
  closeExplorer,
  coversScreen,
  inExplorer,
  maximize,
  programInFront,
  startApp,
} from "./windows-app.ts";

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
  expect(typeof (await call("has_24_hour_clock"))).toBe("boolean");

  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByTestId("app-version")).toHaveText(versions.windows);
  await page.getByRole("button", { name: /^Menu/ }).click();
  // Hidden until editing is on, which needs a library.
  await expect(page.getByRole("link", { name: "About" })).toBeVisible();
  await expect(page.getByRole("link", { name: "This PC" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Turn on editing…" })).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("vlm.editing", "on"));
  await page.reload();
  await page.getByRole("button", { name: /^Menu/ }).click();
  await expect(page.getByRole("link", { name: "This PC" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
});

test("the contents of a backup reach the native part as they are", async () => {
  // Without a name no window opens, which a test could not close.
  const answer = await appPage().evaluate(() => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, contents: Uint8Array) => Promise<unknown> };
    };
    return tauri.invoke("save_file", new Uint8Array([31, 139, 0])).catch(String);
  });
  expect(answer).toBe("the file has no name");
});

test("YouTube's player may open in the window, and hears where it is", async () => {
  const page = appPage();
  let referer: string | undefined;
  await page.route("https://www.youtube-nocookie.com/**", (route) => {
    referer = route.request().headers()["referer"];
    return route.fulfill({
      contentType: "text/html",
      body: "<script>parent.postMessage('here','*')</script>",
    });
  });
  const answer = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.addEventListener("message", ({ data }) => resolve(data), { once: true });
        setTimeout(() => resolve("nothing"), 10_000);
        const frame = document.createElement("iframe");
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.src = "https://www.youtube-nocookie.com/embed/aaaaaaaaaaa";
        document.body.append(frame);
      }),
  );
  await page.evaluate(() => document.querySelector("iframe")?.remove());
  await page.unroute("https://www.youtube-nocookie.com/**");
  expect(answer).toBe("here");
  // Without it, YouTube answers with error 153.
  expect(referer).toBe("http://tauri.localhost/");
});

test("an album cover that is kept on this PC is shown from there", async () => {
  const id = "0a1b2c3d-0000-4000-8000-000000000001"; // not an album
  const folder = join(process.env.LOCALAPPDATA!, "io.github.nosmoke.videolibrarymanager", "covers");
  const file = join(folder, `${id}.jpg`);
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, Buffer.from(png, "base64"));
  /** With `crossOrigin`, it loads only if the page may read its colors. */
  const loads = (name: string) =>
    appPage().evaluate(async (address) => {
      const image = Object.assign(new Image(), { crossOrigin: "anonymous", src: address });
      return image.decode().then(
        () => true,
        () => false,
      );
    }, `http://cover.localhost/${name}`);
  try {
    expect(await loads(id)).toBe(true);
    expect(await loads("no-album")).toBe(false);
  } finally {
    rmSync(file, { force: true });
    rmSync(join(folder, `${id}.txt`), { force: true });
  }
});

test("the title bar follows the theme", async () => {
  const page = appPage();
  const titleBar = () => call("plugin:window|theme", { label: "main" });
  await page.keyboard.press("t");
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await expect.poll(titleBar).toBe(theme);
  await page.keyboard.press("t");
  await expect.poll(titleBar).toBe(theme === "light" ? "dark" : "light");
});

test("full screen covers the title bar and the taskbar, and gives them back", async () => {
  const page = appPage();
  const height = () => page.evaluate(() => window.innerHeight);
  /** Windows gives the title bar back first, and the size after it. */
  const settled = async () => {
    let last = 0;
    await expect
      .poll(async () => last === (last = await height()), { intervals: [300] })
      .toBe(true);
    return last;
  };
  // It starts this way.
  await expect.poll(coversScreen).toBe(true);
  await page.getByRole("button", { name: "Leave full screen" }).first().click();
  await expect.poll(coversScreen).toBe(false);
  const before = await settled();
  await page.keyboard.press("F11");
  await expect.poll(coversScreen).toBe(true);
  await page.keyboard.press("F11");
  await expect.poll(height).toBe(before);

  maximize();
  await expect.poll(height).not.toBe(before);
  const maximized = await settled();
  expect(await coversScreen()).toBe(false);
  await page.keyboard.press("F11");
  await expect.poll(coversScreen).toBe(true);
  await page.keyboard.press("F11");
  await expect.poll(height).toBe(maximized);
});

test("Windows starts the app only when asked to", async () => {
  expect(await call("starts_with_windows")).toBe(false);
  await call("set_starts_with_windows", { on: true });
  expect(await call("starts_with_windows")).toBe(true);
  await call("set_starts_with_windows", { on: false });
  expect(await call("starts_with_windows")).toBe(false);
});

test("a video is shown in its folder, in front of the app", async () => {
  // The long form, because the temporary folder of GitHub's machines has a short name such as RUNNER~1.
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "vlm-")));
  const file = join(folder, "סרט, one & two.mp4");
  try {
    writeFileSync(file, "");
    writeFileSync(join(folder, "another.mp4"), "");
    await call("show_in_folder", { folder, file });
    await expect.poll(() => inExplorer().folders, { timeout: 20_000 }).toEqual([folder]);
    expect(programInFront()).toBe("explorer");
    // The first window of Explorer on a new machine opens the folder, but often forgets to select
    // the file, whichever program asks for it. The window is used again.
    await call("show_in_folder", { folder, file });
    await expect
      .poll(inExplorer, { timeout: 20_000 })
      .toEqual({ folders: [folder], selected: [file] });

    const problem = (args: object) =>
      call("show_in_folder", { folder, ...args }).then(
        () => "shown",
        (error: unknown) => /"code":"([\w-]+)"/.exec(String(error))?.[1],
      );
    expect(await problem({ file: join(folder, "gone.mp4") })).toBe("file-missing");
    const gone = "Z:\\gone";
    expect(await problem({ folder: gone, file: `${gone}\\a.mp4` })).toBe("folder-unreachable");
  } finally {
    closeExplorer();
    rmSync(folder, { recursive: true, force: true });
  }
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
