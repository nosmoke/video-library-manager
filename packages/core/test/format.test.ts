import { expect, test } from "vitest";
import versions from "../../../versions.json" with { type: "json" };
import {
  FORMAT_VERSION,
  episodeListSchema,
  fileSchema,
  localSettingsSchema,
  profileItemSchema,
  profileSchema,
  sharedSettingsSchema,
  titleSchema,
} from "../src/index.ts";

const now = 1_798_000_000_000;

test("the code and versions.json agree on the format version", () => {
  expect(FORMAT_VERSION).toBe(versions.database);
});

test("defaults follow the agreed settings", () => {
  expect(sharedSettingsSchema.parse({}).watchedThreshold).toBe(0.85);
  expect(localSettingsSchema.parse({ deviceId: "pc" }).player.preset).toBe("mpc");
});

test("a newly scanned file needs no identification fields", () => {
  const file = fileSchema.parse({
    rootId: "r1",
    path: "Movies/הסרט.mkv",
    size: 1,
    modifiedAt: now,
    fingerprint: "ab",
    addedAt: now,
    updatedAt: now,
  });
  expect(file).toMatchObject({ titleId: null, role: "main", status: "present", type: null });
});

test("fields from a newer app survive a round trip", () => {
  const profile = profileSchema.parse({
    name: "Kids",
    createdAt: now,
    updatedAt: now,
    addedLater: { nested: true },
    limits: { kidFriendly: true, addedLater: 1 },
  });
  expect(profile).toMatchObject({ addedLater: { nested: true }, limits: { addedLater: 1 } });
});

test("a title can be known without owning any file", () => {
  const title = titleSchema.parse({
    kind: "movie",
    name: "Wanted",
    source: "user",
    createdAt: now,
    updatedAt: now,
  });
  expect(title.tmdb).toBeNull();
  expect(profileItemSchema.parse({ wishlistAt: now, updatedAt: now }).wishlistAt).toBe(now);
});

test("a long series stays far below Firestore's 1 MiB record limit", () => {
  const list = episodeListSchema.parse({
    updatedAt: now,
    episodes: Array.from({ length: 800 }, (_, i) => ({
      season: Math.floor(i / 24) + 1,
      episode: (i % 24) + 1,
      name: "An episode name of ordinary length",
      airDate: "2020-01-01",
      overview: "x".repeat(400),
    })),
  });
  expect(JSON.stringify(list).length).toBeLessThan(700_000);
});

test.each([
  ["path", ""],
  ["size", -1],
  ["role", "bonus"],
  ["confidence", 2],
])("rejects a file with a bad %s", (field, value) => {
  const good = {
    rootId: "r1",
    path: "a.mkv",
    size: 1,
    modifiedAt: now,
    fingerprint: "ab",
    addedAt: now,
    updatedAt: now,
  };
  expect(fileSchema.safeParse(good).success).toBe(true);
  expect(fileSchema.safeParse({ ...good, [field]: value }).success).toBe(false);
});
