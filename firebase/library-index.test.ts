import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, serverTimestamp, setDoc, type Firestore } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fileEntry, fileSchema, libraryPath, packFileEntry } from "../packages/core/src/index.ts";
import { renderRules } from "../scripts/render-rules.ts";

const values = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
});
vi.stubGlobal("navigator", { onLine: true });
vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { SLOW_UNTIL, catchUp, expectOwnChange, openLibraryIndex } =
  await import("../apps/ui/src/library-index.ts");

const uid = "owner-id";
let env: RulesTestEnvironment;
let here: Firestore;
let elsewhere: Firestore;
let close = () => {};

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-vlm-index",
    firestore: {
      rules: renderRules(readFileSync("firebase/firestore.rules", "utf8"), "owner@example.com"),
    },
  });
  const token = {
    email: "owner@example.com",
    email_verified: true,
    firebase: { sign_in_provider: "google.com" as const },
  };
  const connect = () => env.authenticatedContext(uid, token).firestore() as unknown as Firestore;
  here = connect();
  elsewhere = connect();
});
beforeEach(async () => {
  values.clear();
  await env.clearFirestore();
});
afterEach(() => close());
afterAll(() => env.cleanup());

const packed = packFileEntry(
  fileEntry(
    fileSchema.parse({
      rootId: "r", path: "A.mkv", size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1,
    }), // prettier-ignore
  ),
);
/** Another app adds a file to one index record. */
const add = (id: string) =>
  setDoc(
    doc(elsewhere, libraryPath(uid, "index", "00")),
    { files: { [id]: packed }, updatedAt: serverTimestamp() },
    { merge: true },
  );
const moment = () => new Promise((resolve) => setTimeout(resolve, 400));

async function open(slowFor: number) {
  await add("first");
  let ids: string[] = [];
  close = openLibraryIndex(
    here,
    uid,
    ({ files }) => {
      ids = [...files.keys()].toSorted();
    },
    Date.now() + slowFor,
  );
  const shows = (id: string) => vi.waitFor(() => expect(ids).toContain(id), { timeout: 1500 });
  await shows("first");
  await moment();
  return { shows, ids: () => ids };
}

test("many changes in a row are taken together, and at once when somebody needs them", async () => {
  const { shows, ids } = await open(60_000);
  await add("a");
  await shows("a");
  await add("b");
  await add("c");
  await moment();
  expect(ids()).toEqual(["a", "first"]);

  catchUp();
  await shows("c");
  expect(ids()).toEqual(["a", "b", "c", "first"]);
  await add("d");
  await moment();
  expect(ids()).not.toContain("d");

  // A person changes something here, and sees that and what follows.
  expectOwnChange();
  await shows("d");
  await add("e");
  await shows("e");
  await add("f");
  await shows("f");
});

test("this ends by itself when the downloads reset, also in an app that is open", async () => {
  // 10:00 in Israel, on the first of January.
  expect(new Date(SLOW_UNTIL).toISOString()).toBe("2027-01-01T08:00:00.000Z");
  const { shows, ids } = await open(2500);
  await add("a");
  await shows("a");
  await add("b");
  await moment();
  expect(ids()).not.toContain("b");
  await vi.waitFor(() => expect(ids()).toContain("b"), { timeout: 4000 });
  for (const id of ["c", "d", "e"]) {
    await add(id);
    await shows(id);
  }
});
