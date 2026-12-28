import { expect, type Page } from "@playwright/test";

/** Matches ALLOWED_EMAIL in the CI workflow. */
export const OWNER = "owner@example.com";
export const PROJECT = "http://127.0.0.1:8080";
export const DOCUMENTS = "projects/demo-vlm/databases/(default)/documents";

export const asAdmin = { Authorization: "Bearer owner", "Content-Type": "application/json" };

export async function setFormatVersion(uid: string, version: number) {
  const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}/libraries/${uid}`, {
    method: "PATCH",
    headers: asAdmin,
    body: JSON.stringify({
      fields: { formatVersion: { integerValue: version }, createdAt: { integerValue: 1 } },
    }),
  });
  expect(response.ok).toBe(true);
}

export interface StoredRecord {
  name: string;
  fields: Record<string, object>;
}

export async function list(collection: string): Promise<StoredRecord[]> {
  const records: StoredRecord[] = [];
  let next: string | undefined = "";
  while (next !== undefined) {
    const url = new URL(`${PROJECT}/v1/${DOCUMENTS}/${collection}`);
    // The emulator may answer with fewer.
    url.searchParams.set("pageSize", "300");
    if (next) url.searchParams.set("pageToken", next);
    const response = await fetch(url, { headers: asAdmin });
    const body = (await response.json()) as { documents?: StoredRecord[]; nextPageToken?: string };
    records.push(...(body.documents ?? []));
    next = body.nextPageToken;
  }
  return records;
}

export async function writeIndex(uid: string, shard: string, files: Record<string, string>) {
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

/** With editing on, as after the PIN. editing.spec.ts tests the PIN itself. */
export async function signIn(page: Page, email: string) {
  await page.addInitScript(() => sessionStorage.setItem("vlm.editing", "on"));
  await page.goto("/");
  await signInHere(page, email);
}

/** Signs in on the page that is open, and goes on as the first profile. */
export async function signInHere(page: Page, email: string) {
  await signInOnly(page, email);
  if (email === OWNER) await enter(page);
}

/** Chooses a profile on the page that every start begins with, the last one or the one named. */
export async function enter(page: Page, name?: string) {
  const choices = page.locator(".who li button");
  // The first use of a database that has just started can be slow, above all on Windows.
  await expect(choices.first()).toBeVisible({ timeout: 20_000 });
  await (name === undefined ? choices.first() : choices.filter({ hasText: name })).click();
  await expect(page.locator(".who")).toHaveCount(0);
}

/** Signs in, and leaves the choice of a profile open. */
export async function signInOnly(page: Page, email: string) {
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await page.evaluate(
    (address) =>
      (window as unknown as { signInForTest(a: string): Promise<unknown> }).signInForTest(address),
    email,
  );
}

export async function clearDatabase() {
  const response = await fetch(`${PROJECT}/emulator/v1/${DOCUMENTS}`, { method: "DELETE" });
  expect(response.ok).toBe(true);
}

/** The Firebase ID of the only account that has a library. */
export async function ownerId(): Promise<string> {
  return (await list("libraries"))[0]!.name.split("/").at(-1)!;
}
