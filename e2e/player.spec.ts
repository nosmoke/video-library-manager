import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PLAYERS } from "../apps/ui/src/players.ts";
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
  stoppedSeconds: number | null;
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

test("MPC starts where a video was stopped, and says where it was closed", async () => {
  const play = async (start: number | null) => {
    const file = video("resume.avi");
    const id = await call<number>("play_video", { folder, file, player: mpc, start });
    const ended = call<Report>("playback_report", { id });
    await wait(9000);
    closeMpc();
    const report = await ended;
    await call("playback_saved", { id });
    return report;
  };
  const report = await play(17);
  expect(report.stoppedSeconds).toBeGreaterThan(17);
  expect(report.stoppedSeconds).toBeLessThan(28);
  expect(report.playedSeconds).toBeLessThan(11);
  // The beginning, also when MPC remembers the place itself.
  expect((await play(0)).stoppedSeconds).toBeLessThan(12);
});

test("MPC closes by itself at the end with its default options", async () => {
  const player = { ...mpc, arguments: PLAYERS.mpc.options };
  const report = await playDisc(video("whole.avi"), player);
  expect(report.openSeconds).toBeGreaterThan(SECONDS - 5);
  expect(report.furthestSeconds).toBeGreaterThan(SECONDS * 0.85);
});

/** Unpacks a tiny disc. It has a trailer of 5 seconds, and goes on to a movie of 30 seconds. */
function disc(name: "dvd" | "dvd-image" | "blu-ray", ...path: string[]): string {
  const place = join(folder, ...path);
  mkdirSync(place, { recursive: true });
  copyFileSync(new URL(`./discs/${name}.tar.gz`, import.meta.url), join(place, "disc.tar.gz"));
  execFileSync("tar", ["-xzf", "disc.tar.gz"], { cwd: place });
  return place;
}

async function playDisc(file: string, player: object, close?: () => Promise<void>) {
  const id = await call<number>("play_video", { folder, file, player });
  const ended = call<Report>("playback_report", { id });
  await close?.();
  const report = await ended;
  await call("playback_saved", { id });
  return report;
}

const closeAfter = (ms: number) => () => wait(ms).then(closeMpc);

const DISC_FOLDER = ["Discs", "It's 100% #1, é סרט"];

test("MPC plays a DVD folder, and the movie on it is measured", async () => {
  const place = disc("dvd", ...DISC_FOLDER, "DVD");
  const report = await playDisc(join(place, "VIDEO_TS"), mpc, closeAfter(22_000));
  // Further than the trailer is long.
  expect(report.furthestSeconds).toBeGreaterThan(6);
  expect(report.furthestSeconds).toBeLessThan(25);
  // The scan knows it better.
  expect(report.durationSeconds).toBeNull();
});

test("MPC plays an image of a DVD, and lets go of it", async () => {
  const image = join(disc("dvd-image", ...DISC_FOLDER, "Image"), "dvd.iso");
  const report = await playDisc(image, mpc, closeAfter(24_000));
  expect(report.furthestSeconds).toBeGreaterThan(6);
  expect(report.furthestSeconds).toBeLessThan(27);
  // Windows refuses this while the image is open as a drive.
  await expect(async () => rmSync(image)).toPass({ timeout: 10_000 });
});

test("MPC plays the movie of a Blu-ray folder", async () => {
  const place = disc("blu-ray", ...DISC_FOLDER, "Blu-ray");
  const report = await playDisc(join(place, "BDMV"), mpc, closeAfter(14_000));
  expect(report.durationSeconds).toBeCloseTo(SECONDS, -1);
  expect(report.furthestSeconds).toBeGreaterThan(3);
});

test.describe("VLC", () => {
  /** Asks VLC to close, as a person would, or else ends it. */
  const closeVlc = (...how: string[]) => {
    try {
      execFileSync("taskkill", [...how, "/IM", "vlc.exe"], { stdio: "ignore" });
    } catch {
      // None was open.
    }
  };
  const vlc = (...more: string[]) => ({
    preset: "vlc",
    path: "",
    arguments: ["--no-qt-privacy-ask", ...more],
  });
  test.afterEach(() => closeVlc("/F"));

  test("closes by itself at the end with its default options", async () => {
    const report = await playDisc(video("vlc.avi"), vlc(...PLAYERS.vlc.options));
    expect(report.openSeconds).toBeGreaterThan(SECONDS - 5);
  });

  test("plays a DVD folder to its end", async () => {
    const place = disc("dvd", ...DISC_FOLDER, "DVD in VLC");
    const report = await playDisc(join(place, "VIDEO_TS"), vlc("--play-and-exit"));
    // It would close at once, or never, if it could not open the disc.
    expect(report.openSeconds).toBeGreaterThan(SECONDS - 2);
  });

  test("plays an image of a DVD to its end", async () => {
    const image = join(disc("dvd-image", ...DISC_FOLDER, "Image in VLC"), "dvd.iso");
    const report = await playDisc(image, vlc("--play-and-exit"));
    expect(report.openSeconds).toBeGreaterThan(SECONDS - 2);
  });

  test("plays a Blu-ray folder", async () => {
    const place = disc("blu-ray", ...DISC_FOLDER, "Blu-ray in VLC");
    const log = join(folder, "vlc.log");
    const player = vlc("--file-logging", "--log-verbose=2", `--logfile=${log}`);
    // A Blu-ray goes on until it is closed, so VLC's own log tells what it played.
    const report = await playDisc(join(place, "BDMV"), player, async () => {
      // It says this when the movie follows the trailer.
      await expect
        .poll(() => (existsSync(log) ? readFileSync(log, "utf8") : ""), { timeout: 40_000 })
        .toContain("Reusing ES");
      closeVlc();
    });
    expect(report.openSeconds).toBeGreaterThan(4);
  });
});

test("a problem is explained by its cause", async () => {
  const problem = (args: object) =>
    call("play_video", { folder, player: mpc, ...args }).then(
      () => "played",
      (error: unknown) => /"code":"([\w-]+)"/.exec(String(error))?.[1],
    );
  expect(await problem({ file: join(folder, "missing.avi") })).toBe("file-missing");
  expect(await problem({ file: join(folder, "VIDEO_TS") })).toBe("file-missing");
  const broken = join(folder, "broken.iso");
  writeFileSync(broken, "no image");
  expect(await problem({ file: broken })).toBe("image-failed");
  const gone = "Z:\\gone";
  expect(await problem({ folder: gone, file: `${gone}\\a.avi` })).toBe("folder-unreachable");
  const player = { preset: "custom", path: "C:\\missing.exe", arguments: [] };
  expect(await problem({ file: video("a.avi"), player })).toBe("player-missing");
});
