import { expect, test } from "vitest";

test("fails on purpose, to show that nothing is released", () => {
  expect("released").toBe("not released");
});
