import { expect, test } from "vitest";
import { playerAddress, readPlayer } from "../src/youtube-player.ts";

const heard = (event: string, info: unknown) => readPlayer(JSON.stringify({ event, info }));

test("what the player says is understood, and anything else is left alone", () => {
  expect(heard("onReady", null)).toEqual({ isReady: true, isUnavailable: false });
  expect(heard("infoDelivery", { playerState: 1, currentTime: 12.5 })).toEqual({
    isReady: false,
    state: "playing",
    seconds: 12.5,
    isUnavailable: false,
  });
  expect(heard("onStateChange", 0)).toMatchObject({ state: "ended" });
  expect(heard("onStateChange", 2)).toMatchObject({ state: "other" });
  for (const strange of [null, 5, "", "{", "null", "[]", { event: "onReady" }])
    expect(readPlayer(strange)).toBeNull();
});

test("only a video that is gone or not allowed counts as one that does not play", () => {
  for (const code of [2, 100, 101, 150])
    expect(heard("onError", code)).toMatchObject({ isUnavailable: true });
  // A fault of the player, and an app that does not say where it is.
  for (const code of [5, 153])
    expect(heard("onError", code)).toMatchObject({ isUnavailable: false });
});

test("the player starts by itself and knows whom to answer", () => {
  const url = new URL(playerAddress("abcdefghijk", "http://tauri.localhost"));
  expect(url.origin + url.pathname).toBe("https://www.youtube-nocookie.com/embed/abcdefghijk");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    autoplay: "1",
    enablejsapi: "1",
    origin: "http://tauri.localhost",
  });
});
