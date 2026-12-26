// @vitest-environment jsdom
import { NO_COUNTS, type Usage } from "@vlm/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { UsageMeter } = await import("../src/usage-meter.ts");
const { listenerCounter } = await import("../src/metered.ts");

class MemoryStorage {
  values = new Map<string, string>();
  getItem = (key: string) => this.values.get(key) ?? null;
  setItem = (key: string, value: string) => void this.values.set(key, value);
}

function setUp(storage = new MemoryStorage()) {
  const sent: Usage[] = [];
  const watched: string[] = [];
  let report: (records: Usage[]) => void = () => {};
  const meter = new UsageMeter(storage, () => "mine");
  meter.connect("u", {
    send: async (usage) => void sent.push(usage),
    watch: (from, changed) => {
      watched.push(from);
      report = changed;
      return () => {};
    },
  });
  return { meter, sent, watched, storage, report: (records: Usage[]) => report(records) };
}

const usage = (day: string, deviceId: string, counts: object): Usage => ({
  ...NO_COUNTS,
  day,
  uid: "u",
  deviceId,
  updatedAt: 1,
  ...counts,
});

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") }));
afterEach(() => void vi.useRealTimers());

test("counts are saved together after a few minutes, including that write", () => {
  const { meter, sent } = setUp();
  meter.record({ reads: 3 });
  meter.record({ writes: 2 });
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(5 * 60_000);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ day: "2026-12-23", deviceId: "mine", reads: 3, writes: 3 });
  // Saving the counts must not lead to saving them again.
  vi.advanceTimersByTime(24 * 60 * 60_000);
  expect(sent).toHaveLength(1);
});

test("a large job is reported at once", () => {
  const { meter, sent } = setUp();
  meter.record({ writes: 1000 });
  expect(sent[0]?.writes).toBe(1001);
});

test("totals add other devices and never count this one twice", () => {
  const { meter, report } = setUp();
  meter.record({ writes: 10 });
  report([
    usage("2026-12-23", "mine", { writes: 7 }),
    usage("2026-12-23", "other", { writes: 100 }),
    usage("2026-12-02", "mine", { downloadedBytes: 5 }),
    usage("2026-12-02", "other", { downloadedBytes: 50, writes: 9 }),
  ]);
  expect(meter.get().today.writes).toBe(110);
  expect(meter.get().month).toMatchObject({ writes: 119, downloadedBytes: 55 });
  expect(meter.room()).toMatchObject({
    writes: 17_890,
    resetsAt: new Date("2026-12-24T08:00:00Z"),
  });
});

test("counting starts again at the reset, and the old day is still sent", () => {
  const { meter, sent, storage } = setUp();
  vi.setSystemTime(new Date("2026-12-24T07:59:00Z"));
  meter.record({ writes: 500 });
  vi.setSystemTime(new Date("2026-12-24T08:00:00Z"));
  expect(meter.get().today.writes).toBe(0);
  meter.disconnect();

  // The app was closed before it could send them.
  const next = setUp(storage);
  vi.advanceTimersByTime(5 * 60_000);
  expect(sent).toEqual([]);
  expect(next.sent).toMatchObject([{ day: "2026-12-23", writes: 500 }]);
  expect(next.meter.get().today.writes).toBe(1);
});

test("the month is loaded only while it is shown", () => {
  const { meter, watched } = setUp();
  const stop = meter.watchMonth();
  stop();
  expect(watched).toEqual(["2026-12-23", "2026-12-01", "2026-12-23"]);
});

test("damaged counts do not stop the app", () => {
  const storage = new MemoryStorage();
  storage.setItem("vlm.usage", "{");
  const { meter } = setUp(storage);
  meter.record({ reads: 1 });
  expect(meter.get().today.reads).toBe(1);
});

test("a listener is charged again only after 30 minutes without a connection", () => {
  let now = 0;
  const count = listenerCounter(true, () => now);
  const all = vi.fn(() => []);
  const changed = vi.fn(() => []);
  const answer = (fromCache: boolean) => count(fromCache, all, changed);
  answer(true);
  expect(all).toHaveBeenCalledTimes(0);
  answer(false);
  answer(false);
  expect([all.mock.calls.length, changed.mock.calls.length]).toEqual([1, 1]);
  answer(true);
  now += 10 * 60_000;
  answer(false);
  expect(all).toHaveBeenCalledTimes(1);
  answer(true);
  now += 31 * 60_000;
  answer(false);
  expect(all).toHaveBeenCalledTimes(2);
});

test("background work leaves the last tenth of the month's downloads, until the month resets", () => {
  const { meter, report } = setUp();
  const other = (gigabytes: number) =>
    report([usage("2026-12-02", "other", { downloadedBytes: gigabytes * 2 ** 30 })]);
  meter.watchMonth();
  other(8.9);
  expect(meter.backgroundRoom()).toMatchObject({ writes: 18_000, isMonthly: false });
  other(9);
  expect(meter.backgroundRoom()).toEqual({
    reads: 0,
    writes: 0,
    deletes: 0,
    resetsAt: new Date("2027-01-01T08:00:00Z"),
    isMonthly: true,
  });
  // What a person does goes on.
  expect(meter.room().writes).toBe(18_000);
  vi.setSystemTime(new Date("2027-01-01T08:00:00Z"));
  meter.record({ reads: 1 });
  expect(meter.backgroundRoom()).toMatchObject({ writes: 18_000, isMonthly: false });
});
