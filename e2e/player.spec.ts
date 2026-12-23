import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SECONDS, closeMpc, sampleVideo, useMpc, wait } from "./mpc.ts";
import { call, startApp } from "./windows-app.ts";

/** Plays real files in a real MPC-HC, which ci.yml installs. */
startApp();
test.setTimeout(90_000);

interface Report {
  openSeconds: number;
  handedOver: boolean;
  playedSeconds: number | null;
  furthestSeconds: number | null;
  durationSeconds: number | null;
}

const folder = mkdtempSync(join(tmpdir(), "vlm-"));
const mpc = { preset: "mpc", path: "", arguments: [] };

useMpc();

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
