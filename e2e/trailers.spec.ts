import { expect, test, type Page } from "@playwright/test";
import { fileSchema, titleSchema, unpackTrailers, shardOf, type TrailerFacts } from "@vlm/core";
import { clearDatabase, list } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** Trailers in YouTube, with a stand-in for its player that answers the same messages. */
const [GOOD, NEXT, GONE] = ["good", "next", "gone"].map((name) => name.padEnd(11, "_")) as [string, string, string]; // prettier-ignore
const title = (kind: string, name: string, id: number) =>
  titleSchema.parse({
    kind, name, source: "tmdb", createdAt: 1, updatedAt: 1, year: 1999, people: {},
    tmdb: { type: kind === "series" ? "tv" : "movie", id, fetchedAt: 1 },
  }); // prettier-ignore
const titles = new Map([
  ["harbor", title("movie", "Harbor", 1)],
  ["lantern", title("movie", "Lantern", 2)],
  ["meadow", title("series", "Meadow", 3)],
  ["quiet", title("movie", "Quiet", 4)],
]);
const file = (id: string, titleId: string, fields: object = {}) =>
  [
    id,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId, type: "movie", size: 1, modifiedAt: 1, fingerprint: id,
      addedAt: 1, updatedAt: 1, identifiedBy: "claude", confidence: 1, durationSeconds: 5400, ...fields,
    }),
  ] as const; // prettier-ignore
const files = new Map([
  file("harbor", "harbor"),
  file("lantern", "lantern"),
  file("lantern-trailer", "lantern", { type: "trailer", role: "trailer" }),
  file("meadow", "meadow", { type: "episode", season: 1, episode: 1 }),
  file("quiet", "quiet"),
]);
const facts = (of: string, ids: string[]): TrailerFacts => ({
  of, ids, checkedAt: Date.now(), isFromSearch: false, searchedAt: 0, broken: [],
}); // prettier-ignore

const PLAYER = `<!doctype html><title>Player</title><body style="margin:0;background:#234;color:#fff">
<button id="video" style="width:100%;height:100%">Video</button><script>
const id = location.pathname.split("/").at(-1);
window.heard = [];
const tell = (event, info) => parent.postMessage(JSON.stringify({ event, info }), "*");
let isAsked = false;
addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  heard.push(message.func ? [message.func, ...message.args].join(" ") : message.event);
  if (message.event !== "listening" || isAsked) return;
  isAsked = true;
  tell("onReady", null);
  if (id.startsWith("gone")) tell("onError", 150);
  else tell("infoDelivery", { playerState: 1, currentTime: 30 });
});
video.onclick = () => tell("onStateChange", 1);
window.end = () => tell("onStateChange", 0);
</script>`;

let library: string;
let referers: (string | undefined)[];
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  referers = [];
  await page.route("https://www.youtube-nocookie.com/**", (route) => {
    referers.push(route.request().headers()["referer"]);
    return route.fulfill({ contentType: "text/html", body: PLAYER });
  });
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys(), new Map(), new Map(), new Map([
    ["harbor", facts("m1", [GONE, GOOD])],
    ["lantern", facts("m2", [GOOD])],
    ["meadow", facts("t3", [GOOD, NEXT])],
    ["quiet", facts("m4", [GONE])],
  ])); // prettier-ignore
});

const player = (page: Page) => page.getByRole("dialog", { name: /^Trailer of/ });
const inside = (page: Page) => page.frames().find((frame) => frame.url().includes("youtube"))!;
/** Nothing while the frame of the player has not loaded, which can be after its dialog is shown. */
const heard = async (page: Page) =>
  (await inside(page)?.evaluate(() => (window as unknown as { heard?: string[] }).heard)) ?? [];
const play = async (page: Page) => {
  await page.getByRole("button", { name: "Play Trailer", exact: true }).click();
  await expect(player(page)).toBeVisible();
};

test("a trailer plays over the whole window, and closes back to the page of the title", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/movies?show=wall");
  await page.goto("/#/title/meadow");
  await expect(page.getByRole("heading", { name: "Whole series: trailers" })).toBeVisible();
  const shot = async (name: string) => {
    if (process.env.VLM_SCREENSHOTS)
      await page.screenshot({
        path: `${process.env.VLM_SCREENSHOTS}/trailer-${name}-${isMobile ? "phone" : "desktop"}.png`,
      });
  };
  await shot("page");
  await play(page);
  expect(await player(page).boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
  const { width, height } = page.viewportSize()!;
  const frame = (await player(page).locator("iframe").boundingBox())!;
  expect(frame).toMatchObject({ x: 0, width });
  expect(frame.y + frame.height).toBe(height);
  await expect.poll(() => heard(page)).toContain("addEventListener onStateChange");
  // Without this, YouTube refuses to play.
  expect(referers).toEqual(["http://127.0.0.1:5173/"]);
  await shot("player");

  // At the end.
  await inside(page).evaluate(() => (window as unknown as { end: () => void }).end());
  await expect(player(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/title\/meadow$/);
  await expect(page.getByRole("button", { name: "Play Trailer" })).toBeFocused();

  // With the button, and with Back.
  await play(page);
  await player(page).getByRole("button", { name: "Close" }).click();
  await expect(player(page)).toBeHidden();
  await play(page);
  await page.goBack();
  await expect(player(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/title\/meadow$/);
  await expect(page.getByRole("heading", { name: "Meadow" })).toBeVisible();
  // None of this added steps to go back through.
  await page.goBack();
  await expect(page).toHaveURL(/#\/movies\?show=wall$/);
});

test("the keys pause, skip and close, also after a click on the video", async ({ page }) => {
  await page.goto("/#/title/meadow");
  await play(page);
  await expect.poll(() => heard(page)).toContain("addEventListener onError");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(async () => (await heard(page)).slice(-3))
    .toEqual(["pauseVideo", "seekTo 40 true", "seekTo 20 true"]);
  await player(page)
    .locator("iframe")
    .contentFrame()
    .getByRole("button", { name: "Video" })
    .click();
  await expect(player(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(player(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/title\/meadow$/);
});

test("a video that is gone makes room for the next one, and is not offered again", async ({
  page,
}) => {
  await page.goto("/#/title/harbor");
  await play(page);
  await expect(player(page).locator("iframe")).toHaveAttribute("src", new RegExp(`/${GOOD}\\?`));
  await page.keyboard.press("Escape");
  const saved = async (id: string) => {
    const index = await list(`${library}/index`);
    const shard = index.find(({ name }) => name.endsWith(`/${shardOf(id)}`));
    const fields = shard?.fields as unknown as {
      trailers: { mapValue: { fields: Record<string, { stringValue: string }> } };
    };
    return unpackTrailers(fields.trailers.mapValue.fields[id]!.stringValue);
  };
  await expect.poll(() => saved("harbor")).toMatchObject({ ids: [GOOD], broken: [GONE] });

  await page.goto("/#/title/quiet");
  await play(page);
  await expect(player(page).getByRole("alert")).toContainText("look for another one");
  await expect(player(page).getByRole("link", { name: "Try it on YouTube" })).toBeVisible();
  await expect.poll(() => saved("quiet")).toMatchObject({ ids: [], checkedAt: 0, broken: [GONE] });
  await page.keyboard.press("Escape");
  await expect(player(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Play Trailer" })).toHaveCount(0);
});

test("a trailer file comes first, and the Trailers page has both", async ({ page }) => {
  await page.goto("/#/title/lantern");
  await expect(page.getByRole("heading", { name: "Trailers" })).toHaveCount(1);
  await expect(page.getByText("lantern-trailer.mkv")).toBeVisible();
  await expect(page.getByText("From YouTube")).toHaveCount(0);
  await page.goto("/#/trailers?show=wall");
  await expect(page.locator("main .card-name")).toHaveText([
    "Harbor",
    "Lantern",
    "Meadow",
    "Quiet",
  ]);
});
