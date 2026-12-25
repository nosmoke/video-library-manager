/**
 * The colors of a page, taken from the posters on it: a soft picture behind the top of the page,
 * and a hue for everything else. styles.css turns the hue into the colors of the interface.
 */
import type { Shown } from "@vlm/core";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { loadStill } from "./catalog.ts";
import { HEIGHT, WIDTH, mainHue, soften } from "./colors.ts";
import { useLibrary } from "./library-index.ts";
import { posterAddress } from "./picture-address.ts";
import { colorWithoutPoster, pictureOf, type Pictured } from "./poster.tsx";
import { colorBrowser } from "./theme.ts";

export interface PageColors {
  /** Null where even that gives no color, such as an all black poster. */
  hue: number | null;
  /** The address of the picture. */
  glow: string;
}

/** Null for one that does not load, or that its server does not let the page read. */
export async function readable(address: string | null): Promise<HTMLImageElement | null> {
  if (!address) return null;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = address;
  return image.decode().then(
    () => image,
    () => null,
  );
}

async function mix(items: readonly Pictured[], uid: string | null): Promise<PageColors | null> {
  const images = await Promise.all(
    items.map(
      async ({ posterPath, stillFrom, stillChangedAt }) =>
        (await readable(posterAddress(posterPath, "colors"))) ??
        (stillFrom && uid ? readable(await loadStill(uid, stillFrom, stillChangedAt)) : null),
    ),
  );
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const width = WIDTH / items.length;
  items.forEach(({ key }, i) => {
    const image = images[i];
    if (image) {
      // The upper part, where a poster has its picture.
      const height = Math.min(image.naturalHeight, image.naturalWidth);
      context.drawImage(image, 0, 0, image.naturalWidth, height, i * width, 0, width, HEIGHT);
    } else {
      const fill = context.createLinearGradient(0, 0, width, HEIGHT);
      const [from, to] = colorWithoutPoster(key);
      fill.addColorStop(0, from);
      fill.addColorStop(1, to);
      context.fillStyle = fill;
      context.fillRect(i * width, 0, width, HEIGHT);
    }
  });
  let picture = context.getImageData(0, 0, WIDTH, HEIGHT);
  let hue = mainHue(picture.data);
  if (hue === null) {
    // Black and white would make a gray page, so it gets the color of its name.
    context.globalCompositeOperation = "color";
    [context.fillStyle] = colorWithoutPoster(items[0]!.key);
    context.fillRect(0, 0, WIDTH, HEIGHT);
    picture = context.getImageData(0, 0, WIDTH, HEIGHT);
    hue = mainHue(picture.data);
  }
  soften(picture.data);
  context.putImageData(picture, 0, 0);
  return { hue, glow: `url("${canvas.toDataURL()}")` };
}

const known = new Map<string, PageColors>();
const MAX_KNOWN = 200;

const keyOf = (items: readonly Pictured[]) =>
  items
    .map((item) => `${item.key} ${item.posterPath} ${item.stillFrom} ${item.stillChangedAt}`)
    .join("|");

/** The colors of posters side by side. Null when they cannot be read. */
async function colorsOf(
  items: readonly Pictured[],
  uid: string | null,
): Promise<PageColors | null> {
  const key = keyOf(items);
  const colors = known.get(key) ?? (await mix(items, uid));
  if (!colors) return null;
  known.set(key, colors);
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
  return colors;
}

/** The colors of one title for something that lies beside others, and not for the page. */
export function useColorsOf(item: Pictured): PageColors | null {
  const { uid } = useLibrary();
  const key = keyOf([item]);
  const [found, setFound] = useState<{ key: string; colors: PageColors | null } | null>(null);
  useEffect(() => {
    if (known.has(key)) return;
    let gone = false;
    colorsOf([item], uid).then(
      (colors) => gone || setFound({ key, colors }),
      () => {},
    );
    return () => {
      gone = true;
    };
    // The key stands for the item.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [key, uid]);
  return known.get(key) ?? (found?.key === key ? found.colors : null);
}

function show(name: "--glow" | "--poster-hue" | "--page-hue", value: string | null): void {
  const { style } = document.documentElement;
  if (value === null) style.removeProperty(name);
  else style.setProperty(name, value);
}

/** The hue of a page in the menu, for everything that does not follow a poster. */
export function usePageHue(hue: number): void {
  useLayoutEffect(() => {
    show("--page-hue", String(hue));
    colorBrowser();
  }, [hue]);
}

/** Posters that share the picture behind a list. More of them turn into stripes. */
const MOST_POSTERS = 6;

/** Colors the top of a page after its first posters. `whole` gives the entire page their hue. */
export function usePosterColors(shown: readonly Shown[], whole = false): void {
  usePictureColors(
    useMemo(() => shown.slice(0, MOST_POSTERS).map(pictureOf), [shown]),
    whole,
  );
}

/** The same for something that is not in the library. */
export function usePictureColors(pictures: readonly Pictured[], whole = false): void {
  const { uid } = useLibrary();
  const items = useMemo(() => pictures.slice(0, MOST_POSTERS), [pictures]);
  const key = keyOf(items);
  useLayoutEffect(() => {
    if (items.length === 0) return;
    let gone = false;
    const apply = ({ hue, glow }: PageColors) => {
      show("--glow", glow);
      if (whole) show("--poster-hue", hue === null ? null : String(hue));
      colorBrowser();
    };
    const found = known.get(key);
    if (found) apply(found);
    else
      colorsOf(items, uid).then(
        (colors) => {
          if (colors && !gone) apply(colors);
        },
        (error: unknown) => console.warn("The colors of a poster could not be read", error),
      );
    return () => {
      gone = true;
    };
    // The key stands for the items.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [key, uid, whole]);
  // Filters change the posters without leaving the page, and should not flash.
  useLayoutEffect(
    () => () => {
      show("--glow", null);
      show("--poster-hue", null);
    },
    [],
  );
}
