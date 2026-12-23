/** What the website tests share: signing in, and reading and filling the test database. */
import { expect, type Page } from "@playwright/test";
import { sampleIndex, type SampleLibrary } from "../packages/core/src/sample.ts";

/** Matches ALLOWED_EMAIL in the CI workflow. */
export const OWNER = "owner@example.com";
const PROJECT = "http://127.0.0.1:8080";
const DOCUMENTS = "projects/demo-vlm/databases/(default)/documents";
const asAdmin = { Authorization: "Bearer owner", "Content-Type": "application/json" };

export interface StoredRecord {
  name: string;
  fields: Record<string, object>;
}

export async function emptyDatabase(): Promise<void> {
  const response = await fetch(`${PROJECT}/emulator/v1/${DOCUMENTS}`, { method: "DELETE" });
  expect(response.ok).toBe(true);
}

export async function list(collection: string): Promise<StoredRecord[]> {
  const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}/${collection}`, { headers: asAdmin });
  const body = (await response.json()) as { documents?: StoredRecord[] };
  return body.documents ?? [];
}

/** A plain value as Firestore's REST interface wants it. */
function encode(value: unknown): object {
  if (value === null || value === undefined) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number")
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (value instanceof Uint8Array) return { bytesValue: Buffer.from(value).toString("base64") };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  return { mapValue: { fields: encodeFields(value) } };
}
const encodeFields = (record: object) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, encode(value)]));

export async function write(records: Record<string, object>): Promise<void> {
  const writes = Object.entries(records).map(([path, record]) => ({
    update: { name: `${DOCUMENTS}/${path}`, fields: encodeFields(record) },
  }));
  for (let i = 0; i < writes.length; i += 400) {
    const response = await fetch(`${PROJECT}/v1/${DOCUMENTS}:commit`, {
      method: "POST",
      headers: asAdmin,
      body: JSON.stringify({ writes: writes.slice(i, i + 400) }),
    });
    expect(response.ok, await response.text()).toBe(true);
  }
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/");
  await signInHere(page, email);
}

/** Signs in on the page that is open. */
export async function signInHere(page: Page, email: string): Promise<void> {
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await page.evaluate(
    (address) =>
      (window as unknown as { signInForTest(a: string): Promise<unknown> }).signInForTest(address),
    email,
  );
}

/** Signs in as the owner and returns the name of the empty library. */
export async function openLibrary(page: Page, open = signIn): Promise<string> {
  await open(page, OWNER);
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  return `libraries/${(await list("libraries"))[0]!.name.split("/").at(-1)!}`;
}

/** Writes the index, and the title and episode records that the test opens. */
export async function fill(
  library: string,
  sample: SampleLibrary,
  opened: Iterable<string> = [],
): Promise<void> {
  const updatedAt = new Date();
  const records: Record<string, object> = {};
  for (const [shard, entries] of sampleIndex(sample))
    records[`${library}/index/${shard}`] = { ...entries, updatedAt };
  for (const id of opened) {
    const [title, episodes] = [sample.titles.get(id), sample.episodes.get(id)];
    if (title) records[`${library}/titles/${id}`] = title;
    if (episodes) records[`${library}/episodes/${id}`] = episodes;
  }
  await write(records);
}
