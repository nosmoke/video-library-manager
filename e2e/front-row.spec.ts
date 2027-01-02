import { expect, test, type Page } from "@playwright/test";
import { episodeOutline, fileSchema, titleSchema, type VideoFile, type Title } from "@vlm/core";
import { clearDatabase } from "./emulator.ts";
import { fill, openLibrary } from "./library.ts";

/** The artwork of one title in the whole window, its rows, and the way to all posters and back. */
const NAMES = ["Alder", "Birch", "Cedar", "Dogwood"];
const titles = new Map(
  NAMES.map((name, i) => [
    name.toLowerCase(),
    titleSchema.parse({
      kind: "movie", name, year: 2000 + i, source: "tmdb", createdAt: 1, updatedAt: 1,
      genres: i < 3 ? ["Comedy"] : [],
      tmdb: { type: "movie", id: i + 1, fetchedAt: 1, posterPath: `/poster${i}.jpg` },
      art: { path: i === 0 ? null : `/art${i}.jpg` },
    }),
  ]),
); // prettier-ignore
titles.set(
  "harbor",
  titleSchema.parse({
    kind: "series", name: "The Harbor", source: "tmdb", createdAt: 1, updatedAt: 1,
    outline: episodeOutline([], false, 1),
  }),
); // prettier-ignore
const files = new Map(
  [...titles.keys()].map((id, i) => [
    id,
    fileSchema.parse({
      rootId: "root", path: `${id}.mkv`, titleId: id, size: 1, fingerprint: id,
      type: id === "harbor" ? "episode" : "movie",
      // The first is the newest. A scan found all of them at once.
      modifiedAt: 1_700_000_000_000 - i * 86_400_000, addedAt: 1_700_000_000_000, updatedAt: 1,
      ...(id === "harbor" && { season: 1, episode: 1 }),
    }),
  ]),
); // prettier-ignore

const now = (page: Page) => page.locator(".front-row h2");
const cards = (page: Page) => page.locator("main .card");
const tab = (page: Page) => page.getByRole("tab", { selected: true });

let library: string;
test.beforeEach(async ({ page }) => {
  await clearDatabase();
  await page.route("https://image.tmdb.org/**", (route) => {
    const isWide = route.request().url().includes("/art");
    const color = route.request().url().endsWith("/poster2.jpg") ? "#b01818" : "#205a9a";
    const [width, height] = isWide ? [160, 90] : [40, 60];
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/></svg>`,
    });
  });
  library = await openLibrary(page);
  await fill(library, { titles, files, episodes: new Map() }, titles.keys());
});

test("a section opens in full screen, and the keys go through titles and rows", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no keyboard");
  await page.goto("/#/movies");
  const { keyboard } = page;
  await expect(now(page)).toHaveText("Alder");
  await expect(tab(page)).toHaveText("New1 of 4");
  // Without artwork its poster is shown, and otherwise the artwork.
  await expect(page.locator(".front-row")).toHaveClass(/without-art/);
  await keyboard.press("ArrowRight");
  await expect(now(page)).toHaveText("Birch");
  await expect(page.locator(".front-row")).not.toHaveClass(/without-art/);
  await expect(page.locator(".backdrop img").last()).toHaveAttribute("src", /\/art1\.jpg$/);
  await keyboard.press("End");
  await expect(now(page)).toHaveText("Dogwood");
  await keyboard.press("ArrowRight"); // and round again
  await expect(now(page)).toHaveText("Alder");
  await keyboard.press("ArrowDown");
  await expect(tab(page)).toHaveText("Comedy1 of 3");
  await expect(now(page)).toHaveText("Cedar"); // the newest film
  await keyboard.press("ArrowUp");
  await expect(now(page)).toHaveText("Alder");

  await keyboard.press("ArrowRight");
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Birch" })).toBeVisible();
  await page.goBack();
  await expect(now(page)).toHaveText("Birch");
  await page.getByRole("listbox").getByRole("option", { name: "Cedar" }).click();
  await expect(now(page)).toHaveText("Cedar");
  await page.mouse.wheel(0, 120);
  await expect(now(page)).toHaveText("Dogwood");
});

test("a phone shows the poster of a title that also has a wide picture", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "a wide window has room for the picture");
  await page.goto("/#/movies");
  await page.getByRole("tab", { name: "A to Z" }).tap();
  await expect(now(page)).toHaveText("Alder");
  const { keyboard } = page;
  await keyboard.press("ArrowRight");
  await expect(now(page)).toHaveText("Birch");
  await expect(page.locator(".own-poster img").last()).toHaveAttribute("src", /\/poster1\.jpg$/);
  await expect(page.locator('main img[src*="/art"]')).toHaveCount(0);
  await page.getByRole("link", { name: "About" }).tap();
  await expect(page.getByRole("heading", { name: "Birch", level: 1 })).toBeVisible();
  await expect(page.locator(".title-page > header .poster")).toBeVisible();
  await expect(page.locator('main img[src*="/art"]')).toHaveCount(0);
});

test("a phone shows the whole poster between the top bar and the name", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "a wide window shows it beside the name");
  await page.goto("/#/movies");
  await expect(now(page)).toHaveText("Alder");
  const boxOf = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const window = page.viewportSize()!;
  const poster = await boxOf(".own-poster .poster");
  expect(poster.width).toBeGreaterThan(window.width * 0.7);
  expect(poster.width).toBeLessThanOrEqual(window.width);
  expect(poster.height / poster.width).toBeCloseTo(1.5, 1);
  const bar = await boxOf(".menu-button");
  expect(poster.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  const name = await boxOf(".front-row h2");
  // Its end fades out, and the name may lie over that.
  expect(name.y).toBeGreaterThan(poster.y + poster.height * 0.9);
  const tabs = await boxOf(".front-tabs");
  expect(tabs.y).toBeGreaterThan(name.y);
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(window.height);
});

test("a phone swipes through titles and rows", async ({ page, isMobile }) => {
  test.skip(!isMobile, "tested with a touch screen");
  await page.goto("/#/movies");
  await expect(now(page)).toHaveText("Alder");
  const touch = await page.context().newCDPSession(page);
  const swipe = async (from: [number, number], to: [number, number]) => {
    const points = (at: [number, number]) => [{ x: at[0], y: at[1] }];
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
    for (const part of [0.3, 0.6, 1]) {
      const at: [number, number] = [
        from[0] + (to[0] - from[0]) * part,
        from[1] + (to[1] - from[1]) * part,
      ];
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(at) });
    }
    // The browser takes a tap right after a fast swipe for the end of the swipe.
    await page.waitForTimeout(100);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe([200, 450], [200, 250]);
  await expect(now(page)).toHaveText("Birch");
  await swipe([200, 250], [200, 450]);
  await expect(now(page)).toHaveText("Alder");
  await swipe([300, 350], [100, 350]);
  await expect(tab(page)).toContainText("Comedy");
  await page.getByRole("tab", { name: "A to Z" }).tap();
  await expect(now(page)).toHaveText("Alder");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
});

test("the scroll bar lies beside the posters, and moves them", async ({ page, isMobile }) => {
  test.skip(isMobile, "a finger moves the page itself");
  await page.setViewportSize({ width: 800, height: 330 });
  await page.goto("/#/movies?show=wall");
  await expect(cards(page).first()).toBeVisible();
  const bar = page.locator(".scroll-bar");
  await expect(bar).toBeVisible();
  const boxOf = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const filters = await boxOf(".wall-bar");
  const track = await boxOf(".scroll-bar");
  // Not beside the filters, which stay where they are.
  expect(Math.abs(track.y - (filters.y + filters.height))).toBeLessThan(1);
  expect(track.y + track.height).toBeCloseTo(330, 0);

  const left = () =>
    page.locator("main").evaluate((it) => it.scrollHeight - it.clientHeight - it.scrollTop);
  expect(await left()).toBeGreaterThan(1);
  const thumb = await boxOf(".scroll-bar > span");
  await page.mouse.move(track.x + 9, thumb.y + 20);
  await page.mouse.down();
  await page.mouse.move(track.x - 50, 400, { steps: 4 });
  await page.mouse.up();
  expect(await left()).toBeLessThan(1);
  await page.mouse.move(track.x + 9, track.y + 10);
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => page.locator("main").evaluate((it) => it.scrollTop)).toBe(0);

  // Sizes are often fractions on a TV. At the end of the page the bar still ends with the window,
  // which would otherwise get a bar of its own and make the posters move back and forth.
  for (const part of [0.25, 0.5, 0.75]) {
    const beyond = await page.evaluate(async (padding) => {
      document.querySelector<HTMLElement>(".top-bar")!.style.paddingBottom = `${padding}px`;
      document.querySelector("main")!.scrollTop = 10_000;
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      const { scrollHeight, clientHeight } = document.documentElement;
      return scrollHeight - clientHeight;
    }, 12 + part);
    expect(beyond).toBe(0);
  }

  // Everything fits, so there is nothing to scroll.
  await page.setViewportSize({ width: 800, height: 1200 });
  await expect(bar).toBeHidden();
});

test("all posters are one press away, and back at the same title", async ({ page }) => {
  await page.goto("/#/movies");
  await page.getByRole("tab", { name: "A to Z" }).click();
  await expect(tab(page)).toHaveText("A to Z1 of 4");
  await page.getByRole("link", { name: "All 4" }).click();
  await expect(cards(page)).toHaveCount(4);
  await expect(page.locator("main .here")).toContainText("Alder");
  await page.getByRole("button", { name: "Comedy", exact: true }).click();
  await expect(cards(page)).toHaveCount(3);
  await page.locator(".view-switch").click();
  await expect(tab(page)).toHaveText("Comedy1 of 3");
  await page.locator(".view-switch").click();
  await expect(cards(page)).toHaveCount(3);

  await page.goto("/#/home");
  await expect(tab(page)).toContainText("New");
  await page.getByRole("tab", { name: "TV series" }).click();
  await expect(now(page)).toHaveText("The Harbor");
  await expect(page.locator(".view-switch")).toContainText("All 1");
});

test("the wall sorts by color, and jumps to one", async ({ page }) => {
  // A few posters need no way to jump, so there are more here, which have no colors.
  const more = Array.from({ length: 60 }, (_, i) => `More ${i}`);
  await fill(library, {
    titles: new Map([
      ...titles,
      ...more.map((name): [string, Title] => [
        name,
        titleSchema.parse({ kind: "movie", name, source: "user", createdAt: 1, updatedAt: 1 }),
      ]),
    ]),
    files: new Map([
      ...files,
      ...more.map((id): [string, VideoFile] => [
        id,
        { ...files.get("alder")!, path: `${id}.mkv`, titleId: id },
      ]),
    ]),
    episodes: new Map(),
  });
  await page.goto("/#/movies?show=wall");
  await page.getByLabel("Sort by").selectOption("Color");
  await expect(page.getByRole("button", { name: "Blue" })).toBeVisible();
  await expect(cards(page).first()).toContainText("Cedar");
  await page.getByLabel("Sort by").selectOption("Name");
  await expect(page.getByRole("group", { name: "Jump to" }).getByRole("button")).toHaveText([
    ..."ABCDM",
  ]);
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("a title zooms between the wall, full screen and its page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/#/movies");
    await expect(now(page)).toHaveText("Alder");
    for (let i = 0; i < 2; i++) {
      await page.locator(".view-switch").click();
      await expect(cards(page)).toHaveCount(4);
      await page.locator(".view-switch").click();
      await expect(now(page)).toHaveText("Alder");
    }
    await page.getByRole("link", { name: "About", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Alder" })).toBeVisible();
    // Going back before the zoom has ended.
    await page.goBack();
    await page.goForward();
    await expect(page.getByRole("heading", { level: 1, name: "Alder" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("the artwork is there once on the way to its page, and never brighter", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "a phone shows the poster");
    await page.route("https://image.tmdb.org/**/art1.jpg", (route) =>
      route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="#cccccc"/><rect y="300" width="100%" height="6" fill="#0000ff"/></svg>`,
      }),
    );
    // Stops each move at its start, to look at it step by step.
    await page.addInitScript(() => {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = ((update: () => void) => {
        const transition = start(update);
        void transition.ready.then(() => {
          for (const move of document.getAnimations())
            if (move.timeline === document.timeline) move.pause();
          document.documentElement.dataset.stopped = "";
        });
        return transition;
      }) as typeof document.startViewTransition;
    });
    /** How often the blue line is in one column beside the words, and how bright the picture is below it. */
    const look = async () => {
      const picture = (await page.screenshot({ animations: "allow" })).toString("base64");
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const column = context.getImageData(image.width * 0.9, 0, 1, image.height).data;
        let lines = 0;
        let isLine = false;
        for (let y = 0; y < image.height; y++) {
          const wasLine = isLine;
          isLine = column[y * 4 + 2]! - column[y * 4]! > 20;
          if (isLine && !wasLine) lines++;
        }
        return { lines, brightness: column[Math.round(image.height * 0.6) * 4]! };
      }, picture);
    };

    await page.goto("/#/movies");
    await page.reload(); // for the script above
    await expect(now(page)).toHaveText("Alder");
    await page.keyboard.press("ArrowRight");
    await expect(now(page)).toHaveText("Birch");
    await expect(page.locator(".layer")).toHaveCount(1);
    const ways = [
      () => page.getByRole("link", { name: "About", exact: true }).click(),
      () => page.goBack(),
    ];
    for (const go of ways) {
      const before = await look();
      expect(before.lines).toBe(1);
      await go();
      await expect(page.locator("html")).toHaveAttribute("data-stopped");
      const steps = [];
      for (const time of [0, 110, 230, 310, 400, 600]) {
        await page.evaluate((to) => {
          for (const move of document.getAnimations())
            if (move.timeline === document.timeline) move.currentTime = to;
        }, time);
        steps.push(await look());
      }
      await page.evaluate(() => {
        for (const move of document.getAnimations())
          if (move.timeline === document.timeline) move.finish();
        delete document.documentElement.dataset.stopped;
      });
      await expect(page.locator("html")).not.toHaveAttribute("data-zoom");
      const after = await look();
      expect(steps.map(({ lines }) => lines)).toEqual(steps.map(() => 1));
      const brightest = Math.max(before.brightness, after.brightness);
      for (const { brightness } of steps) expect(brightness).toBeLessThanOrEqual(brightest + 8);
    }
  });

  /** Notes on every frame how the menu looks, from now until it has been there and is gone. */
  const watchMenu = (page: Page) =>
    page.evaluate(() => {
      const seen: { opacity: number; open: boolean; name: number[] | null; label: number[] }[] = [];
      const corner = (element: Element | null) => {
        const text = [...(element?.childNodes ?? [])].find(({ nodeType }) => nodeType === 3);
        if (!text) return null;
        const range = document.createRange();
        range.selectNodeContents(text);
        const { left, top, height } = range.getBoundingClientRect();
        return [left, top, height];
      };
      const look = () => {
        const menu = document.querySelector<HTMLDialogElement>("dialog.menu");
        if (menu)
          seen.push({
            opacity: Number(getComputedStyle(menu).opacity),
            open: menu.open,
            name: corner(menu.querySelector(".chosen")),
            label: corner(document.querySelector(".menu-button span"))!,
          });
        if (menu || seen.length === 0) requestAnimationFrame(look);
        else Object.assign(window, { seenMenu: seen });
      };
      look();
    });
  const seenMenu = async (page: Page) => {
    await page.waitForFunction(() => "seenMenu" in window);
    return page.evaluate(() => {
      const { seenMenu: seen } = window as unknown as {
        seenMenu: { opacity: number; open: boolean; name: number[] | null; label: number[] }[];
      };
      delete (window as { seenMenu?: unknown }).seenMenu;
      return seen;
    });
  };
  const isBetween = ({ opacity }: { opacity: number }) => opacity > 0.02 && opacity < 0.98;

  test("the menu fades in and out, and a chosen name moves to the top bar", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/#/movies");
    await expect(now(page)).toHaveText("Alder");
    const button = page.getByRole("button", { name: /^Menu/ });
    const menu = page.getByRole("dialog", { name: "Menu" });
    /** It has come in, so that a click does not meet a moving name. */
    const settled = () =>
      page.waitForFunction(() => {
        const element = document.querySelector("dialog.menu[open]");
        return element && element.getAnimations({ subtree: true }).length === 0;
      });

    await watchMenu(page);
    await button.click();
    await settled();
    await page.keyboard.press("Escape");
    let seen = await seenMenu(page);
    expect(seen.filter(({ open }) => open).some(isBetween)).toBe(true);
    expect(seen.filter(({ open }) => !open).some(isBetween)).toBe(true);
    await expect(button).toBeFocused();

    for (const name of ["TV series", "Settings"]) {
      await button.click();
      await settled();
      await watchMenu(page);
      await menu.getByRole("link", { name, exact: true }).click();
      seen = (await seenMenu(page)).filter(({ open }) => !open);
      expect(seen.some(isBetween)).toBe(true);
      // In the very last frame it may have no place any more.
      const { name: end, label } = seen.findLast(({ name: place }) => place![2]! > 0)!;
      // A phone may have no room for the name of the page. Then it only fades.
      if (label[2]! > 0)
        for (const i of [0, 1, 2]) expect(Math.abs(end![i]! - label[i]!)).toBeLessThan(6);
      await expect(page.locator(".menu-button")).toHaveText(name);
    }

    // The same page again, and opening the menu while it is still leaving.
    await button.click();
    await menu.getByRole("link", { name: "Settings", exact: true }).click();
    await page.keyboard.press("m");
    await expect(menu).toHaveJSProperty("open", true);
    await settled();
    await expect(menu).toHaveCSS("opacity", "1");
    await expect(menu.locator(".chosen")).toHaveCount(0);

    // A panel that the menu leads to is the one in use.
    await menu.getByRole("button", { name: "Turn off editing" }).click();
    await button.click();
    await menu.getByRole("button", { name: "Turn on editing…" }).click();
    await expect(page.locator("dialog.menu")).toHaveCount(0);
    await expect(page.locator("dialog:modal")).toHaveCount(1);
    await expect(page.locator("dialog:modal :focus")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

test("the page of a title with artwork can be used, also after scrolling", async ({
  page,
  isMobile,
}) => {
  await page.goto("/#/title/birch");
  await expect(page.locator(".item-actions")).toBeVisible();
  await expect(page.locator(".with-art")).toHaveCount(isMobile ? 0 : 1);
  const favorite = page.locator(".item-actions").getByRole("button", { name: "Favorite" });
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect(favorite).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const file = page.getByRole("button", { name: "Watched birch" });
  await file.click();
  await expect(file).toHaveAttribute("aria-pressed", "true");
});
