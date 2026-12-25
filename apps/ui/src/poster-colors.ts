/** The main color of every poster, for sorting by it. Each device works them out once. */
import type { Item } from "@vlm/core";
import { useEffect, useMemo, useState } from "react";
import { FIRST, GRAY, mainHue } from "./colors.ts";
import { readable } from "./page-colors.ts";
import { posterAddress } from "./picture-address.ts";

const STORAGE_KEY = "vlm.posterColors";
/** By the path of the poster. */
let known: Map<string, number> | null = null;

function saved(): Map<string, number> {
  if (known) return known;
  try {
    const found: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    known = new Map(
      Object.entries(found as object).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );
  } catch {
    known = new Map();
  }
  return known;
}

function save(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(saved())));
  } catch {
    // Without room for them, they are worked out again the next time.
  }
}

const WIDTH = 20;
const HEIGHT = 30;

async function read(path: string, canvas: CanvasRenderingContext2D): Promise<number | null> {
  const image = await readable(posterAddress(path, "colors"));
  if (!image) return null;
  canvas.drawImage(image, 0, 0, WIDTH, HEIGHT);
  return mainHue(canvas.getImageData(0, 0, WIDTH, HEIGHT).data) ?? GRAY;
}

const AT_ONCE = 8;
/** The wall is put in order again after this many. */
const ROUND = 200;

/** The colors by item, and how many are still missing. Nothing happens unless `wanted`. */
export function usePosterHues(
  items: readonly Item[],
  wanted: boolean,
): { colors: ReadonlyMap<string, number>; missing: number } {
  const [round, setRound] = useState(0);
  const found = useMemo(() => {
    const colors = new Map<string, number>();
    const missing: string[] = [];
    if (wanted)
      for (const { key, posterPath } of items) {
        if (!posterPath) continue;
        const color = saved().get(posterPath);
        if (color === undefined) missing.push(posterPath);
        else if (color >= 0) colors.set(key, color < FIRST ? color + 360 : color);
      }
    return { colors, missing };
    // Each round has found more.
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps
  }, [items, wanted, round]);

  const { missing } = found;
  useEffect(() => {
    if (missing.length === 0) return;
    let gone = false;
    const canvas = Object.assign(document.createElement("canvas"), {
      width: WIDTH,
      height: HEIGHT,
    });
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    const queue = missing.slice(0, ROUND);
    const work = async () => {
      for (let path = queue.pop(); path; path = gone ? undefined : queue.pop()) {
        // -1 for one that cannot be read, so that it is not tried again and again.
        const color = await read(path, context);
        saved().set(path, color ?? -1);
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, work)).then(() => {
      if (navigator.onLine) save();
      if (!gone) setRound((before) => before + 1);
    });
    return () => {
      gone = true;
    };
  }, [missing]);
  return { colors: found.colors, missing: missing.length };
}
