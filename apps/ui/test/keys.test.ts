import { expect, test } from "vitest";
import { keyNames, matchKeys, shownKeys } from "../src/keys.ts";

const press = (key: string, code = "", modifiers: Partial<KeyboardEvent> = {}) =>
  keyNames({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

test("keys are named as they are stored", () => {
  expect(press("w", "KeyW")).toEqual(["w"]);
  expect(press("W", "KeyW", { shiftKey: true })).toEqual(["shift+w", "w"]);
  expect(press("W", "KeyW")).toEqual(["w"]); // Caps Lock
  expect(press("k", "KeyK", { ctrlKey: true })).toEqual(["ctrl+k"]);
  expect(press("?", "Slash", { shiftKey: true })).toContain("?");
  expect(press("F5", "F5")).toEqual(["f5"]);
  expect(press("Control", "ControlLeft", { ctrlKey: true })).toEqual([]);
});

test("a Hebrew layout reaches the same shortcuts", () => {
  expect(press("צ", "KeyM")).toContain("m");
  expect(press("'", "KeyW")).toContain("w"); // punctuation on a letter key
  expect(press("/", "KeyQ")[0]).toBe("q");
  expect(press(".", "Slash")).toContain("/");
  expect(press("ל", "KeyK", { ctrlKey: true })).toContain("ctrl+k");
});

test("a layout with letters elsewhere uses the letter that is typed", () => {
  expect(press("a", "KeyQ")).toEqual(["a"]);
});

test("Shift makes another shortcut of a letter, and else changes nothing", () => {
  const names = press("פ", "KeyP", { shiftKey: true });
  const bindings = new Map([["p", "resume"]]);
  expect(matchKeys(names, null, bindings)).toEqual({ found: "resume" });
  bindings.set("shift+p", "beginning");
  expect(matchKeys(names, null, bindings)).toEqual({ found: "beginning" });
  expect(matchKeys(press("p", "KeyP"), null, bindings)).toEqual({ found: "resume" });
});

test("AltGr types a character and is not Ctrl+Alt", () => {
  expect(press("@", "KeyQ", { ctrlKey: true, altKey: true })).not.toContain("ctrl+alt+@");
});

test("pairs of keys", () => {
  const bindings = new Map([
    ["g m", "movies"],
    ["m", "single"],
    ["?", "help"],
  ]);
  expect(matchKeys(["g"], null, bindings)).toEqual({ waiting: "g" });
  expect(matchKeys(["m"], "g", bindings)).toEqual({ found: "movies" });
  expect(matchKeys(["m"], null, bindings)).toEqual({ found: "single" });
  // A wrong second key counts as a new first one.
  expect(matchKeys(["?"], "g", bindings)).toEqual({ found: "help" });
  expect(matchKeys(["x"], "g", bindings)).toBeNull();
});

test("keys are drawn as on a keyboard", () => {
  expect(shownKeys("ctrl+k")).toEqual([["Ctrl", "K"]]);
  expect(shownKeys("g m")).toEqual([["G"], ["M"]]);
  expect(shownKeys("shift+p")).toEqual([["Shift", "P"]]);
  expect(shownKeys("+")).toEqual([["+"]]);
  expect(shownKeys("ctrl++")).toEqual([["Ctrl", "+"]]);
});
