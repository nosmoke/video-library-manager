import {
  NO_COUNTS,
  addCounts,
  backgroundRoom,
  dailyPeriod,
  isMonthNearlyUsed,
  monthStart,
  monthlyPeriod,
  pacificDay,
  usageId,
  usageSchema,
  type Counts,
  type Usage,
} from "@vlm/core";
import { useSyncExternalStore } from "react";
import { deviceId } from "./device.ts";
import { sendUsage, watchUsage, type Firestore } from "./metered.ts";
import { can, platform } from "./platform.ts";

const KEY = "vlm.usage";
const SEND_AFTER = 5 * 60_000;
/** Other devices should not learn about a large job only when it is over. */
const SEND_AT_ONCE_FROM = 1000;

export interface UsageBackend {
  send(usage: Usage): Promise<void>;
  /** Reports the records of all devices from a Pacific day on. */
  watch(fromDay: string, changed: (records: Usage[]) => void): () => void;
}

interface Saved {
  days: Record<string, Counts>;
  /** Days with counts that the database does not have yet. */
  unsent: string[];
}

export interface UsageSnapshot {
  today: Counts;
  /** Complete only while something has asked for the month; see watchMonth. */
  month: Counts;
}

/**
 * Counts what this device uses of the free limits, shares the totals with the
 * other devices every few minutes, and adds theirs.
 */
export class UsageMeter {
  private readonly storage: Pick<Storage, "getItem" | "setItem">;
  private readonly now: () => Date;
  private readonly device: () => string;
  private readonly listeners = new Set<() => void>();
  private connection: { uid: string; backend: UsageBackend } | null = null;
  private others: Usage[] = [];
  private stopWatching = () => {};
  private monthWatchers = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsentAmount = 0;
  private snapshot: UsageSnapshot | null = null;
  private snapshotDay = "";

  constructor(
    storage: Pick<Storage, "getItem" | "setItem">,
    device: () => string,
    now: () => Date = () => new Date(),
  ) {
    this.storage = storage;
    this.device = device;
    this.now = now;
  }

  /** Read again each time, because other tabs of the website count here too. */
  private load(): Saved {
    try {
      const saved = JSON.parse(this.storage.getItem(KEY) ?? "null") as Saved | null;
      if (saved && typeof saved.days === "object" && Array.isArray(saved.unsent)) return saved;
    } catch {
      // Damaged counts start again.
    }
    return { days: {}, unsent: [] };
  }

  /** `quiet` is for the counting itself, which must not cause more of it. */
  record(change: Partial<Counts>, quiet = false): void {
    const saved = this.load();
    const day = pacificDay(this.now());
    saved.days[day] = addCounts(saved.days[day] ?? NO_COUNTS, change);
    if (!quiet && !saved.unsent.includes(day)) saved.unsent.push(day);
    for (const old of Object.keys(saved.days))
      if (old < day && !saved.unsent.includes(old)) delete saved.days[old];
    this.storage.setItem(KEY, JSON.stringify(saved));
    if (!quiet) {
      this.unsentAmount += (change.reads ?? 0) + (change.writes ?? 0) + (change.deletes ?? 0);
      this.plan();
    }
    this.changed();
  }

  connect(uid: string, backend: UsageBackend): void {
    this.disconnect();
    this.connection = { uid, backend };
    this.watch();
    if (this.load().unsent.length > 0) this.plan();
  }

  disconnect(): void {
    this.stopWatching();
    this.stopWatching = () => {};
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.connection = null;
    this.others = [];
  }

  private watch(): void {
    if (!this.connection) return;
    this.stopWatching();
    const now = this.now();
    this.stopWatching = this.connection.backend.watch(
      this.monthWatchers > 0 ? monthStart(now) : pacificDay(now),
      (records) => {
        this.others = records;
        this.changed();
      },
    );
  }

  /** Loads the whole month until the returned function is called. */
  watchMonth(): () => void {
    if (this.monthWatchers++ === 0) this.watch();
    return () => {
      if (--this.monthWatchers === 0) this.watch();
    };
  }

  private plan(): void {
    if (!this.connection) return;
    if (this.unsentAmount >= SEND_AT_ONCE_FROM) this.send();
    else this.timer ??= setTimeout(() => this.send(), SEND_AFTER);
  }

  /** Saves this device's totals in the database. */
  send(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsentAmount = 0;
    if (!this.connection) return;
    const { uid, backend } = this.connection;
    const days = this.load().unsent;
    if (days.length === 0) return;
    this.record({ writes: days.length }, true);
    const saved = this.load();
    for (const day of days) {
      const counts = addCounts(NO_COUNTS, saved.days[day] ?? NO_COUNTS);
      const usage = {
        day,
        uid,
        deviceId: this.device(),
        ...counts,
        updatedAt: this.now().getTime(),
      };
      // Firestore keeps it and sends it later when there is no connection.
      backend.send(usage).catch((error: unknown) => console.warn("Usage was not saved", error));
    }
    this.storage.setItem(KEY, JSON.stringify({ ...saved, unsent: [] }));
  }

  private sum(from: string): Counts {
    const own = this.load().days;
    const device = this.device();
    let total = Object.entries(own)
      .filter(([day]) => day >= from)
      .reduce((sum, [, counts]) => addCounts(sum, counts), { ...NO_COUNTS });
    for (const usage of this.others)
      if (usage.day >= from && !(usage.deviceId === device && own[usage.day]))
        total = addCounts(total, usage);
    return total;
  }

  get = (): UsageSnapshot => {
    const day = pacificDay(this.now());
    if (!this.snapshot || this.snapshotDay !== day) {
      this.snapshotDay = day;
      this.snapshot = { today: this.sum(day), month: this.sum(monthStart(this.now())) };
    }
    return this.snapshot;
  };

  /** What background work may still use before the reset, over all devices. */
  room(): ReturnType<typeof backgroundRoom> & { resetsAt: Date } {
    return { ...backgroundRoom(this.get().today), resetsAt: dailyPeriod(this.now()).end };
  }

  /**
   * The same for work that nobody waits for, which also leaves a part of the month's downloads. Those
   * of other devices count only while something has asked for the month.
   */
  backgroundRoom(): ReturnType<UsageMeter["room"]> & { isMonthly: boolean } {
    const isMonthly = isMonthNearlyUsed(this.get().month);
    if (!isMonthly) return { ...this.room(), isMonthly };
    const resetsAt = monthlyPeriod(this.now()).end;
    return { reads: 0, writes: 0, deletes: 0, resetsAt, isMonthly };
  }

  private changed(): void {
    this.snapshot = null;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export const usageMeter = new UsageMeter(localStorage, deviceId);

export function useUsage(): UsageSnapshot {
  return useSyncExternalStore(usageMeter.subscribe, usageMeter.get);
}

/** What this visit loaded from our own address. Files from the browser's cache count as 0. */
function siteBytes(): number {
  const entries = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ] as PerformanceResourceTiming[];
  return entries
    .filter((entry) => entry.name.startsWith(location.origin))
    .reduce((sum, entry) => sum + entry.transferSize, 0);
}

let siteCounted = false;
let needsMonth = can("scan") || can("identify");

/** Starts sharing counts for the signed-in account. */
export function startUsageMeter(db: Firestore, uid: string): void {
  if (platform === "web" && !siteCounted) {
    siteCounted = true;
    usageMeter.record({ siteBytes: siteBytes() });
  }
  // For backgroundRoom. It costs a read for each device and day of the month.
  if (needsMonth) usageMeter.watchMonth();
  needsMonth = false;
  usageMeter.connect(uid, {
    send: (usage) => sendUsage(db, usageId(usage.day, usage.deviceId), usage),
    watch: (fromDay, changed) =>
      watchUsage(db, fromDay, (records) =>
        changed(
          records.flatMap((record) => {
            const parsed = usageSchema.safeParse(record);
            return parsed.success ? [parsed.data] : [];
          }),
        ),
      ),
  });
}
