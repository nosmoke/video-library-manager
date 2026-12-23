import { expect, test, type Page } from "@playwright/test";
import versions from "../versions.json" with { type: "json" };

/** Matches ALLOWED_EMAIL in the CI workflow. */
const OWNER = "owner@example.com";
const PROJECT = "http://127.0.0.1:8080";
const DOCUMENTS = "projects/demo-vlm/databases/(default)/documents";

const asAdmin = { Authorization: "Bearer owner", "Content-Type": "application/json" };

async function setFormatVersion(uid: string, version: number) {
  const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}/libraries/${uid}`, {
    method: "PATCH",
    headers: asAdmin,
    body: JSON.stringify({
      fields: { formatVersion: { integerValue: version }, createdAt: { integerValue: 1 } },
    }),
  });
  expect(response.ok).toBe(true);
}

interface StoredRecord {
  name: string;
  fields: Record<string, object>;
}

async function list(collection: string): Promise<StoredRecord[]> {
  const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}/${collection}`, { headers: asAdmin });
  const body = (await response.json()) as { documents?: StoredRecord[] };
  return body.documents ?? [];
}

async function writeIndex(uid: string, shard: string, files: Record<string, string>) {
  const packed = Object.entries(files).map(([id, stringValue]) => [id, { stringValue }]);
  const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}/libraries/${uid}/index/${shard}`, {
    method: "PATCH",
    headers: asAdmin,
    body: JSON.stringify({
      fields: {
        files: { mapValue: { fields: Object.fromEntries(packed) } },
        updatedAt: { timestampValue: new Date().toISOString() },
      },
    }),
  });
  expect(response.ok).toBe(true);
}

async function signIn(page: Page, email: string) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await page.evaluate(
    (address) =>
      (window as unknown as { signInForTest(a: string): Promise<unknown> }).signInForTest(address),
    email,
  );
}

test.beforeEach(async () => {
  const response = await fetch(`${PROJECT}/emulator/v1/${DOCUMENTS}`, { method: "DELETE" });
  expect(response.ok).toBe(true);
});

test("the owner signs in, and an empty database is prepared", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveText(
    `Website ${versions.web}Database ${versions.database}`,
  );
  const [library, ...others] = await list("libraries");
  expect(others).toEqual([]);
  expect(library?.fields.formatVersion).toEqual({
    integerValue: String(versions.database),
  });
  const uid = library!.name.split("/").at(-1)!;
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("the library index is loaded and followed, also by keyboard", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  const uid = (await list("libraries"))[0]!.name.split("/").at(-1)!;
  const video = (id: string) => ({ [id]: JSON.stringify(["root", `${id}.mkv`, 1]) });

  await writeIndex(uid, "00", { ...video("a"), ...video("b"), damaged: "{" });
  await expect(page.getByText("2 videos")).toBeVisible();
  await page.reload();
  await expect(page.getByText("2 videos")).toBeVisible();
  await writeIndex(uid, "01", video("c"));
  await expect(page.getByText("3 videos")).toBeVisible();
  await writeIndex(uid, "00", video("a"));
  await expect(page.getByText("2 videos")).toBeVisible();

  await page.keyboard.press("g");
  await page.keyboard.press("a");
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
});

test("database use is counted", async ({ page }) => {
  const used = () =>
    page.evaluate(() => {
      const { days } = JSON.parse(localStorage.getItem("vlm.usage") ?? '{"days":{}}') as {
        days: Record<string, { reads: number; writes: number; downloadedBytes: number }>;
      };
      return Object.values(days)[0];
    });
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  // The new library and this browser.
  await expect.poll(async () => (await used())?.writes).toBe(2);
  const uid = (await list("libraries"))[0]!.name.split("/").at(-1)!;
  await expect.poll(async () => (await list(`libraries/${uid}/devices`)).length).toBe(1);

  const before = (await used())!;
  await writeIndex(uid, "00", { a: JSON.stringify(["root", "a.mkv", 1]) });
  await expect(page.getByText("1 videos")).toBeVisible();
  const after = (await used())!;
  expect(after.reads - before.reads).toBe(1);
  expect(after.downloadedBytes - before.downloadedBytes).toBeGreaterThan(50);
});

test("another account is refused and can be changed", async ({ page }) => {
  await signIn(page, "other@example.com");
  await expect(page.getByText("other@example.com cannot open this library")).toBeVisible();
  expect(await list("libraries")).toEqual([]);
  await page.getByRole("button", { name: "Use another account" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("an app older than the database asks for an update and changes nothing", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  const uid = (await list("libraries"))[0]!.name.split("/").at(-1)!;
  await setFormatVersion(uid, versions.database + 1);
  const before = await list("libraries");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Update needed" })).toBeVisible();
  expect(await list("libraries")).toEqual(before);
});

test("About shows versions, credits and release notes", async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByTestId("app-version")).toHaveText(versions.web);
  await expect(page.getByTestId("database-version")).toHaveText(String(versions.database));
  await expect(page.getByText("Guy Harel-Eilam and Claude")).toBeVisible();
  await expect(page.getByRole("heading", { name: versions.web, exact: true })).toBeVisible();
});

test("the website shows no Windows-only features", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText([
    "Home",
    "Review",
    "Settings",
    "About",
  ]);
  await page.goto("/#/identification");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await page.goto("/#/this-pc");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByText("This PC")).toHaveCount(0);
});

test("the layout fits the screen", async ({ page, isMobile }) => {
  await signIn(page, OWNER);
  await page.getByRole("link", { name: "About" }).click();
  const viewport = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);

  const menu = (await page.getByRole("navigation").boundingBox())!;
  if (isMobile) {
    expect(menu.width).toBe(viewport.width);
    expect(menu.y + menu.height).toBeCloseTo(viewport.height, 0);
    for (const target of await page.getByRole("link").all())
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  } else {
    expect(menu.x).toBe(0);
    expect(menu.height).toBe(viewport.height);
  }
});
