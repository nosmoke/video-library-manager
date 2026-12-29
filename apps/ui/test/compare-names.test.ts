import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { nameWork, type Question, type Reply } from "../src/identify/name-work.ts";

/** Answers a moment later, like the real one, which is tested in e2e/identify.spec.ts. */
const asked: Question[] = [];
let started = 0;
let isBroken = false;
class FakeWorker extends EventTarget {
  constructor() {
    super();
    started++;
  }
  terminate() {}
  postMessage(question: Question) {
    asked.push(question);
    setTimeout(() => {
      if (isBroken) return void this.dispatchEvent(new Event("error"));
      const { id, work, input } = question;
      let data: Reply;
      try {
        data = { id, result: (nameWork[work] as (...all: unknown[]) => unknown)(...input) };
      } catch (error) {
        data = { id, error: String(error) };
      }
      this.dispatchEvent(new MessageEvent("message", { data }));
    });
  }
}

beforeEach(() => {
  asked.length = 0;
  started = 0;
  isBroken = false;
  vi.resetModules();
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

const load = () => import("../src/identify/compare-names.ts");
const EPISODES = ["The Red Mill", "The Glass Barn"].map((name, i) => ({
  season: 1,
  episode: i + 1,
  name,
  airDate: null,
  overview: null,
  runtimeMinutes: null,
}));
const video = (path: string) => ({ id: path, path, season: null, episode: null });

test("names are compared beside the window, with only what that needs", async () => {
  const { placesByName, hasTitleFrom, countTitles } = await load();
  const mill = { ...video("Mills - The Red Mill.mkv"), fingerprint: "not needed" };
  const [places, isProven, counts] = await Promise.all([
    placesByName(["Mills"], EPISODES, [mill]),
    hasTitleFrom(EPISODES, ["Mills"], [mill]),
    countTitles(["Mills"], [EPISODES, []], [mill.path]),
  ]);
  expect(places.get(mill.path)).toMatchObject({ season: 1, episode: 1 });
  expect(isProven).toBe(true);
  expect(counts).toEqual([1, 0]);
  expect(asked.map(({ work }) => work)).toEqual(["placesByName", "hasTitleFrom", "countTitles"]);
  expect(JSON.stringify(asked)).not.toContain("not needed");
  expect(started).toBe(1);
});

test("a problem there reaches whoever asked, and the next question starts again", async () => {
  const { placesByName } = await load();
  await expect(placesByName(["Mills"], null as never, [])).rejects.toThrow("null");
  isBroken = true;
  const both = [placesByName([], EPISODES, []), placesByName([], EPISODES, [])];
  for (const { status } of await Promise.allSettled(both)) expect(status).toBe("rejected");
  isBroken = false;
  expect(await placesByName([], EPISODES, [])).toEqual(new Map());
  expect(started).toBe(2);
});
