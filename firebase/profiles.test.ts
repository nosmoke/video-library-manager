import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  changeWatched,
  libraryPath,
  profileSchema,
  targetKey,
  type ProfileItems,
  type ViewableFile,
} from "@vlm/core";
import {
  collection,
  doc,
  getDocs,
  memoryLocalCache,
  memoryLruGarbageCollector,
  serverTimestamp,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { renderRules } from "../scripts/render-rules.ts";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
});
vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const profiles = await import("../apps/ui/src/profiles.ts");

const UID = "owner-id";
let env: RulesTestEnvironment;
/** Each stands for one device, with a cache of its own. */
let device: () => Firestore;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    // Tests of other files clear their own database.
    projectId: "demo-vlm-profiles",
    firestore: {
      rules: renderRules(readFileSync("firebase/firestore.rules", "utf8"), "owner@example.com"),
    },
  });
  device = () =>
    env
      .authenticatedContext(UID, {
        email: "owner@example.com",
        email_verified: true,
        firebase: { sign_in_provider: "google.com" },
      })
      .firestore({
        localCache: memoryLocalCache({ garbageCollector: memoryLruGarbageCollector() }),
      } as never) as unknown as Firestore;
});
beforeEach(async () => {
  storage.clear();
  await env.clearFirestore();
});
afterAll(() => env.cleanup());

const file = (more: Partial<ViewableFile> = {}): ViewableFile => ({
  id: "f",
  titleId: "t",
  type: "movie",
  role: "main",
  season: null,
  episode: null,
  episodeEnd: null,
  ...more,
});
const profile = (db: Firestore, profileId = "p") => ({ db, uid: UID, profileId });
/** Marks one file by hand, as the buttons do. */
const setFileWatched = (
  ref: ReturnType<typeof profile>,
  items: ProfileItems,
  one: ViewableFile,
  watched: boolean,
  others: ViewableFile[] = [],
) => {
  const files = [one, ...others].map((each) => ({
    ...each,
    path: `${each.id}.mkv`,
    addedAt: 0,
    missing: false,
  }));
  const times = new Map([[one.id, watched ? Date.now() : null]]);
  return profiles.saveWatched([
    { profile: ref, change: changeWatched(items, files, times), byHand: [one] },
  ]);
};
const failed = (error: unknown) => {
  throw error;
};

/** Follows the marks, and counts the records that came from the server. */
function follow(db: Firestore, profileId = "p") {
  let items: ProfileItems | null = null;
  const stop = profiles.followItems(profile(db, profileId), (all) => (items = all), failed);
  return {
    stop,
    get: () => items,
    has: (check: (items: ProfileItems) => boolean) =>
      vi.waitFor(() => expect(items !== null && check(items)).toBe(true), 5000),
  };
}
const readsSoFar = () => {
  const { days } = JSON.parse(storage.get("vlm.usage") ?? '{"days":{}}') as {
    days: Record<string, { reads: number }>;
  };
  return Object.values(days).reduce((sum, day) => sum + day.reads, 0);
};

test("two devices starting at once make one first profile", async () => {
  const [a, b] = [device(), device()];
  await Promise.all([
    profiles.createFirstProfile({ db: a, uid: UID }, "Ann"),
    profiles.createFirstProfile({ db: b, uid: UID }, "Ann"),
  ]);
  const saved = await getDocs(collection(a, libraryPath(UID, "profiles")));
  expect(saved.docs.map((record) => record.get("name") as unknown)).toEqual(["Ann"]);
});

test("whoever watches together gets the same viewing, place and marks", async () => {
  const db = device();
  const both = [profile(db, "ann"), profile(db, "ben")] as const;
  const stopped = {
    openSeconds: 900,
    handedOver: false,
    playedSeconds: 800,
    furthestSeconds: 850,
    stoppedSeconds: 850,
    durationSeconds: 6000,
  };
  const place = { seconds: 850, durationSeconds: 6000 };
  const viewing = profiles.startViewing(both, file(), "pc");
  await viewing.saved;
  await profiles.endViewing(both, viewing.id, file(), stopped, false, place);

  const [ann, ben] = [follow(db, "ann"), follow(db, "ben")];
  for (const one of [ann, ben])
    await one.has((items) => items.get("title_t")?.stopped["f:f"]?.seconds === 850);
  expect(ben.get()!.get("title_t")!.stopped).toEqual(ann.get()!.get("title_t")!.stopped);
  const histories = await Promise.all(both.map((one) => profiles.readHistory(one)));
  expect(histories[0]!.entries).toMatchObject([{ watchedSeconds: 800, completed: false }]);
  expect(histories[1]!.entries).toEqual(histories[0]!.entries);

  await profiles.endViewing(both, viewing.id, file(), stopped, true);
  for (const one of [ann, ben])
    await one.has((items) => items.get("title_t")?.watched.main !== undefined);
  // By this time, marks that were made together are known.
  expect(ben.get()!.get("title_t")!.watched).toEqual(ann.get()!.get("title_t")!.watched);
  expect(ben.get()!.get("title_t")!.stopped).toEqual({});
  ann.stop();
  ben.stop();
});

test("the first time of an episode stays when it is watched again", async () => {
  const db = device();
  const one = (episode: number) => file({ id: `e${episode}`, type: "episode", season: 1, episode });
  const report = {
    openSeconds: 900, handedOver: false, playedSeconds: 900, furthestSeconds: 900, stoppedSeconds: null, durationSeconds: 900,
  }; // prettier-ignore
  const watch = async (episode: number, first: Record<string, number | null>) => {
    const viewing = profiles.startViewing([profile(db)], one(episode), "pc");
    await viewing.saved;
    await profiles.endViewing([profile(db)], viewing.id, one(episode), report, true, null, [first]);
  };
  await watch(1, {});
  await watch(1, { s1e1: 5 });
  // One that is new changes nothing for the others.
  await watch(2, {});
  await profiles.setEpisodeMarks(profile(db), "title_t", "favoriteEpisodes", { s1e1: 7 });
  await profiles.setEpisodeMarks(profile(db), "title_t", "favoriteEpisodes", { s1e2: 8 });
  await profiles.setEpisodeMarks(profile(db), "title_t", "favoriteEpisodes", { s1e1: null });
  const items = follow(db);
  await items.has((all) => all.get("title_t")?.favoriteEpisodes.s1e2 === 8);
  const item = items.get()!.get("title_t")!;
  expect(item).toMatchObject({ firstWatched: { s1e1: 5 }, favoriteEpisodes: { s1e2: 8 } });
  expect(Object.keys(item.watched).toSorted()).toEqual(["f:e1", "f:e2", "s1e1", "s1e2"]);
  expect(Object.keys(item.favoriteEpisodes)).toEqual(["s1e2"]);
  items.stop();
});

test("profiles stay separate", async () => {
  const db = device();
  await profiles.setMark(profile(db, "ann"), "title_t", "favoriteAt", true);
  await setFileWatched(profile(db, "ann"), new Map(), file(), true);
  await profiles.setMark(profile(db, "ben"), "title_t", "wishlistAt", true);

  const [ann, ben] = [follow(db, "ann"), follow(db, "ben")];
  await profiles.setThumb(profile(db, "ann"), "title_t", "down");
  await ann.has((items) => items.get("title_t")?.rating === 1);
  await ben.has((items) => items.get("title_t")?.wishlistAt !== undefined);
  expect(ann.get()!.get("title_t")!.wishlistAt).toBeNull();
  expect(ben.get()!.get("title_t")).toMatchObject({ favoriteAt: null, watched: {} });
  expect((await profiles.readHistory(profile(db, "ben"))).entries).toEqual([]);

  await profiles.deleteProfile(profile(db, "ann"));
  const left = async (name: string) =>
    (await getDocs(collection(db, libraryPath(UID, "profiles", "ann", name)))).size;
  expect(await left("items")).toBe(0);
  expect(await left("history")).toBe(0);
  await ben.has((items) => items.size === 1);
  ann.stop();
  ben.stop();
});

test("two devices can mark different episodes of one series", async () => {
  const [a, b] = [device(), device()];
  const episode = (number: number) =>
    file({ id: `f${number}`, type: "episode", season: 1, episode: number });
  await Promise.all([
    setFileWatched(profile(a), new Map(), episode(1), true),
    setFileWatched(profile(b), new Map(), episode(2), true),
  ]);
  const seen = follow(a);
  await seen.has((items) => Object.keys(items.get("title_t")?.watched ?? {}).length === 4);
  await setFileWatched(profile(b), new Map(), episode(1), false);
  await seen.has((items) => items.get("title_t")?.watched.s1e1 === undefined);
  expect(seen.get()!.get("title_t")!.watched).toHaveProperty("s1e2");
  seen.stop();
});

test("starting again reads only what has changed", async () => {
  const [here, elsewhere] = [device(), device()];
  for (let number = 0; number < 20; number++)
    await profiles.setMark(profile(elsewhere), `title_${number}`, "favoriteAt", true);
  const first = follow(here);
  await first.has((items) => items.size === 20);
  await vi.waitFor(() => expect(storage.has(`vlm.items.${UID}.p`)).toBe(true));
  first.stop();

  await profiles.setMark(profile(elsewhere), "title_7", "favoriteAt", false);
  const before = readsSoFar();
  const second = follow(here);
  await second.has((items) => items.get("title_7")?.favoriteAt === null);
  expect(second.get()!.size).toBe(20);
  expect(readsSoFar() - before).toBe(1);
  second.stop();

  // A device that lost its saved records reads all of them again.
  const third = follow(device());
  await third.has((items) => items.size === 20);
  third.stop();
});

test("a damaged record does not hide the others", async () => {
  const db = device();
  await profiles.setMark(profile(db), "title_a", "favoriteAt", true);
  await setDoc(doc(db, libraryPath(UID, "profiles", "p", "items", "title_b")), { watched: 5 });
  const seen = follow(db);
  await seen.has((items) => items.size === 1);
  seen.stop();
});

test("a viewing is in the history from its start, and marks the video when long enough", async () => {
  const db = device();
  const report = {
    openSeconds: 100,
    handedOver: false,
    playedSeconds: 90.4,
    furthestSeconds: 95,
    stoppedSeconds: 95,
    durationSeconds: 100,
  };
  const seen = follow(db);
  const viewing = profiles.startViewing([profile(db)], file(), "pc");
  await viewing.saved;
  const [started] = (await profiles.readHistory(profile(db))).entries;
  expect(started).toMatchObject({ fileId: "f", titleId: "t", watchKey: "main", completed: false });

  await profiles.endViewing([profile(db)], viewing.id, file(), report, false);
  expect(seen.get()!.size).toBe(0);
  await profiles.endViewing([profile(db)], viewing.id, file(), report, true);
  await seen.has((items) => items.get("title_t")?.watched.main !== undefined);
  const { entries } = await profiles.readHistory(profile(db));
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ completed: true, watchedSeconds: 90, deviceId: "pc" });
  seen.stop();
});

test("where a video was stopped is saved with one write, and forgotten when it is watched", async () => {
  const [here, elsewhere] = [device(), device()];
  const report = {
    openSeconds: 100,
    handedOver: false,
    playedSeconds: 90,
    furthestSeconds: 2590,
    stoppedSeconds: 2590,
    durationSeconds: 6000,
  };
  const place = { seconds: 2590, durationSeconds: 6000 };
  const seen = follow(elsewhere);
  const stopOnAnotherPc = () => seen.get()?.get("title_t")?.stopped["f:f"];
  const end = (completed: boolean, where: typeof place | null) =>
    profiles.endViewing([profile(here)], "h", file(), report, completed, where);

  await end(false, place);
  await seen.has(() => stopOnAnotherPc()?.seconds === 2590);
  expect(stopOnAnotherPc()).toMatchObject({ fileId: "f", ...place });
  // A short look changes nothing.
  await end(false, null);
  await profiles.setMark(profile(here), "title_t", "favoriteAt", true);
  await seen.has((items) => items.get("title_t")?.favoriteAt != null);
  expect(stopOnAnotherPc()).toBeDefined();
  await end(true, null);
  await seen.has(() => stopOnAnotherPc() === undefined);
  expect(seen.get()!.get("title_t")!.watched).toHaveProperty("main");

  const stop = { ...place, fileId: "f", at: Date.now() + 1000 };
  await profiles.setStop(profile(here), seen.get()!, file(), stop);
  await seen.has(() => stopOnAnotherPc() !== undefined);
  await profiles.setStop(profile(here), seen.get()!, file(), null);
  await seen.has(() => stopOnAnotherPc() === undefined);
  seen.stop();
});

test("marking by hand adds one entry, and unmarking removes only that one", async () => {
  const db = device();
  await profiles.startViewing([profile(db)], file(), "pc").saved;
  const early = targetKey({ type: "file", id: "f" });
  await setFileWatched(profile(db), new Map(), file({ titleId: null }), true);
  const seen = follow(db);
  await seen.has((items) => items.has(early));
  // The file has been identified since, so its first mark is under the file.
  await setFileWatched(profile(db), seen.get()!, file(), true);
  await setFileWatched(profile(db), seen.get()!, file(), true);
  expect((await profiles.readHistory(profile(db))).entries).toHaveLength(3);
  await seen.has((items) => items.get("title_t")?.watched.main !== undefined);

  await setFileWatched(profile(db), seen.get()!, file(), false);
  await seen.has((items) => [...items.values()].every((item) => item.watched.main === undefined));
  const { entries } = await profiles.readHistory(profile(db));
  expect(entries.filter((entry) => !entry.completed)).toHaveLength(1);
  seen.stop();
});

test("an episode without a video is in the history when it is marked alone", async () => {
  const db = device();
  const save = (times: Record<string, number | null>, isKeyByHand: boolean) =>
    profiles.saveWatched([
      { profile: profile(db), change: new Map([["title_t", times]]), isKeyByHand },
    ]);
  const inHistory = async () => (await profiles.readHistory(profile(db))).entries;
  await save({ s1e1: 5 }, true);
  await save({ s1e2: 6 }, true);
  await save({ s2e1: 7, s2e2: 7 }, false);
  expect(await inHistory()).toMatchObject([
    { titleId: "t", fileId: null, watchKey: "s1e2", startedAt: 6, watchedSeconds: null },
    { titleId: "t", fileId: null, watchKey: "s1e1", startedAt: 5, watchedSeconds: null },
  ]);
  await save({ s1e2: null }, true);
  expect((await inHistory()).map(({ watchKey }) => watchKey)).toEqual(["s1e1"]);
});

test("each copy of a movie has its own mark, place and entry in the history", async () => {
  const db = device();
  const [cut, other] = [file({ id: "cut" }), file({ id: "other" })];
  const seen = follow(db);
  const report = {
    openSeconds: 100, handedOver: false, playedSeconds: 90,
    furthestSeconds: 95, stoppedSeconds: 95, durationSeconds: 100,
  }; // prettier-ignore
  const watched = () => Object.keys(seen.get()?.get("title_t")?.watched ?? {}).toSorted();
  await profiles.endViewing([profile(db)], "h", cut, report, true);
  await seen.has(() => watched().length === 2);
  expect(watched()).toEqual(["f:cut", "main"]);
  await setFileWatched(profile(db), seen.get()!, other, true, [cut]);
  await seen.has(() => watched().length === 3);
  const place = { seconds: 2590, durationSeconds: 6000 };
  await profiles.endViewing([profile(db)], "h2", other, report, false, place);
  await seen.has((items) => items.get("title_t")?.stopped["f:other"] !== undefined);

  await setFileWatched(profile(db), seen.get()!, other, false, [cut]);
  await seen.has(() => watched().length === 2);
  expect(watched()).toEqual(["f:cut", "main"]);
  const { entries } = await profiles.readHistory(profile(db));
  expect(entries.map(({ id }) => id)).not.toContain("hand_title_t_f:other");
  seen.stop();
});

test("marks from before 0.9.12 go to the files that the history knows", async () => {
  const db = device();
  const history = (id: string, fileId: string, startedAt: number, completed = true) =>
    setDoc(doc(db, libraryPath(UID, "profiles", "p", "history", id)), {
      fileId, titleId: "t", watchKey: "main", startedAt, completed,
    }); // prettier-ignore
  await history("1", "b", 7);
  await history("2", "a", 8, false);
  const old = (target: string) =>
    setDoc(
      doc(db, libraryPath(UID, "profiles", "p", "items", target)),
      { watched: { main: 9 }, updatedAt: 1, syncedAt: serverTimestamp() },
    ); // prettier-ignore
  await old("title_t");
  await old("title_u");
  const unclear = (target: string, fileIds: string[]) => ({
    target, key: "main", at: 9, fileIds, chosen: [fileIds[0]!],
  }); // prettier-ignore
  await profiles.settleCopies(profile(db), [
    unclear("title_t", ["a", "b"]),
    unclear("title_u", ["c", "d"]),
  ]);
  const seen = follow(db);
  await seen.has((items) => items.size === 2);
  expect(seen.get()!.get("title_t")!.watched).toEqual({ main: 9, "f:b": 7 });
  expect(seen.get()!.get("title_u")!.watched).toEqual({ main: 9, "f:c": 9 });
  seen.stop();
});

test("the history is read in pages, newest first", async () => {
  const db = device();
  for (let number = 1; number <= 5; number++)
    await setDoc(doc(db, libraryPath(UID, "profiles", "p", "history", `h${number}`)), {
      fileId: null,
      titleId: "t",
      watchKey: "main",
      startedAt: number,
      completed: true,
    });
  const first = await profiles.readHistory(profile(db), null, 3);
  expect(first.entries.map((entry) => entry.startedAt)).toEqual([5, 4, 3]);
  const second = await profiles.readHistory(profile(db), first.next, 3);
  expect(second.entries.map((entry) => entry.startedAt)).toEqual([2, 1]);
  expect(second.next).toBeNull();
  await profiles.deleteHistoryEntry(profile(db), "h5");
  expect((await profiles.readHistory(profile(db), null, 1)).entries[0]!.startedAt).toBe(4);
});

test("a viewing that was removed from the history comes back as it was", async () => {
  const db = device();
  const record = {
    fileId: "f", titleId: "t", watchKey: "main", startedAt: 5, watchedSeconds: 60,
    completed: true, deviceId: "pc", fromNewerApp: "kept",
  }; // prettier-ignore
  const place = doc(db, libraryPath(UID, "profiles", "p", "history", "h"));
  await setDoc(place, record);
  const [entry] = (await profiles.readHistory(profile(db))).entries;
  await profiles.deleteHistoryEntry(profile(db), "h");
  expect((await profiles.readHistory(profile(db))).entries).toEqual([]);

  await profiles.restoreHistoryEntry(profile(db), entry!);
  const { docs } = await getDocs(collection(db, libraryPath(UID, "profiles", "p", "history")));
  expect(docs.map((one) => [one.id, one.data()])).toEqual([["h", record]]);
});

test("limits are changed in parts, by several devices", async () => {
  const [a, b] = [device(), device()].map((db) => ({ db, uid: UID }));
  const { id, saved } = profiles.createProfile(a!, { name: "Kid", color: "#5b8def" });
  await saved;
  const title = (name: string) => ({ type: "title", id: name }) as const;
  await profiles.setVisibility(a!, id, title("one"), "show");
  await profiles.setVisibility(b!, id, title("two"), "show");
  await profiles.changeLimits(b!, id, { maximumAge: 7, kidFriendly: true });
  await profiles.setVisibility(a!, id, title("one"), "hide");
  const limits = async () => {
    const { docs } = await getDocs(collection(b!.db, libraryPath(UID, "profiles")));
    return profileSchema.parse(docs[0]!.data()).limits;
  };
  expect(await limits()).toEqual({
    filter: null,
    maximumAge: 7,
    kidFriendly: true,
    alwaysShow: [title("two")],
    alwaysHide: [title("one")],
  });
  await profiles.setVisibility(b!, id, title("one"), null);
  expect((await limits())!.alwaysHide).toEqual([]);
  // A new name leaves the limits alone.
  await profiles.changeProfile(a!, id, { name: "Child" });
  expect((await limits())!.maximumAge).toBe(7);
});

test("two devices hide different categories, and neither undoes the other", async () => {
  const [a, b] = [device(), device()].map((db) => ({ db, uid: UID }));
  const { id, saved } = profiles.createProfile(a!, { name: "Kid", color: "#5b8def" });
  await saved;
  await profiles.showCategory(a!, id, "discs", false);
  await profiles.showCategory(b!, id, "shorts", false);
  await profiles.showCategory(a!, id, "shorts", true);
  await profiles.changeProfile(b!, id, { name: "Child" });
  const { docs } = await getDocs(collection(b!.db, libraryPath(UID, "profiles")));
  expect(profileSchema.parse(docs[0]!.data()).hiddenCategories).toEqual(["discs"]);
});

test("the statistics read only what is new, and notice what was removed", async () => {
  const [here, elsewhere] = [device(), device()];
  const DAY = 24 * 60 * 60_000;
  const add = (db: Firestore, id: string, startedAt: number) =>
    setDoc(doc(db, libraryPath(UID, "profiles", "p", "history", id)), {
      fileId: "f", titleId: "t", watchKey: "main", startedAt, watchedSeconds: 60, completed: false,
    }); // prettier-ignore
  const span = { from: 100 * DAY, to: 200 * DAY };
  for (let day = 98; day < 120; day++) await add(elsewhere, `d${day}`, day * DAY);
  await add(elsewhere, "later", 200 * DAY);
  expect(await profiles.firstViewing(profile(here))).toBe(98 * DAY);
  const read = async () => {
    const before = readsSoFar();
    const { entries, isCurrent } = await profiles.readViewings(profile(here), span);
    expect(isCurrent).toBe(true);
    return { found: entries.length, reads: readsSoFar() - before };
  };
  expect(await read()).toEqual({ found: 20, reads: 20 });
  // One for the count, and the last day again.
  expect(await read()).toEqual({ found: 20, reads: 3 });

  await add(elsewhere, "new", 125 * DAY);
  expect((await read()).found).toBe(21);
  expect((await read()).reads).toBeLessThanOrEqual(3);

  await profiles.deleteHistoryEntry(profile(elsewhere), "d105");
  expect((await read()).found).toBe(20);
  expect((await read()).reads).toBeLessThanOrEqual(3);
});
