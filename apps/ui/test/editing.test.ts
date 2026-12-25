// @vitest-environment jsdom
import { sharedSettingsSchema } from "@vlm/core";
import { beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { ask, hashPin, isEditing, isPin, matchesPin, startEditing, stopEditing, whenEditing } =
  await import("../src/editing.ts");

beforeEach(() => {
  stopEditing();
  ask(null);
});

test("a PIN is saved only as a salted hash", async () => {
  const [one, two] = [await hashPin("2468"), await hashPin("2468")];
  expect(one.hash).not.toBe(two.hash);
  // With its quotes, because the digits can be in a random hash too.
  expect(JSON.stringify(one)).not.toContain('"2468"');
  expect(await matchesPin("2468", one)).toBe(true);
  expect(await matchesPin("2468", two)).toBe(true);
  expect(await matchesPin("2469", one)).toBe(false);
  expect(sharedSettingsSchema.parse({ editingPin: one }).editingPin).toEqual(one);
  expect(sharedSettingsSchema.parse({}).editingPin).toBeNull();
});

test("only 4 to 8 digits are a PIN", () => {
  expect(["1234", "12345678"].every(isPin)).toBe(true);
  expect(["", "123", "123456789", "12a4", "1234 "].some(isPin)).toBe(false);
});

test("a change waits until editing is on", () => {
  const change = vi.fn();
  whenEditing(change);
  expect(change).not.toHaveBeenCalled();
  startEditing();
  expect(isEditing()).toBe(true);
  whenEditing(change);
  expect(change).toHaveBeenCalledOnce();
});
