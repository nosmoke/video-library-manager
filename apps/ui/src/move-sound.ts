/**
 * A soft click when a key moves to something else, such as the next poster. Each device remembers
 * whether it is on.
 */
import { useSyncExternalStore } from "react";
import { can } from "./platform.ts";

const KEY = "vlm.moveSound";
const listeners = new Set<() => void>();

/** Until it is chosen, only an app with its own window makes a sound. */
const isOn = (): boolean => {
  const saved = localStorage.getItem(KEY);
  return saved === null ? can("window") : saved === "on";
};

export function setMoveSound(on: boolean): void {
  localStorage.setItem(KEY, on ? "on" : "off");
  for (const listener of listeners) listener();
  if (on) play();
}

export const useMoveSound = (): boolean =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, isOn);

/** Call it only when the key moved something. A key that is held down clicks once. */
export function clickFor({ repeat }: Pick<KeyboardEvent, "repeat">): void {
  if (!repeat && isOn()) play();
}

const SECONDS = 0.03;
const LOUDNESS = 0.16;

/** Two short tones that fade at once, like a fingertip on wood. */
export function clickSamples(sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.round(sampleRate * SECONDS));
  const tone = (time: number, pitch: number, fade: number) =>
    Math.sin(2 * Math.PI * pitch * time) * Math.exp(-time / fade);
  for (let i = 0; i < samples.length; i++) {
    const time = i / sampleRate;
    const start = Math.min(1, time / 0.001);
    const end = 1 - time / SECONDS;
    samples[i] =
      LOUDNESS * start * end * (0.75 * tone(time, 950, 0.005) + 0.25 * tone(time, 2400, 0.002));
  }
  return samples;
}

/** Windows does not go to sleep while a program has the sound open, so it is closed when unused. */
const IDLE = 5_000;
/** A click that comes later than this no longer belongs to its key. */
const TOO_LATE = 250;
let sound: { context: AudioContext; click: AudioBuffer } | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

function open() {
  const context = new AudioContext({ latencyHint: "interactive" });
  const samples = clickSamples(context.sampleRate);
  const click = context.createBuffer(1, samples.length, context.sampleRate);
  click.copyToChannel(samples, 0);
  return { context, click };
}

function play(): void {
  void (async () => {
    const asked = performance.now();
    const { context, click } = (sound ??= open());
    clearTimeout(idle);
    idle = setTimeout(() => void context.suspend(), IDLE);
    if (context.state !== "running") await context.resume();
    if (performance.now() - asked > TOO_LATE) return;
    const source = new AudioBufferSourceNode(context, { buffer: click });
    source.connect(context.destination);
    source.start();
  })().catch((error: unknown) => console.warn("The click could not be played", error));
}
