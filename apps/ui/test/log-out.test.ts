// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const player = vi.hoisted(() => ({ isPlaying: false }));
vi.mock("../src/playback.ts", () => ({ isPlaying: () => player.isPlaying }));
vi.stubGlobal("__PLATFORM__", "web");
vi.stubGlobal("__APP_VERSION__", "0.0.0");
const { useIdleLogOut } = await import("../src/log-out.ts");
const { markUse } = await import("../src/idle.ts");

const MINUTE = 60_000;
const logOut = vi.fn();
const open = (minutes: number | null = 120) =>
  renderHook((now) => useIdleLogOut(now, logOut), { initialProps: minutes });
const wait = (minutes: number) => act(() => void vi.advanceTimersByTime(minutes * MINUTE));
/** The PC sleeps: time passes, and no timer runs. */
const sleep = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE);
const press = () => {
  const event = new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event;
};

let view: ReturnType<typeof open> | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  player.isPlaying = false;
  logOut.mockReset();
  markUse();
});
afterEach(() => {
  view?.unmount();
  vi.useRealTimers();
});

test("it logs out after the time without use, and each use starts the time again", () => {
  view = open();
  wait(119);
  expect(logOut).not.toHaveBeenCalled();
  for (const use of ["keydown", "pointerdown", "wheel", "touchmove", "hashchange"]) {
    window.dispatchEvent(new Event(use));
    wait(119);
    expect(logOut, use).not.toHaveBeenCalled();
  }
  // Something that only shakes the mouse does not keep a profile open.
  window.dispatchEvent(new Event("pointermove"));
  wait(1);
  expect(logOut).toHaveBeenCalled();
});

test("a video that plays is use, and the time starts when it ends", () => {
  view = open();
  player.isPlaying = true;
  wait(300);
  player.isPlaying = false;
  wait(118);
  expect(logOut).not.toHaveBeenCalled();
  wait(2);
  expect(logOut).toHaveBeenCalled();
});

test("the time in the settings counts, and none means never", () => {
  view = open(0);
  wait(10_000);
  view.rerender(null);
  wait(10_000);
  expect(logOut).not.toHaveBeenCalled();
  markUse();
  view.rerender(15);
  wait(14);
  expect(logOut).not.toHaveBeenCalled();
  wait(1);
  expect(logOut).toHaveBeenCalled();
});

test("after sleep, the first key logs out and does nothing else", () => {
  view = open();
  const heard = vi.fn();
  window.addEventListener("keydown", heard);
  expect(press().defaultPrevented).toBe(false);
  expect(heard).toHaveBeenCalledOnce();
  sleep(121);
  expect(press().defaultPrevented).toBe(true);
  expect(heard).toHaveBeenCalledOnce();
  expect(logOut).toHaveBeenCalledOnce();
  window.removeEventListener("keydown", heard);
});

test("a hidden page checks as soon as it is seen, and so does one that is loaded again", async () => {
  view = open();
  sleep(121);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(logOut).toHaveBeenCalledOnce();
  view.unmount();

  logOut.mockReset();
  sleep(121);
  vi.resetModules();
  const again = await import("../src/log-out.ts");
  view = renderHook((now: number | null) => again.useIdleLogOut(now, logOut), {
    initialProps: 120 as number | null,
  });
  expect(logOut).toHaveBeenCalledOnce();
});
