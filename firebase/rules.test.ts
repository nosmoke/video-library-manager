import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Bytes,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
} from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { COLLECTIONS, MAX_THUMBNAIL_BYTES, libraryPath } from "../packages/core/src/index.ts";
import { renderRules } from "../scripts/render-rules.ts";

const OWNER = "owner@example.com";
const OWNER_ID = "owner-id";
const google = { sign_in_provider: "google.com" as const };
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-vlm",
    firestore: {
      rules: renderRules(readFileSync("firebase/firestore.rules", "utf8"), "Owner@Example.com"),
    },
  });
});
beforeEach(() => env.clearFirestore());
afterAll(() => env.cleanup());

const as = (
  email: string,
  email_verified = true,
  firebase: { sign_in_provider: "google.com" | "password" } = google,
  uid = OWNER_ID,
) => env.authenticatedContext(uid, { email, email_verified, firebase }).firestore();
const owner = () => as(OWNER);
/** Stands in for a second allowed account: the rules let in only one address so far. */
const second = () => as(OWNER, true, google, "second-id");

const SAMPLES: Record<(typeof COLLECTIONS)[number], [path: string, data: object]> = {
  settings: ["settings/shared", {}],
  roots: ["roots/r", {}],
  files: ["files/f", {}],
  titles: ["titles/t", {}],
  episodes: ["episodes/t", {}],
  youtube: ["youtube/t", {}],
  index: ["index/07", {}],
  discs: ["discs/7", {}],
  thumbnails: ["thumbnails/f", { image: Bytes.fromUint8Array(new Uint8Array(15_000)) }],
  pictures: ["pictures/t", { options: [] }],
  profiles: ["profiles/p", {}],
  devices: ["devices/d", {}],
};
const inLibrary = (path: string) => libraryPath(OWNER_ID, path);
const paths: [string, object][] = [
  [libraryPath(OWNER_ID), { formatVersion: 1 }],
  ...[
    ...Object.values(SAMPLES),
    ["settings/ignored", { files: { f: true }, folders: [{ rootId: "r", path: "Raw" }] }] as const,
    ["profiles/p/items/title_t", {}] as const,
    ["profiles/p/history/h", {}] as const,
  ].map(([path, data]): [string, object] => [inLibrary(path), data]),
];

describe.each(paths)("%s", (path, data) => {
  test("the allowed account can write and read", async () => {
    await assertSucceeds(setDoc(doc(owner(), path), data));
    await assertSucceeds(getDoc(doc(owner(), path)));
  });

  test("nobody else can read or write", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), path), data));
    // They even have the right user ID, so only the check named here can refuse them.
    const others = {
      "signed out": env.unauthenticatedContext().firestore(),
      "another account": as("other@example.com"),
      "a longer address": as(`${OWNER}.evil.com`),
      "an unverified address": as(OWNER, false),
      "a password account": as(OWNER, true, { sign_in_provider: "password" }),
      "no address": env.authenticatedContext(OWNER_ID, { firebase: google }).firestore(),
    };
    for (const db of Object.values(others)) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(setDoc(doc(db, path), data));
      await assertFails(deleteDoc(doc(db, path)));
      await assertFails(getDocs(collection(db, path.slice(0, path.lastIndexOf("/")))));
    }
  });
});

test("the allowed account cannot use an unknown collection", async () => {
  await assertFails(setDoc(doc(owner(), inLibrary("other/x")), {}));
  await assertFails(setDoc(doc(owner(), "files/outside-a-library"), {}));
});

test("an account that is let in still reaches only its own library", async () => {
  await assertSucceeds(setDoc(doc(second(), libraryPath("second-id", "files/f")), {}));
  await assertFails(getDoc(doc(second(), inLibrary("files/f"))));
  await assertFails(setDoc(doc(second(), inLibrary("files/f")), {}));
  await assertFails(getDocs(collection(second(), "libraries")));
  await assertFails(getDocs(collectionGroup(second(), "files")));
});

test("usage counts are shared, but hold nothing else and belong to their writer", async () => {
  const path = "usage/2026-12-23_d";
  const usage = { day: "2026-12-23", uid: OWNER_ID, deviceId: "d", reads: 1, siteBytes: 1 };
  await assertSucceeds(setDoc(doc(owner(), path), usage));
  await assertSucceeds(getDocs(collection(owner(), "usage")));
  await assertFails(setDoc(doc(owner(), path), { ...usage, title: "x" }));
  await assertFails(setDoc(doc(owner(), path), { ...usage, uid: "someone-else" }));

  await assertSucceeds(getDoc(doc(second(), path)));
  await assertFails(setDoc(doc(second(), path), { ...usage, uid: "second-id" }));
  await assertFails(deleteDoc(doc(second(), path)));

  for (const db of [env.unauthenticatedContext().firestore(), as("other@example.com")]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(setDoc(doc(db, path), usage));
  }
});

test("the format version never goes down or disappears", async () => {
  const library = doc(owner(), libraryPath(OWNER_ID));
  await assertSucceeds(setDoc(library, { formatVersion: 2 }));
  await assertFails(setDoc(library, { formatVersion: 1 }));
  await assertFails(setDoc(library, {}));
  await assertFails(deleteDoc(library));
  await assertSucceeds(setDoc(library, { formatVersion: 3 }));
});

test("discs go only into their eight records", async () => {
  await assertSucceeds(setDoc(doc(owner(), inLibrary("discs/0")), {}));
  await assertFails(setDoc(doc(owner(), inLibrary("discs/8")), {}));
  await assertFails(setDoc(doc(owner(), inLibrary("discs/07")), {}));
});

test("a thumbnail must be a small image", async () => {
  const thumbnail = doc(owner(), inLibrary("thumbnails/f"));
  const image = (size: number) => ({ image: Bytes.fromUint8Array(new Uint8Array(size)) });
  await assertSucceeds(setDoc(thumbnail, image(MAX_THUMBNAIL_BYTES)));
  await assertFails(setDoc(thumbnail, image(MAX_THUMBNAIL_BYTES + 1)));
  await assertFails(setDoc(thumbnail, { image: "text" }));
});

test("the rules cannot be built without one valid address", () => {
  const template = "'__ALLOWED_EMAIL__'";
  for (const bad of [undefined, "", "a@b.com, c@d.com", "x' || true || 'a@b.c", "nobody"])
    expect(() => renderRules(template, bad)).toThrow();
  expect(renderRules(template, " Me@Example.com\n")).toBe("'me@example.com'");
});
