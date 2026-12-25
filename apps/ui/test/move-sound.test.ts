import { expect, test, vi } from "vitest";
import { clickSamples } from "../src/move-sound.ts";

vi.mock("../src/platform.ts", () => ({ can: () => true }));

test.each([44_100, 48_000, 192_000])("the click is short and soft at %i Hz", (rate) => {
  const samples = clickSamples(rate);
  expect(samples.length / rate).toBeCloseTo(0.03, 3);
  const loudest = Math.max(...samples.map(Math.abs));
  expect(loudest).toBeGreaterThan(0.05);
  expect(loudest).toBeLessThan(0.2);
  // Starts and ends in silence, or it would crackle.
  expect(Math.abs(samples[0]!)).toBeLessThan(0.001);
  expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.001);
});
