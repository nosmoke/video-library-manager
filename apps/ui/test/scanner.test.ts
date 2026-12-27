// @vitest-environment jsdom
import {
  NO_COUNTS,
  backgroundRoom,
  checkChange,
  placeKey,
  shardOf,
  shortTracks,
  unpackFile,
  type Change,
  type Content,
  type FileEntry,
  type FileFacts,
  type Hdr,
  type LibraryRoot,
  type Outcome,
} from "@vlm/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "windows");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { Scanner, markerFor, rootInMarker } = await import("../src/scanner.ts");
const { applyChange } = await import("../src/library-files.ts");

/** Some disks, a database and a scanner between them. */
class World {
  /** Folder → path → contents. A folder that is not here is offline. */
  disks: Record<string, Record<string, string>> = { "D:\\V": {} };
  markers: Record<string, string> = {};
  readOnly = false;
  unreadable: string[] = [];
  subtitles: string[] = [];
  /** Remembers files as version 0.2 did. */
  oldVersion = false;
  tracksRead: string[] = [];
  /** The sound of a video that is not in stereo. */
  sound: Record<string, { channels: number; atmos: boolean }> = {};
  hdr: Record<string, Hdr> = {};
  locked = new Set<string>();
  opened: string[] = [];

  database = new Map<string, FileEntry>();
  contents = new Map<string, Content>();
  batches: number[] = [];
  contentReads = 0;
  scanned: string[] = [];
  /** The index records that got dates. */
  dated: string[] = [];
  used = { ...NO_COUNTS };
  resetsAt = new Date("2026-12-24T08:00:00Z");
  hold: Promise<void> | null = null;
  /** What the next attempts to save end with. */
  failures: unknown[] = [];

  locations: Record<string, string> = { r: "D:\\V" };
  memory = new Map<string, { facts: Map<string, FileFacts>; saved: Map<string, Content> }>();
  storage = new Map<string, string>();
  scanner = this.start();

  start() {
    const scanner = new Scanner({
      folders: {
        listVideos: async (folder) => {
          const files = this.disk(folder);
          return {
            files: Object.entries(files)
              .filter(([path]) => !this.unreadable.some((f) => path.startsWith(`${f}/`)))
              .map(([path, text]) => ({ path, size: text.length, modifiedAt: this.time(text) })),
            subtitles: this.subtitles,
            unreadable: this.unreadable,
            unusableNames: [],
          };
        },
        inspectVideos: async (folder, paths) =>
          paths.map((path) => {
            this.opened.push(path);
            const text = this.disk(folder)[path];
            if (text === undefined || this.locked.has(path)) return { error: "in use" };
            return {
              size: text.length,
              modifiedAt: this.time(text),
              fingerprint: text,
              durationSeconds: 60,
              width: 640,
              height: 480,
              ...(this.oldVersion ? {} : { tracks: this.tracks(path) }),
            };
          }),
        readTracks: async (folder, paths) => {
          this.tracksRead.push(...paths);
          const videos = Object.keys(this.disk(folder));
          return {
            tracks: paths.map((path) => this.tracks(path)),
            reached: paths.map((path) => videos.includes(path)),
            videos,
            subtitles: this.subtitles,
          };
        },
        readMarker: async (folder) => {
          this.disk(folder);
          return this.markers[folder] ?? null;
        },
        writeMarker: async (folder, text) => {
          if (this.readOnly) throw new Error("read-only");
          this.markers[folder] = text;
        },
      },
      store: {
        load: async (uid) =>
          structuredClone(this.memory.get(uid)) ?? { facts: new Map(), saved: new Map() },
        save: async (uid, memory) => void this.memory.set(uid, structuredClone(memory)),
      },
      locations: () => this.locations,
      forget: (rootId) => void delete this.locations[rootId],
      room: () => ({ ...backgroundRoom(this.used), resetsAt: this.resetsAt }),
      storage: {
        getItem: (key) => this.storage.get(key) ?? null,
        setItem: (key, value) => void this.storage.set(key, value),
        removeItem: (key) => void this.storage.delete(key),
      },
    });
    scanner.connect({
      uid: "u",
      writer: {
        loadContents: async (ids) => {
          this.contentReads += ids.length;
          return new Map(ids.map((id) => [id, this.contents.get(id)!]));
        },
        save: async (changes, planned) => {
          await this.hold;
          if (this.failures.length > 0) throw this.failures.shift();
          this.batches.push(changes.length);
          const outcomes = new Map<string, Outcome>();
          for (const change of changes) {
            const { id } = change;
            const outcome = checkChange(change, planned.get(id), this.database.get(id));
            outcomes.set(id, outcome);
            if (outcome === "saved") this.apply(change);
          }
          this.used.writes += [...outcomes.values()].filter((one) => one === "saved").length + 1;
          scanner.setLibrary(new Map(this.database));
          return outcomes;
        },
        saveTracks: async (tracks) => {
          this.batches.push(tracks.size);
          for (const [id, found] of tracks)
            this.database.set(id, { ...this.database.get(id)!, ...shortTracks(found) });
          scanner.setLibrary(new Map(this.database));
        },
        saveListed: async (shard, listed) => {
          this.dated.push(shard);
          for (const [id, facts] of listed)
            this.database.set(id, { ...this.database.get(id)!, ...facts });
          this.used.writes += 1;
          scanner.setLibrary(new Map(this.database));
        },
        remove: async (ids) => {
          for (const id of ids) this.database.delete(id);
          this.used.deletes += ids.length;
          scanner.setLibrary(new Map(this.database));
        },
        markScanned: async (ids) => void (this.scanned = ids),
      },
    });
    scanner.setLibrary(new Map(this.database));
    return scanner;
  }

  private disk(folder: string) {
    const files = this.disks[folder];
    if (!files) throw new Error("The drive is offline");
    return files;
  }
  private tracks = (path: string) =>
    path.endsWith(".mpg")
      ? null
      : {
          audio: [{ language: "eng", codec: "AAC", channels: 2, title: null, ...this.sound[path] }],
          subtitles: [],
          hdr: this.hdr[path] ?? null,
        };
  /** Another content also has another time. */
  private time = (text: string) => [...text].reduce((sum, c) => sum + c.charCodeAt(0), 0);

  private apply(change: Change) {
    this.database.set(change.id, applyChange(change, this.database.get(change.id), 1000)!.entry);
    if (change.kind !== "missing") this.contents.set(change.id, change.facts);
  }

  identify() {
    for (const [id, file] of this.database) this.database.set(id, { ...file, titleId: "t" });
    this.scanner.setLibrary(new Map(this.database));
  }

  async scan() {
    await this.scanner.scan();
    const status = this.scanner.get();
    return status.state === "idle" ? status.result : null;
  }
  /** Path → present or missing. */
  get files() {
    return Object.fromEntries(
      [...this.database.values()]
        .map((file) => [file.path, file.missing ? "missing" : "present"])
        .toSorted(),
    );
  }
}

let world: World;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  world = new World();
});
afterEach(() => void vi.useRealTimers());

test("a first scan adds everything and marks the folder", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "סרטים/ב.mkv": "yy" };
  expect(await world.scan()).toMatchObject({ added: 2, missing: 0, problems: [] });
  expect(world.files).toEqual({ "a.mkv": "present", "סרטים/ב.mkv": "present" });
  expect(rootInMarker(world.markers["D:\\V"]!)).toBe("r");
  expect(world.scanned).toEqual(["r"]);
});

test("a second scan opens nothing and writes no files, also after a restart", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  await world.scan();
  world.opened = [];
  world.scanner = world.start();
  await world.scan();
  expect([world.opened, world.batches, world.contentReads]).toEqual([[], [1], 0]);
});

test("changes, moves and deletions reach the database", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mkv": "yy", "c.mkv": "zzz" };
  await world.scan();
  const id = [...world.database].find(([, file]) => file.path === "b.mkv")![0];
  world.disks["D:\\V"] = { "a.mkv": "better", "New/b.mkv": "yy", "d.mkv": "d" };
  expect(await world.scan()).toMatchObject({ added: 1, moved: 1, replaced: 1, missing: 1 });
  expect(world.database.get(id)?.path).toBe("New/b.mkv");
  expect(world.files["c.mkv"]).toBe("missing");
});

test("music comes in only with surround sound, and nothing is saved about the rest", async () => {
  world.disks["D:\\V"] = { "atmos.m4a": "a", "surround.m4a": "bb", "stereo.m4a": "ccc" };
  world.sound["atmos.m4a"] = { channels: 6, atmos: true };
  world.sound["surround.m4a"] = { channels: 6, atmos: false };
  // Belongs to the video of that name, and not to the music.
  world.disks["D:\\V"]["stereo.mkv"] = "dddd";
  world.subtitles = ["English.srt"];
  expect(await world.scan()).toMatchObject({ added: 3, problems: [] });
  expect(world.files).toEqual({
    "atmos.m4a": "present",
    "stereo.mkv": "present",
    "surround.m4a": "present",
  });
  const video = [...world.database.values()].find(({ path }) => path === "stereo.mkv")!;
  expect(video.subtitles).toEqual(["en+"]);

  // Remembered, so that no file is opened or saved again.
  world.opened = [];
  world.batches = [];
  world.scanner = world.start();
  expect(await world.scan()).toMatchObject({ added: 0, missing: 0 });
  expect([world.opened, world.batches]).toEqual([[], []]);

  // One that is in use may still be the same.
  world.disks["D:\\V"]["atmos.m4a"] = "being written";
  world.locked.add("atmos.m4a");
  expect(await world.scan()).toMatchObject({ missing: 0 });
});

test("an offline drive changes nothing, and other folders are still scanned", async () => {
  world.locations = { r: "D:\\V", s: "E:\\V" };
  world.disks = { "D:\\V": { "a.mkv": "x" }, "E:\\V": { "b.mkv": "y" } };
  await world.scan();
  world.disks = { "E:\\V": { "b.mkv": "y", "c.mkv": "z" } };
  const result = await world.scan();
  expect(result).toMatchObject({ added: 1, missing: 0 });
  expect(result!.problems).toEqual([{ rootId: "r", path: null, reason: "The drive is offline" }]);
  expect(world.scanned).toEqual(["s"]);

  // Back again, and nothing has to be opened a second time.
  world.disks["D:\\V"] = { "a.mkv": "x" };
  world.opened = [];
  expect(await world.scan()).toMatchObject({ added: 0, returned: 0, problems: [] });
  expect(world.opened).toEqual([]);
});

test("another disk with the same drive letter changes nothing", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  await world.scan();
  world.disks["D:\\V"] = { "holiday.mp4": "h" };
  world.markers["D:\\V"] = markerFor("someone-else");
  expect((await world.scan())!.problems).toHaveLength(1);

  delete world.markers["D:\\V"];
  expect((await world.scan())!.problems).toHaveLength(1);
  expect(world.files).toEqual({ "a.mkv": "present" });
  expect(world.markers).toEqual({});
});

test("a PC that may not write in the folder scans it all the same", async () => {
  world.readOnly = true;
  world.disks["D:\\V"] = { "a.mkv": "x" };
  expect(await world.scan()).toMatchObject({ added: 1, problems: [] });
});

test("a locked subfolder and a file in use are reported and not treated as deleted", async () => {
  world.disks["D:\\V"] = { "Locked/a.mkv": "x", "b.mkv": "y" };
  await world.scan();
  world.unreadable = ["Locked"];
  world.disks["D:\\V"]!["b.mkv"] = "being written";
  world.locked.add("b.mkv");
  const result = await world.scan();
  expect(result).toMatchObject({ missing: 0, replaced: 0 });
  expect(result!.problems.map(({ path }) => path)).toEqual(["Locked", "b.mkv"]);
  world.locked.clear();
  expect(await world.scan()).toMatchObject({ replaced: 1 });
});

test("a PC without a memory recognises the library without reading its records", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mkv": "yy" };
  await world.scan();
  world.memory.clear();
  world.batches = [];
  await world.scan();
  expect([world.contentReads, world.batches]).toEqual([0, []]);

  // It has to look up only what moved.
  world.memory.clear();
  world.disks["D:\\V"] = { "a.mkv": "x", "New/b.mkv": "yy" };
  expect(await world.scan()).toMatchObject({ added: 0, moved: 1, missing: 0 });
  expect(world.contentReads).toBe(1);
});

test("a scan pauses at 90% of the daily writes and continues after the reset", async () => {
  const names = Array.from({ length: 1000 }, (_, n) => `${n}.mkv`);
  world.disks["D:\\V"] = Object.fromEntries(names.map((name, n) => [name, `content ${n}`]));
  world.used.writes = 17_500;
  await world.scan();
  const status = world.scanner.get();
  expect(status).toMatchObject({ state: "paused" });
  expect(world.used.writes).toBeLessThanOrEqual(18_000);
  expect(world.used.writes).toBeGreaterThan(17_900);
  const savedFirst = world.database.size;
  expect(status).toMatchObject({ left: 1000 - savedFirst });
  world.opened = [];

  // The app is closed in between.
  world.scanner.connect(null);
  world.scanner = world.start();
  expect(world.scanner.get()).toMatchObject({ state: "paused", left: null });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(world.database.size).toBe(savedFirst);

  world.used.writes = 0;
  vi.setSystemTime(new Date("2026-12-24T08:09:00Z"));
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() => expect(world.scanner.get().state).toBe("idle"));
  expect(world.database.size).toBe(1000);
  expect(world.opened).toEqual([]);
});

test("a scan goes first while it runs or is paused, but not when it fails, stops or hangs", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  expect(world.scanner.goesFirst()).toBe(false);
  world.used.writes = 18_000;
  await world.scan();
  expect(world.scanner.get().state).toBe("paused");
  expect(world.scanner.goesFirst()).toBe(true);
  world.scanner.stop();
  expect(world.scanner.goesFirst()).toBe(false);

  // A folder that is away does not hold up anything.
  world.used.writes = 0;
  world.locations["away"] = "E:\\V";
  expect((await world.scan())!.problems).toHaveLength(1);
  expect(world.scanner.goesFirst()).toBe(false);

  world.disks["D:\\V"]!["b.mkv"] = "y";
  world.failures = [new Error("broken")];
  await world.scan();
  expect(world.scanner.get().state).toBe("failed");
  expect(world.scanner.goesFirst()).toBe(false);

  world.memory.get = () => new Promise(() => {}) as never;
  void world.scanner.scan();
  expect(world.scanner.goesFirst()).toBe(true);
  await vi.advanceTimersByTimeAsync(16 * 60_000);
  expect(world.scanner.goesFirst()).toBe(false);
});

test("a scan that was cut off when the app closed goes on when it opens again", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  world.hold = new Promise(() => {});
  void world.scanner.scan();
  await vi.waitFor(() => expect(world.scanner.get().state).toBe("saving"));
  world.scanner.connect(null);
  world.hold = null;
  world.scanner = world.start();
  await vi.waitFor(() => expect(world.files).toEqual({ "a.mkv": "present" }));
  await vi.waitFor(() => expect(world.scanner.goesFirst()).toBe(false));
});

test("a scan says when the server does not answer, and can be stopped", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  world.hold = new Promise(() => {});
  const scan = world.scanner.scan();
  await vi.waitFor(() => expect(world.scanner.get().state).toBe("saving"));
  await vi.advanceTimersByTimeAsync(31_000);
  expect(world.scanner.get()).toMatchObject({ state: "saving", stalled: true });
  world.scanner.stop();
  await scan;
  expect(world.scanner.get().state).toBe("idle");
  expect(world.storage.size).toBe(0);
});

test("new videos are saved with their audio tracks and subtitles", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mpg": "yy" };
  world.subtitles = ["a.he.srt"];
  await world.scan();
  const tracks = () =>
    Object.fromEntries(
      [...world.database.values()].map(({ path, audio, subtitles }) => [path, [audio, subtitles]]),
    );
  expect(tracks()).toEqual({ "a.mkv": [["en 2.0"], ["he+"]], "b.mpg": [null, null] });
  expect(world.tracksRead).toEqual([]);

  // A subtitle file comes or goes, and the videos stay the same.
  world.subtitles = ["a.en.srt", "b.fr.srt"];
  world.identify();
  world.opened = [];
  expect(await world.scan()).toMatchObject({ tracks: 2, added: 0 });
  expect(tracks()).toEqual({ "a.mkv": [["en 2.0"], ["en+"]], "b.mpg": [null, ["fr+"]] });
  expect([...world.database.values()].map(({ titleId }) => titleId)).toEqual(["t", "t"]);
  expect(world.opened).toEqual([]);
  world.tracksRead = [];
  expect(await world.scan()).toMatchObject({ tracks: 0 });
  expect(world.tracksRead).toEqual([]);
});

test("a scan adds the dates and sizes of files that an older version left out, once", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mkv": "yy", "c.mkv": "zzz" };
  await world.scan();
  const listed = () =>
    [...world.database.values()].map(({ modifiedAt, size }) => [modifiedAt, size]);
  const expected = listed();
  expect(expected.flat()).not.toContain(null);
  expect(world.dated).toEqual([]);

  // Between 0.9.33 and 0.9.35, the index had the dates and not the sizes.
  const [first] = world.database.keys();
  for (const [id, file] of world.database)
    world.database.set(id, { ...file, size: null, ...(id === first && { modifiedAt: null }) });
  world.scanner.setLibrary(new Map(world.database));
  world.opened = [];
  // Without room, the scan still ends, and a later one does it.
  world.used.writes = 20_000;
  expect(await world.scan()).toMatchObject({ added: 0, problems: [] });
  expect(world.dated).toEqual([]);
  world.used.writes = 0;
  expect(await world.scan()).toMatchObject({ added: 0, problems: [] });
  expect(listed()).toEqual(expected);
  expect(world.opened).toEqual([]);
  expect(world.dated.length).toBe(new Set([...world.database.keys()].map(shardOf)).size);

  world.dated = [];
  await world.scan();
  expect(world.dated).toEqual([]);
});

test("videos from an older version get their tracks after they are identified", async () => {
  world.oldVersion = true;
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mpg": "yy" };
  await world.scan();
  // Until then, identification saves them together with the title.
  expect(await world.scan()).toMatchObject({ tracks: 0 });
  world.identify();
  expect(await world.scan()).toMatchObject({ tracks: 1 });
  expect(world.tracksRead.toSorted()).toEqual(["a.mkv", "b.mpg"]);
  // The format that cannot be read is not tried in each scan.
  expect(await world.scan()).toMatchObject({ tracks: 0 });
  expect(world.tracksRead).toHaveLength(2);
});

test("videos that an older version read are looked at once more for Dolby Atmos", async () => {
  const surround = { channels: 6, atmos: false };
  world.sound = { "a.mkv": surround, "b.Atmos.mkv": surround, "c.mkv": surround };
  world.disks["D:\\V"] = { "a.mkv": "x", "b.Atmos.mkv": "yy", "c.mkv": "zzz", "stereo.mkv": "w" };
  await world.scan();
  for (const facts of world.memory.get("u")!.facts.values()) delete facts.atmosRead;
  world.sound["a.mkv"] = world.sound["b.Atmos.mkv"] = { channels: 6, atmos: true };

  // Nothing is looked at while there is no room.
  world.used.writes = 20_000;
  await world.scan();
  expect(world.scanner.get()).toMatchObject({ state: "paused", left: 3 });
  expect(world.tracksRead).toEqual([]);

  world.used.writes = 0;
  world.batches = [];
  expect(await world.scan()).toMatchObject({ tracks: 2 });
  expect(world.tracksRead[0]).toBe("b.Atmos.mkv");
  expect(world.tracksRead.toSorted()).toEqual(["a.mkv", "b.Atmos.mkv", "c.mkv"]);
  // Only those that have it are written.
  expect(world.batches).toEqual([2]);
  const audio = [...world.database.values()].map((one) => [one.path, one.audio?.[0]]);
  expect(Object.fromEntries(audio)).toEqual({
    "a.mkv": "en 5.1 Atmos",
    "b.Atmos.mkv": "en 5.1 Atmos",
    "c.mkv": "en 5.1",
    "stereo.mkv": "en 2.0",
  });
  world.tracksRead = [];
  await world.scan();
  expect(world.tracksRead).toEqual([]);
});

test("videos that an older version read are looked at once more for HDR", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mkv": "yy", "c.HDR.mkv": "zzz", "old.mkv": "w" };
  await world.scan();
  for (const facts of world.memory.get("u")!.facts.values()) delete facts.hdrRead;
  for (const [id, file] of world.database)
    world.database.set(id, { ...file, height: file.path === "old.mkv" ? 480 : 1080 });
  world.scanner.setLibrary(new Map(world.database));
  world.hdr = { "a.mkv": "dolby-vision", "c.HDR.mkv": "hdr", "old.mkv": "hdr" };
  world.batches = [];

  expect(await world.scan()).toMatchObject({ tracks: 2 });
  // A video in SD is not opened, and only those that have it are written.
  expect(world.tracksRead[0]).toBe("c.HDR.mkv");
  expect(world.tracksRead.toSorted()).toEqual(["a.mkv", "b.mkv", "c.HDR.mkv"]);
  expect(world.batches).toEqual([2]);
  const found = [...world.database.values()].map(({ path, hdr }) => [path, hdr]);
  expect(Object.fromEntries(found)).toEqual({
    "a.mkv": "dolby-vision",
    "b.mkv": null,
    "c.HDR.mkv": "hdr",
    "old.mkv": null,
  });
  world.tracksRead = [];
  await world.scan();
  expect(world.tracksRead).toEqual([]);
});

test("the separate files of a disc become one video", async () => {
  world.disks["D:\\V"] = {
    "a.mkv": "x",
    "Up/VIDEO_TS/VTS_01_1.VOB": "one",
    "Up/VIDEO_TS/VTS_01_2.VOB": "two",
    "Gone/VIDEO_TS/VTS_01_1.VOB": "three",
    "Blu/BDMV/STREAM/00001.m2ts": "four",
  };
  await world.scan();
  // A newer version lists the discs instead.
  world.disks["D:\\V"] = { "a.mkv": "x", "Up/VIDEO_TS": "onetwo", "Blu/BDMV": "four" };
  const result = await world.scan();
  expect(result).toMatchObject({ added: 2, joined: 3, missing: 1, moved: 0, replaced: 0 });
  expect(world.files).toEqual({
    "a.mkv": "present",
    "Up/VIDEO_TS": "present",
    "Blu/BDMV": "present",
    "Gone/VIDEO_TS/VTS_01_1.VOB": "missing",
  });
  expect(world.contentReads).toBe(0);
  expect(await world.scan()).toMatchObject({ added: 0, joined: 0, missing: 0 });
});

test("the files of a disc stay in the library until the disc itself is saved", async () => {
  world.disks["D:\\V"] = { "Up/VIDEO_TS/VTS_01_1.VOB": "one" };
  world.readOnly = true;
  await world.scan();
  world.disks["D:\\V"] = { "Up/VIDEO_TS": "one" };
  world.locked.add("Up/VIDEO_TS");
  expect(await world.scan()).toMatchObject({ added: 0, joined: 0, missing: 0 });
  expect(world.files).toEqual({ "Up/VIDEO_TS/VTS_01_1.VOB": "present" });

  // Today's limit allows no more deletes, so the next scan does it.
  world.locked.clear();
  world.used.deletes = 20_000;
  expect(await world.scan()).toMatchObject({ added: 1, joined: 0, missing: 0 });
  world.used.deletes = 0;
  expect(await world.scan()).toMatchObject({ added: 0, joined: 1, missing: 0 });
  expect(world.files).toEqual({ "Up/VIDEO_TS": "present" });
});

/** Another PC with its own memory and drive letter, but the same database. */
function secondPc(first: World, location: string) {
  const other = new World();
  other.disks = { [location]: first.disks["D:\\V"]! };
  other.locations = { r: location };
  other.database = first.database;
  other.contents = first.contents;
  other.readOnly = true;
  other.scanner = other.start();
  return other;
}

test("a second PC with another drive letter finds nothing new", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "New/b.mkv": "yy" };
  await world.scan();
  const other = secondPc(world, "M:");
  expect(await other.scan()).toMatchObject({ added: 0, moved: 0, missing: 0, problems: [] });
  expect([other.batches, other.contentReads]).toEqual([[], 0]);
});

test("two PCs that scan at once save each video once", async () => {
  const names = Array.from({ length: 1000 }, (_, n) => `${n}.mkv`);
  world.disks["D:\\V"] = Object.fromEntries(names.map((name, n) => [name, `content ${n}`]));
  const other = secondPc(world, "\\\\PC\\V");
  const [one, two] = await Promise.all([world.scan(), other.scan()]);
  expect(one!.added + two!.added).toBe(1000);
  expect(world.database.size).toBe(1000);
  expect(world.used.writes + other.used.writes).toBeLessThan(1020);
});

test("what another PC did during the scan is not undone", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x", "b.mkv": "yy" };
  await world.scan();
  const id = (path: string) => [...world.database].find(([, file]) => file.path === path)![0];
  const [a, b] = [id("a.mkv"), id("b.mkv")];
  world.disks["D:\\V"] = { "New/a.mkv": "x", "New/b.mkv": "yy" };
  let release = () => {};
  world.hold = new Promise((resolve) => (release = resolve));
  const scan = world.scan();
  await vi.waitFor(() => expect(world.scanner.get().state).toBe("saving"));
  // Identified, and moved once more, after this PC listed the folder.
  world.database.set(a, { ...world.database.get(a)!, titleId: "t" });
  world.database.set(b, { ...world.database.get(b)!, path: "Newer/b.mkv" });
  release();
  expect(await scan).toMatchObject({ moved: 1 });
  expect(world.database.get(a)).toMatchObject({ titleId: "t", path: "New/a.mkv" });
  expect(world.database.get(b)?.path).toBe("Newer/b.mkv");
});

test("a lost connection holds a scan up and does not end it", async () => {
  world.disks["D:\\V"] = { "a.mkv": "x" };
  world.failures = ["unavailable", "resource-exhausted"].map((code) =>
    Object.assign(new Error(code), { code }),
  );
  const scan = world.scan();
  await vi.waitFor(() => expect(world.scanner.get()).toMatchObject({ stalled: true }));
  await vi.advanceTimersByTimeAsync(41_000);
  expect(await scan).toMatchObject({ added: 1 });

  world.disks["D:\\V"]!["b.mkv"] = "yy";
  world.failures = [Object.assign(new Error("no"), { code: "permission-denied" })];
  await world.scan();
  expect(world.scanner.get()).toEqual({ state: "failed", message: "no" });
});

test("a folder that another PC removes is left alone", async () => {
  const root = (removing: boolean): LibraryRoot => ({
    name: "V",
    createdAt: 1,
    updatedAt: 1,
    lastScanAt: null,
    removing,
  });
  world.disks["D:\\V"] = { "a.mkv": "x" };
  world.scanner.setRoots(new Map([["r", root(true)]]));
  expect((await world.scan())!.problems).toHaveLength(1);
  expect(world.locations).toEqual({ r: "D:\\V" });

  world.scanner.setRoots(new Map());
  expect((await world.scan())!.problems).toHaveLength(1);
  expect(world.locations).toEqual({});
  expect([world.database.size, world.scanned]).toEqual([0, []]);

  // One that was added a moment ago is not in the list yet either.
  world.locations = { r: "D:\\V" };
  world.scanner.expectRoot("r");
  expect(await world.scan()).toMatchObject({ added: 1, problems: [] });
});

test("videos that are not saved because their folder has left the library are reported", async () => {
  for (let i = 0; i < 500; i++) world.disks["D:\\V"]![`${i}.mkv`] = `content ${i}`;
  let release = () => {};
  world.hold = new Promise((resolve) => (release = resolve));
  const scan = world.scan();
  await vi.waitFor(() => expect(world.scanner.get().state).toBe("saving"));
  world.scanner.setRoots(new Map());
  release();
  const reason = "It was taken out of the library, so this PC no longer scans it.";
  expect(await scan).toMatchObject({
    added: 400,
    problems: [{ rootId: "r", path: null, reason }],
  });
});

test("two scans never run at once", async () => {
  const [first, second] = await Promise.all([world.scanner.scan(), world.scanner.scan()]);
  expect([first, second]).toEqual([true, false]);
});

test("others learn when a scan has finished", async () => {
  const heard = vi.fn();
  world.scanner.onFinished(heard);
  await world.scan();
  expect(heard).toHaveBeenCalledOnce();
});

test("a folder's files can be taken out of the library", async () => {
  world.locations = { r: "D:\\V", s: "E:\\V" };
  world.disks = { "D:\\V": { "a.mkv": "x" }, "E:\\V": { "b.mkv": "y" } };
  await world.scan();
  expect(await world.scanner.removeFiles("r")).toBe(true);
  expect(world.files).toEqual({ "b.mkv": "present" });
  world.used.deletes = 18_000;
  expect(await world.scanner.removeFiles("s")).toBe(false);
  expect(world.scanner.get()).toMatchObject({ state: "failed" });
});

test("a rescan keeps what identification and the person decided", () => {
  const before = {
    ...unpackFile(JSON.stringify(["r", "a.mkv", 1, "title", 0, null, 1, 2, null, 60, 480, 6])),
    label: "Pilot",
  };
  const facts = {
    size: 1,
    modifiedAt: 1,
    fingerprint: "x",
    durationSeconds: null,
    width: null,
    height: null,
  };
  const change = { kind: "updated", id: "i", rootId: "r", path: "b.mkv", facts } as const;
  const how = { moved: true, returned: false };
  const moved = applyChange({ ...change, ...how, replaced: false }, before, 9)!;
  expect(moved.entry).toEqual({ ...before, path: "b.mkv", modifiedAt: 1, size: 1 });
  expect(moved.record).not.toHaveProperty("durationSeconds");
  expect(moved.record).not.toHaveProperty("titleId");
  // Another video in the same place has another running time.
  const replaced = applyChange({ ...change, ...how, replaced: true }, before, 9)!;
  expect(replaced.record).toMatchObject({ durationSeconds: null });
  expect(replaced.entry).toMatchObject({ titleId: "title", durationSeconds: null });
});

test("only our own marker files count", () => {
  expect(rootInMarker(markerFor("r"))).toBe("r");
  for (const text of [null, "", "{", '{"app":"other","rootId":"r"}'])
    expect(rootInMarker(text)).toBeNull();
  expect(placeKey("r", "A.mkv")).toBe("r/a.mkv");
});
