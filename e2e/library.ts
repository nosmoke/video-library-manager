/** Fills the test database with a sample library. */
import { expect, type Page } from "@playwright/test";
import {
  packFilms,
  packOmdb,
  packTrailers,
  shardOf,
  type FilmList,
  type OmdbFacts,
  type TrailerFacts,
} from "@vlm/core";
import { sampleIndex, type SampleLibrary } from "../packages/core/src/sample.ts";
import { DOCUMENTS, OWNER, PROJECT, asAdmin, ownerId, signIn } from "./emulator.ts";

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

/** Signs in as the owner and returns the name of the empty library. */
export async function openLibrary(page: Page, open = signIn): Promise<string> {
  await open(page, OWNER);
  // The first use of a database that has just started can be slow, above all on Windows.
  await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible({
    timeout: 20_000,
  });
  return `libraries/${await ownerId()}`;
}

/** Opens a page from the menu. */
export async function openPage(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: /^Menu/ }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("link", { name, exact: true }).click();
  await expect(menu).toBeHidden();
}

/** Writes the index, and the title and episode records that the test opens. */
export async function fill(
  library: string,
  sample: SampleLibrary,
  opened: Iterable<string> = [],
  films: ReadonlyMap<number, FilmList> = new Map(),
  omdb: ReadonlyMap<string, OmdbFacts> = new Map(),
  trailers: ReadonlyMap<string, TrailerFacts> = new Map(),
): Promise<void> {
  const updatedAt = new Date();
  const records: Record<string, object> = {};
  for (const [shard, entries] of sampleIndex(sample))
    records[`${library}/index/${shard}`] = { ...entries, updatedAt };
  for (const [id, list] of films) {
    const shard = records[`${library}/index/${shardOf(String(id))}`] as { films?: object };
    shard.films = { ...shard.films, [id]: packFilms(list) };
  }
  for (const [id, facts] of omdb) {
    const shard = records[`${library}/index/${shardOf(id)}`] as { omdb?: object };
    shard.omdb = { ...shard.omdb, [id]: packOmdb(facts) };
  }
  for (const [id, facts] of trailers) {
    const shard = records[`${library}/index/${shardOf(id)}`] as { trailers?: object };
    shard.trailers = { ...shard.trailers, [id]: packTrailers(facts) };
  }
  for (const id of opened) {
    const [title, episodes] = [sample.titles.get(id), sample.episodes.get(id)];
    if (title) records[`${library}/titles/${id}`] = title;
    if (episodes) records[`${library}/episodes/${id}`] = episodes;
  }
  await write(records);
}
