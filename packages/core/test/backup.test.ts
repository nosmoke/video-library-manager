import { expect, test } from "vitest";
import {
  BackupBuilder,
  BackupError,
  fileSchema,
  ignoredMarksSchema,
  packFileEntry,
  packTitle,
  packFile,
  planRestore,
  profileItemSchema,
  profileSchema,
  readBackup,
  recordsToCompare,
  restoredEntry,
  sharedSettingsSchema,
  titleSchema,
  unpackFile,
  unpackTitle,
  type Backup,
  type CurrentLibrary,
  type ProfileItem,
  type SharedSettings,
  type Title,
  type VideoFile,
} from "../src/index.ts";
import { sampleLibrary } from "../src/sample.ts";

const title = (fields: object = {}): Title =>
  titleSchema.parse({
    kind: "movie",
    name: "Lantern",
    year: 1976,
    source: "tmdb",
    createdAt: 1000,
    updatedAt: 1,
    ...fields,
  });
const file = (fields: object = {}): VideoFile =>
  fileSchema.parse({
    rootId: "r",
    path: "a.mkv",
    size: 1,
    modifiedAt: 1,
    fingerprint: "x",
    addedAt: 1000,
    updatedAt: 1,
    ...fields,
  });
const link = (titleId: string, fields: object = {}) => ({
  titleId,
  type: "movie",
  identifiedBy: "claude",
  confidence: 0.9,
  ...fields,
});
const item = (fields: object = {}): ProfileItem =>
  profileItemSchema.parse({ updatedAt: 1, ...fields });
const person = profileSchema.parse({ name: "Dana", createdAt: 1, updatedAt: 1 });
const viewing = { fileId: "a", titleId: "t", watchKey: "main", startedAt: 5, completed: true };

interface Library {
  settings?: Partial<SharedSettings>;
  titles?: Record<string, Title>;
  files?: Record<string, VideoFile>;
  items?: Record<string, ProfileItem>;
  history?: Record<string, object>;
  answers?: Record<string, string>;
  ignored?: object;
}

function save(library: Library): Backup {
  const builder = new BackupBuilder();
  builder.settings({ ...library.settings });
  builder.ignored(library.ignored);
  for (const [id, one] of Object.entries(library.titles ?? {})) builder.record("titles", id, one);
  for (const [id, one] of Object.entries(library.files ?? {})) builder.record("files", id, one);
  builder.discs({
    discs: { d: "[1]" },
    answers: library.answers ?? {},
    purchases: { "yt:a": "[1]", "yt:b": "[2]" },
  });
  builder.profile("p", person);
  for (const kind of ["items", "history"] as const)
    for (const [id, one] of Object.entries(library[kind] ?? {}))
      builder.profileRecord("p", kind, id, one);
  return readBackup(builder.finish("1.2.3", 77));
}

/** The library as the app sees it, with the entries that went through the index. */
function now(library: Library, backup: Backup): CurrentLibrary {
  const titles = new Map(Object.entries(library.titles ?? {}));
  const files = new Map(Object.entries(library.files ?? {}));
  const entries = {
    titles: new Map([...titles].map(([id, one]) => [id, unpackTitle(packTitle(one))])),
    files: new Map([...files].map(([id, one]) => [id, unpackFile(packFile(one))])),
  };
  const wanted = recordsToCompare(backup, entries);
  return {
    ...entries,
    ignored: ignoredMarksSchema.parse(library.ignored ?? {}),
    roots: new Set(),
    settings: sharedSettingsSchema.parse(library.settings ?? {}),
    discs: new Map([["d", "[2]"]]),
    answers: new Map(Object.entries(library.answers ?? {})),
    purchases: new Map([["yt:a", "[3]"]]),
    profiles: new Map([
      [
        "p",
        {
          profile: person,
          items: new Map(Object.entries(library.items ?? {})),
          history: new Set(Object.keys(library.history ?? {})),
        },
      ],
    ]),
    compared: {
      files: new Map(wanted.files.map((id) => [id, files.get(id)!])),
      titles: new Map(wanted.titles.map((id) => [id, titles.get(id)!])),
    },
  };
}

const plan = (before: Library, after: Library, undo = false) => {
  const backup = save(before);
  return planRestore(backup, now(after, backup), { undo }, 99);
};
const sizes = (found: ReturnType<typeof plan>) => ({
  titles: [...found.titles.keys()],
  files: [...found.files.keys()],
  items: found.items.map(({ key }) => key),
  history: found.history.map(({ id }) => id),
  removed: found.removedTitles,
});
const NOTHING = { titles: [], files: [], items: [], history: [], removed: [] };

test("keys and the PIN never get into the file, nor a setting that it does not know", () => {
  const builder = new BackupBuilder();
  builder.settings({
    tmdbKey: "SECRET-1",
    youtubeKey: "SECRET-2",
    editingPin: { salt: "a".repeat(32), hash: "b".repeat(64), rounds: 5 },
    newPassword: "SECRET-3",
    watchedThreshold: 0.7,
  });
  const text = builder.finish("1");
  expect(text).not.toMatch(/SECRET|aaaa|bbbb|editingPin|tmdbKey/);
  expect(readBackup(text).settings.watchedThreshold).toBe(0.7);
});

test("a large library is the same after a backup, and needs no change", () => {
  const { titles, files, episodes } = sampleLibrary(2000);
  const builder = new BackupBuilder();
  for (const [id, one] of titles) builder.record("titles", id, one);
  for (const [id, one] of files) builder.record("files", id, one);
  for (const [id, one] of episodes) builder.record("episodes", id, one);
  const backup = readBackup(builder.finish("1"));
  expect(backup.damaged).toBe(0);
  expect(backup.titles).toEqual(titles);
  expect(backup.files).toEqual(files);
  expect(backup.episodes).toEqual(episodes);
  const same = now(
    { titles: Object.fromEntries(titles), files: Object.fromEntries(files) },
    backup,
  );
  expect(sizes(planRestore(backup, same, { undo: true }))).toEqual(NOTHING);
  const empty = planRestore(backup, now({}, backup), { undo: false });
  expect([empty.titles.size, empty.files.size]).toEqual([titles.size, files.size]);
});

test("refuses other files, and those of a newer version", () => {
  const problem = (text: string) => {
    try {
      readBackup(text);
    } catch (error) {
      return (error as BackupError).problem;
    }
    return null;
  };
  expect(problem("no")).toBe("not-a-backup");
  expect(problem("{}")).toBe("not-a-backup");
  const good = JSON.parse(new BackupBuilder().finish("1")) as object;
  expect(problem(JSON.stringify(good))).toBeNull();
  expect(problem(JSON.stringify({ ...good, version: 2 }))).toBe("newer");
  expect(problem(JSON.stringify({ ...good, formatVersion: 99 }))).toBe("newer");
  expect(problem(JSON.stringify({ ...good, files: 3 }))).toBe("not-a-backup");
});

test("leaves out damaged records, and what would end up in another place", () => {
  const builder = new BackupBuilder();
  builder.record("titles", "bad", { name: 3 });
  expect(builder.damaged).toBe(1);
  const text = JSON.parse(builder.finish("1")) as { titles: object; files: object };
  text.titles = { "a/b/c": title(), "..": title(), broken: {}, good: title() };
  text.files = { a: file(link("broken")) };
  const backup = readBackup(JSON.stringify(text));
  expect([...backup.titles.keys()]).toEqual(["good"]);
  expect(backup.damaged).toBe(3);
  // Its title is gone, so it has to be identified again.
  expect(backup.files.get("a")).toMatchObject({ titleId: null, identifiedBy: null });
});

test("a video gets back what it was, and keeps its place on disk", () => {
  const before = { titles: { t: title() }, files: { a: file(link("t")) } };
  const moved = file({ ...link("wrong"), path: "new/b.mkv", hasThumbnail: true });
  const after = { titles: { t: title(), wrong: title({ name: "Wrong" }) }, files: { a: moved } };
  const found = plan(before, after);
  expect(sizes(found)).toEqual({ ...NOTHING, files: ["a"], removed: ["wrong"] });
  expect(found.counts).toMatchObject({ changedFiles: 1, addedFiles: 0 });
  const entry = restoredEntry(found.files.get("a")!, unpackFile(packFile(moved)))!;
  expect(entry).toMatchObject({ titleId: "t", path: "new/b.mkv", hasThumbnail: true });
  expect(unpackFile(packFileEntry(entry))).toEqual(
    unpackFile(packFile({ ...moved, ...link("t") } as VideoFile)),
  );
});

test("a correction by hand comes back, also when only the index cannot tell", () => {
  const before = {
    titles: { t: title({ userFields: ["youtube"], youtube: { listId: "PL1" } }) },
    files: { a: file(link("t", { identifiedBy: "user" })) },
  };
  const after = {
    titles: { t: title({ youtube: { listId: "PL1" } }) },
    files: { a: file(link("t")) },
  };
  expect(sizes(plan(before, after))).toEqual({ ...NOTHING, titles: ["t"], files: ["a"] });
  expect(sizes(plan(before, before))).toEqual(NOTHING);
});

test("newer facts about a title are kept, and a changed name is not", () => {
  const old = { titles: { t: title() } };
  const fresh = title({ overview: "More", genres: ["Drama"], minimumAge: 13, updatedAt: 9 });
  expect(sizes(plan(old, { titles: { t: fresh } }))).toEqual(NOTHING);
  expect(sizes(plan(old, { titles: { t: title({ name: "Other" }) } })).titles).toEqual(["t"]);
});

test("what was identified since stays, unless the person wants to undo it", () => {
  const before = { files: { a: file(), b: file({ path: "b.mkv" }) } };
  const after = {
    titles: { n: title(), marked: title(), onDisc: title() },
    files: {
      a: file(link("n")),
      b: file(link("marked")),
      c: file({ ...link("onDisc"), path: "c.mkv" }),
    },
    items: { title_marked: item({ favoriteAt: 3 }) },
  };
  const kept = plan(before, after);
  expect(sizes(kept)).toEqual(NOTHING);
  expect(kept.counts.identifiedSince).toBe(2);
  const undone = plan(before, after, true);
  // A video that was added since is not touched, and a title that somebody marked stays.
  expect(sizes(undone)).toEqual({ ...NOTHING, files: ["a", "b"], removed: ["n"] });
  expect(undone.files.get("a")!.link).toMatchObject({ titleId: null, type: null });
});

test("a title without videos that was there before is not removed", () => {
  const after = { titles: { wished: title() } };
  expect(sizes(plan({ titles: {} }, after, true)).removed).toEqual([]);
  const answered = {
    titles: { n: title() },
    files: { a: file(link("n")) },
    answers: { d: '["title:n"]' },
  };
  expect(sizes(plan({ files: { a: file() } }, answered, true)).removed).toEqual([]);
});

test("marks are only added, and nothing that was watched since is lost", () => {
  const stop = { fileId: "a", seconds: 60, durationSeconds: null, at: 5 };
  const before = {
    items: {
      title_t: item({ favoriteAt: 1, rating: 8, watched: { s1e1: 1, s1e2: 2 }, stopped: { s1e3: stop } }),
      title_same: item({ watched: { main: 1 } }),
      title_emptied: item(),
    },
    history: { one: viewing, two: viewing },
  }; // prettier-ignore
  const after = {
    items: {
      title_t: item({ wishlistAt: 4, rating: 5, watched: { s1e2: 9, s1e4: 9 } }),
      title_same: item({ favoriteAt: 7, watched: { main: 8 } }),
    },
    history: { two: viewing, three: viewing },
  };
  const found = plan(before, after);
  expect(sizes(found)).toEqual({ ...NOTHING, items: ["title_t"], history: ["one"] });
  expect(found.items[0]!.change).toEqual({
    favoriteAt: 1,
    watched: { s1e1: 1 },
    stopped: { s1e3: stop },
  });
});

test("ignored videos, discs and settings", () => {
  const folder = { rootId: "r", path: "Raw" };
  const other = { rootId: "r", path: "Other" };
  const before = {
    ignored: { files: { a: true, b: true }, folders: [folder], kept: { x: "t", y: "t" }, dismissed: { t: true, u: true } }, // prettier-ignore
    answers: { d: "[5]", e: "[6]" },
    settings: {
      ratingCountry: "IL",
      watchedThreshold: 0.85,
      idleMinutes: 0,
      webSeriesCheckedAt: 5,
      knownLanguages: ["en", "fr"],
    },
    titles: { t: title() },
  };
  const after = {
    ignored: {
      files: { b: true, c: true },
      folders: [other],
      kept: { y: "t" },
      dismissed: { u: true },
    },
    answers: { d: "[7]", e: "[6]" },
    settings: { ratingCountry: "US", webSeriesCheckedAt: null, tmdbKey: "k" },
    titles: { t: title() },
  };
  const found = plan(before, after);
  expect(found.ignored).toEqual({ files: { a: true }, folders: [other, folder], kept: { x: "t" }, dismissed: { t: true } }); // prettier-ignore
  expect([...found.answers]).toEqual([["d", "[5]"]]);
  // What the app itself found on a disc since is at least as good.
  expect([...found.discs]).toEqual([]);
  expect([...found.purchases]).toEqual([["yt:b", "[2]"]]);
  expect(found.settings).toEqual({
    ratingCountry: "IL",
    ratingCountryChangedAt: 99,
    knownLanguages: ["en", "fr"],
    idleMinutes: 0,
  });
  // An empty library needs no second look at titles that were looked through.
  expect(plan(before, {}).settings).toMatchObject({
    webSeriesCheckedAt: 5,
    ratingCountryChangedAt: 0,
  });
});

test("the animal of a profile comes back too", () => {
  const backup = save({});
  backup.profiles.get("p")!.profile.animal = "fox";
  const { profiles } = planRestore(backup, now({}, backup), { undo: false }, 99);
  expect(profiles.get("p")).toMatchObject({ name: "Dana", animal: "fox" });
});

test("the categories that a profile hides come back too", () => {
  const backup = save({});
  backup.profiles.get("p")!.profile.hiddenCategories = ["discs"];
  const { profiles } = planRestore(backup, now({}, backup), { undo: false }, 99);
  expect(profiles.get("p")).toMatchObject({ name: "Dana", hiddenCategories: ["discs"] });
});

test("the first page of a profile comes back too", () => {
  const backup = save({});
  backup.profiles.get("p")!.profile.firstPage = "last";
  const { profiles } = planRestore(backup, now({}, backup), { undo: false }, 99);
  expect(profiles.get("p")).toMatchObject({ name: "Dana", firstPage: "last" });
});
