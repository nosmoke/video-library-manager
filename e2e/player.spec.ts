import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { call, startApp } from "./windows-app.ts";

/** Plays real files in a real MPC-HC, which ci.yml installs. */
startApp();
test.setTimeout(90_000);

const SECONDS = 30;

/** A plain video without sound: an uncompressed AVI of 64 × 64 at 5 frames a second. */
function sampleVideo(): Buffer {
  const [width, height, rate] = [64, 64, 5];
  const frames = SECONDS * rate;
  const frameSize = width * height * 3;
  const chunk = (id: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, "ascii");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data]);
  };
  const list = (id: string, ...parts: Buffer[]) =>
    chunk("LIST", Buffer.concat([Buffer.from(id), ...parts]));
  const numbers = (...values: number[]) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => data.writeUInt32LE(value, index * 4));
    return data;
  };
  const main = numbers(
    1_000_000 / rate,
    frameSize * rate,
    0,
    0x10,
    frames,
    0,
    1,
    frameSize,
    width,
    height,
    0,
    0,
    0,
    0,
  );
  const stream = Buffer.concat([
    Buffer.from("vidsDIB "),
    numbers(0, 0, 0, 1, rate, 0, frames, frameSize, 0xffffffff, 0, 0, width | (height << 16)),
  ]);
  const bitmap = numbers(40, width, height, 1 | (24 << 16), 0, frameSize, 0, 0, 0, 0);
  const pictures = Array.from({ length: frames }, (_, index) =>
    chunk("00db", Buffer.alloc(frameSize, index)),
  );
  const index = pictures.map((_, frame) =>
    Buffer.concat([Buffer.from("00db"), numbers(0x10, 4 + frame * (frameSize + 8), frameSize)]),
  );
  return chunk(
    "RIFF",
    Buffer.concat([
      Buffer.from("AVI "),
      list("hdrl", chunk("avih", main), list("strl", chunk("strh", stream), chunk("strf", bitmap))),
      list("movi", ...pictures),
      chunk("idx1", Buffer.concat(index)),
    ]),
  );
}

interface Report {
  openSeconds: number;
  handedOver: boolean;
  playedSeconds: number | null;
  furthestSeconds: number | null;
  durationSeconds: number | null;
}

const folder = mkdtempSync(join(tmpdir(), "vlm-"));
const mpc = { preset: "mpc", path: "", arguments: [] };

/** Asks MPC to close its windows, as a person would. */
function closeMpc(): void {
  try {
    execFileSync("taskkill", ["/IM", "mpc-hc64.exe"], { stdio: "ignore" });
  } catch {
    // None was open.
  }
}
test.afterEach(closeMpc);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test.beforeAll(async () => {
  // The very first start of MPC opens no file, seemingly until a question of its own is answered.
  const program = await call<string | null>("find_player", { preset: "mpc" });
  spawn(program!, { stdio: "ignore" });
  await wait(8000);
  closeMpc();
  await wait(1000);
});

function video(...path: string[]): string {
  const file = join(folder, ...path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, sampleVideo());
  return file;
}

const NAMES = {
  "spaces, signs and other languages": [
    "סרטים & 映画",
    "It's 100% %PATH% ^ (2020) [a;b], {file} é.avi",
  ],
  "a path of more than 260 characters": [..."abcd"]
    .map((letter) => letter.repeat(70))
    .concat("v.avi"),
  "a plain name": ["plain.avi"],
};
for (const [description, path] of Object.entries(NAMES)) {
  test(`MPC plays and reports its position: ${description}`, async () => {
    const program = await call<string | null>("find_player", { preset: "mpc" });
    expect(program && existsSync(program)).toBe(true);
    // Without /new, MPC would hand the file to this window.
    const other = spawn(program!, [video("other.avi")], { stdio: "ignore" });
    await expect.poll(() => other.pid).toBeTruthy();
    await wait(4000);

    const id = await call<number>("play_video", { folder, file: video(...path), player: mpc });
    const ended = call<Report>("playback_report", { id });
    await wait(14_000);
    closeMpc();
    const report = await ended;
    expect(report.handedOver).toBe(false);
    expect(report.openSeconds).toBeGreaterThan(8);
    expect(report.durationSeconds).toBeCloseTo(SECONDS, -1);
    expect(report.furthestSeconds).toBeGreaterThan(3);
    expect(report.furthestSeconds).toBeLessThan(20);
    await call("playback_saved", { id });
  });
}

test("a problem is explained by its cause", async () => {
  const problem = (args: object) =>
    call("play_video", { folder, player: mpc, ...args }).then(
      () => "played",
      (error: unknown) => /"code":"([\w-]+)"/.exec(String(error))?.[1],
    );
  expect(await problem({ file: join(folder, "missing.avi") })).toBe("file-missing");
  const gone = "Z:\\gone";
  expect(await problem({ folder: gone, file: `${gone}\\a.avi` })).toBe("folder-unreachable");
  const player = { preset: "custom", path: "C:\\missing.exe", arguments: [] };
  expect(await problem({ file: video("a.avi"), player })).toBe("player-missing");
});
