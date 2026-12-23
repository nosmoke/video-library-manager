import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, setDoc } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { COLLECTIONS, MAX_THUMBNAIL_BYTES } from "../packages/core/src/index.ts";
import { renderRules } from "../scripts/render-rules.ts";

const OWNER = "owner@example.com";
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
) => env.authenticatedContext(email, { email, email_verified, firebase }).firestore();
const owner = () => as(OWNER);

const SAMPLES: Record<(typeof COLLECTIONS)[number], [path: string, data: object]> = {
  meta: ["meta/database", { formatVersion: 1 }],
  settings: ["settings/shared", {}],
  roots: ["roots/r", {}],
  files: ["files/f", {}],
  titles: ["titles/t", {}],
  episodes: ["episodes/t", {}],
  index: ["index/07", {}],
  thumbnails: ["thumbnails/f", { image: Bytes.fromUint8Array(new Uint8Array(15_000)) }],
  profiles: ["profiles/p", {}],
  devices: ["devices/d", {}],
  usage: ["usage/2026-12-23_d", {}],
};
const paths: [string, object][] = [
  ...Object.values(SAMPLES),
  ["profiles/p/items/title_t", {}],
  ["profiles/p/history/h", {}],
];

describe.each(paths)("%s", (path, data) => {
  test("the allowed account can write and read", async () => {
    await assertSucceeds(setDoc(doc(owner(), path), data));
    await assertSucceeds(getDoc(doc(owner(), path)));
  });

  test("nobody else can read or write", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), path), data));
    const others = {
      "signed out": env.unauthenticatedContext().firestore(),
      "another account": as("other@example.com"),
      "a longer address": as(`${OWNER}.evil.com`),
      "an unverified address": as(OWNER, false),
      "a password account": as(OWNER, true, { sign_in_provider: "password" }),
      "no address": env.authenticatedContext("x", { firebase: google }).firestore(),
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
  await assertFails(setDoc(doc(owner(), "other/x"), {}));
  await assertFails(setDoc(doc(owner(), "meta/other"), {}));
});

test("the format version never goes down or disappears", async () => {
  const meta = doc(owner(), "meta/database");
  await assertSucceeds(setDoc(meta, { formatVersion: 2 }));
  await assertFails(setDoc(meta, { formatVersion: 1 }));
  await assertFails(setDoc(meta, {}));
  await assertFails(deleteDoc(meta));
  await assertSucceeds(setDoc(meta, { formatVersion: 3 }));
});

test("a thumbnail must be a small image", async () => {
  const thumbnail = doc(owner(), "thumbnails/f");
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
