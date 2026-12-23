import { expect, test } from "vitest";
import {
  NO_COUNTS,
  backgroundRoom,
  dailyPeriod,
  forecast,
  monthlyPeriod,
  recordSize,
  usageLevel,
} from "../src/index.ts";

const hours = (period: { start: Date; end: Date }) =>
  (period.end.getTime() - period.start.getTime()) / 3_600_000;

test("daily limits reset at midnight Pacific time, in winter and summer", () => {
  expect(dailyPeriod(new Date("2026-12-23T10:00:00Z"))).toEqual({
    start: new Date("2026-12-23T08:00:00Z"),
    end: new Date("2026-12-24T08:00:00Z"),
  });
  expect(dailyPeriod(new Date("2026-07-01T06:59:59Z")).end).toEqual(
    new Date("2026-07-01T07:00:00Z"),
  );
  // At the exact moment of the reset, a new day has begun.
  expect(dailyPeriod(new Date("2026-07-01T07:00:00Z")).start).toEqual(
    new Date("2026-07-01T07:00:00Z"),
  );
});

test("days on which the clocks change are 23 and 25 hours long", () => {
  expect(hours(dailyPeriod(new Date("2026-03-08T20:00:00Z")))).toBe(23);
  expect(hours(dailyPeriod(new Date("2026-11-01T20:00:00Z")))).toBe(25);
});

test("monthly limits reset on the first of the month", () => {
  expect(monthlyPeriod(new Date("2026-12-31T23:00:00Z"))).toEqual({
    start: new Date("2026-12-01T08:00:00Z"),
    end: new Date("2027-01-01T08:00:00Z"),
  });
  expect(monthlyPeriod(new Date("2027-02-10T00:00:00Z")).end).toEqual(
    new Date("2027-03-01T08:00:00Z"),
  );
});

test("the forecast continues at the same pace, but not from a few minutes", () => {
  const period = dailyPeriod(new Date("2026-12-23T10:00:00Z"));
  expect(forecast(5000, period, new Date("2026-12-23T14:00:00Z"))).toBe(20_000);
  expect(forecast(5000, period, new Date("2026-12-23T08:10:00Z"))).toBeNull();
});

test("levels change at 70% and 90%", () => {
  expect([0.69, 0.7, 0.89, 0.9, 2].map(usageLevel)).toEqual([
    "ok",
    "high",
    "high",
    "critical",
    "critical",
  ]);
});

test("background work may use 80% of a day", () => {
  expect(backgroundRoom({ ...NO_COUNTS, writes: 15_000, reads: 45_000 })).toEqual({
    writes: 1000,
    reads: 0,
    deletes: 16_000,
  });
});

test("record sizes follow Google's example", () => {
  // The task from https://firebase.google.com/docs/firestore/storage-size
  const task = { type: "Personal", done: false, priority: 1, description: "Learn Cloud Firestore" };
  expect(recordSize("users/jeff/tasks/my_task_id", task)).toBe(147);
});
