import { expect, test } from "@playwright/test";
import { fileSchema, titleSchema } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";
import { standInForNative } from "./native-stand-in.ts";

/** The button beside each copy, in the Windows app's interface. windows.spec.ts has the real thing. */
const file = (rootId: string, path: string) =>
  fileSchema.parse({
    rootId, path, titleId: "harbor", type: "movie", size: 1, modifiedAt: 1, fingerprint: path, addedAt: 1,
    updatedAt: 1,
  }); // prettier-ignore

test("each copy can be shown in its folder", async ({ page }) => {
  await clearDatabase();
  const shown: object[] = [];
  let problem: string | null = null;
  await standInForNative(page, () => null, {
    show_in_folder: (args: object) => {
      if (problem) throw { code: problem, detail: "" };
      shown.push(args);
    },
  });
  await page.addInitScript(() =>
    localStorage.setItem("vlm.localSettings", JSON.stringify({ rootLocations: { r: "D:\\V" } })),
  );
  const library = await openLibrary(page);
  const harbor = titleSchema.parse({
    kind: "movie", name: "Silent Harbor", source: "claude", createdAt: 1, updatedAt: 1,
  }); // prettier-ignore
  await fill(library, {
    titles: new Map([["harbor", harbor]]),
    files: new Map([
      ["a", file("r", "Movies/Harbor.mkv")],
      ["b", file("r", "Discs/Harbor/VIDEO_TS")],
      ["c", file("elsewhere", "Old/Harbor.avi")],
    ]),
    episodes: new Map(),
  });
  await page.goto("/#/review/duplicates");
  const button = (name: string) => page.getByRole("button", { name: `Show ${name} in its folder` });
  await button("Harbor.mkv").click();
  // The folder with all of the disc.
  await button("VIDEO_TS").click();
  await expect
    .poll(() => shown)
    .toEqual([
      { folder: "D:\\V", file: "D:\\V\\Movies\\Harbor.mkv" },
      { folder: "D:\\V", file: "D:\\V\\Discs\\Harbor" },
    ]);
  await button("Harbor.avi").click();
  await expect(page.getByText("This PC does not know where this library folder is.")).toBeVisible();
  problem = "file-missing";
  await button("Harbor.mkv").click();
  await expect(page.getByText("The file is not there any more.")).toBeVisible();
  problem = "start-failed";
  await button("Harbor.mkv").click();
  await expect(page.getByText("The folder could not be opened.")).toBeVisible();
  if (process.env.VLM_SCREENSHOTS)
    await page.screenshot({ path: `${process.env.VLM_SCREENSHOTS}/show-in-folder.png` });
});
