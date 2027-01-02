// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const pc = vi.hoisted(() => ({ touchedAt: 0, playsVideo: false, isPlaying: false }));
vi.mock("../src/playback.ts", () => ({ isPlaying: () => pc.isPlaying }));
vi.mock("../src/platform.ts", () => ({
  can: () => true,
  native: {
    isUnused: (seconds: number) =>
      Promise.resolve(!pc.playsVideo && Date.now() - pc.touchedAt >= seconds * 1000),
  },
}));
const { endScreenSaver, startScreenSaver, useScreenSaver, useScreenSaverStart } =
  await import("../src/screen-saver.ts");
const { useIdleLogOut } = await import("../src/log-out.ts");
const { markUse } = await import("../src/idle.ts");

const MINUTE = 60_000;
const wait = (minutes: number) => act(() => vi.advanceTimersByTimeAsync(minutes * MINUTE));
const open = (minutes = 60) =>
  renderHook(
    (now) => {
      useScreenSaverStart(now);
      return useScreenSaver();
    },
    { initialProps: minutes },
  );
const isOn = () => view!.result.current;

let view: ReturnType<typeof open> | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(pc, { touchedAt: Date.now(), playsVideo: false, isPlaying: false });
  markUse();
});
afterEach(() => {
  view?.unmount();
  endScreenSaver();
  vi.useRealTimers();
});

test("it starts after the time without use, and a touch anywhere on the PC starts the time again", async () => {
  view = open();
  await wait(40);
  // Just after a look.
  await vi.advanceTimersByTimeAsync(10);
  pc.touchedAt = Date.now();
  await wait(59);
  expect(isOn()).toBe(false);
  await wait(2);
  expect(isOn()).toBe(true);
});

test("a video is use, also in another program, and the time starts when it ends", async () => {
  view = open();
  for (const video of ["playsVideo", "isPlaying"] as const) {
    pc[video] = true;
    await wait(180);
    pc[video] = false;
    await wait(59);
    expect(isOn(), video).toBe(false);
  }
  await wait(2);
  expect(isOn()).toBe(true);
});

test("the time in the settings counts, and 0 means never", async () => {
  view = open(0);
  await wait(1000);
  expect(isOn()).toBe(false);
  view.rerender(5);
  await wait(4);
  expect(isOn()).toBe(false);
  await wait(2);
  expect(isOn()).toBe(true);
});

test("what ends it does nothing else, and logging out goes on below it", async () => {
  const logOut = vi.fn();
  const idle = renderHook((minutes: number | null) => useIdleLogOut(minutes, logOut), {
    initialProps: 120 as number | null,
  });
  const heard = vi.fn();
  window.addEventListener("keydown", heard);
  const press = () => {
    const event = new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true });
    act(() => void document.body.dispatchEvent(event));
    return event;
  };
  view = open();
  await wait(61);
  expect(isOn()).toBe(true);
  expect(logOut).not.toHaveBeenCalled();
  await wait(59);
  expect(logOut).toHaveBeenCalledOnce();
  // Nobody is chosen now, and the page changes.
  idle.rerender(null);
  act(() => void window.dispatchEvent(new Event("hashchange")));
  expect(isOn()).toBe(true);

  expect(press().defaultPrevented).toBe(true);
  expect(isOn()).toBe(false);
  expect(heard).not.toHaveBeenCalled();
  expect(press().defaultPrevented).toBe(false);
  expect(heard).toHaveBeenCalledOnce();

  for (const use of ["pointerdown", "wheel", "touchmove"]) {
    act(startScreenSaver);
    act(() => void window.dispatchEvent(new Event(use)));
    expect(isOn(), use).toBe(false);
  }
  window.removeEventListener("keydown", heard);
  idle.unmount();
});
