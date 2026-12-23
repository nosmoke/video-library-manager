/** What the Windows tests that play in a real MPC-HC share. ci.yml installs it. */
import { test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { call } from "./windows-app.ts";

/** How long the sample video runs. */
export const SECONDS = 30;

/** A plain video without sound: an uncompressed AVI of 64 × 64 at 5 frames a second. */
export function sampleVideo(): Buffer {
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

/** Asks MPC to close its windows, as a person would. */
export function closeMpc(): void {
  try {
    execFileSync("taskkill", ["/IM", "mpc-hc64.exe"], { stdio: "ignore" });
  } catch {
    // None was open.
  }
}
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Gets MPC ready for the tests of one file, and closes it after each. Goes after startApp. */
export function useMpc(): void {
  test.afterEach(closeMpc);
  test.beforeAll(async () => {
    // The very first start of MPC opens no file, seemingly until a question of its own is answered.
    const program = await call<string | null>("find_player", { preset: "mpc" });
    spawn(program!, { stdio: "ignore" });
    await wait(8000);
    closeMpc();
    await wait(1000);
  });
}
