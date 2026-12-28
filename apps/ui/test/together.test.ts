// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { NamedProfile } from "../src/profiles.ts";
import { TOGETHER_MS, useTogether } from "../src/together.ts";

const profiles = ["ann", "ben", "cleo"].map((id) => ({ id, name: id }) as NamedProfile);
const open = (profileId = "ann", all = profiles, uid = "u") =>
  renderHook((props) => useTogether(props.uid, props.profileId, props.all), {
    initialProps: { uid, profileId, all },
  });
const names = ({ result }: ReturnType<typeof open>) => result.current.partners.map(({ id }) => id);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

test("this device remembers who watches together, also after a restart", () => {
  const first = open();
  expect(names(first)).toEqual([]);
  act(() => first.result.current.setPartners(["ben"]));
  expect(names(first)).toEqual(["ben"]);
  expect(names(open())).toEqual(["ben"]);
  expect(names(open("ann", profiles, "another account"))).toEqual([]);
  act(() => first.result.current.setPartners([]));
  expect(names(open())).toEqual([]);
});

test("it ends for another profile, for a deleted one, and by itself", () => {
  const view = open();
  act(() => view.result.current.setPartners(["ben", "cleo"]));
  expect(names(open("ben"))).toEqual([]);
  expect(names(open("ann", profiles.slice(0, 2)))).toEqual(["ben"]);
  act(() => void vi.advanceTimersByTime(TOGETHER_MS - 60_000));
  expect(names(view)).toEqual(["ben", "cleo"]);
  act(() => void vi.advanceTimersByTime(120_000));
  expect(names(view)).toEqual([]);
  expect(names(open())).toEqual([]);
});

test("whoever is about to be chosen can bring partners along", () => {
  const view = open("ann");
  act(() => view.result.current.setPartners(["cleo"], "ben"));
  expect(names(view)).toEqual([]);
  view.rerender({ uid: "u", profileId: "ben", all: profiles });
  expect(names(view)).toEqual(["cleo"]);
});

test("damaged data means nobody", () => {
  localStorage.setItem("vlm.together.u", '{"partners":"ben"}');
  expect(names(open())).toEqual([]);
  localStorage.setItem("vlm.together.u", "{");
  expect(names(open())).toEqual([]);
});
