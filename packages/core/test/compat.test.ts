import { expect, test } from "vitest";
import { isNewerVersion } from "../src/index.ts";

test("versions are compared by their numbers", () => {
  expect(isNewerVersion("0.10.0", "0.9.1")).toBe(true);
  expect(isNewerVersion("1.0.0", "0.9.71")).toBe(true);
  expect(isNewerVersion("0.9.1", "0.9.1")).toBe(false);
  expect(isNewerVersion("0.9.1", "0.10.0")).toBe(false);
  expect(isNewerVersion("0.1.9", "0.2.0")).toBe(false);
});
