/** Finds the colors of a poster, and makes a soft picture of it that text can lie on. */

type Color = [red: number, green: number, blue: number];

/** Lightness from 0 to 1, chroma from 0 to about 0.3, and the hue in degrees. */
export type Oklch = [lightness: number, chroma: number, hue: number];

const toLinear = (part: number) =>
  part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
const fromLinear = (part: number) =>
  part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055;

/** From parts of 0 to 1. The numbers are those of the CSS color standard. */
export function toOklch([red, green, blue]: Color): Oklch {
  const [r, g, b] = [toLinear(red), toLinear(green), toLinear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(x, y),
    ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
  ];
}

export function fromOklch([lightness, chroma, hue]: Oklch): Color {
  const x = chroma * Math.cos((hue * Math.PI) / 180);
  const y = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const m = (lightness - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const s = (lightness - 0.0894841775 * x - 1.291485548 * y) ** 3;
  const parts = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return parts.map((part) => fromLinear(Math.min(1, Math.max(0, part)))) as Color;
}

/** Dark yellow looks like mud, so it becomes amber. The hues around it move along. */
const withoutMud = (hue: number) => {
  if (hue > 65 && hue <= 115) return 55 + (hue - 65) * 0.3;
  if (hue > 115 && hue < 150) return 70 + (hue - 115) * (80 / 35);
  return hue;
};

/** Dark enough for white text on any color, and never quite black. */
const behindText = ([lightness, chroma, hue]: Oklch): Oklch => [
  0.3 + lightness * 0.19,
  Math.min(chroma * 1.1, 0.15),
  withoutMud(hue),
];

const HUES = 24;
/** Below this much color in a whole poster, it counts as black and white. */
const LEAST_COLOR = 0.012;

/** The hue that a poster has the most of, as `soften` shows it. Null for black and white. */
export function mainHue(pixels: Uint8ClampedArray): number | null {
  const x = Array.from({ length: HUES }, () => 0);
  const y = Array.from({ length: HUES }, () => 0);
  const amounts = Array.from({ length: HUES }, () => 0);
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [, chroma, hue] = toOklch([pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255]);
    total += chroma;
    const slot = Math.floor((hue / 360) * HUES) % HUES;
    // Strong colors count for more than large pale areas.
    const amount = chroma ** 1.5;
    amounts[slot]! += amount;
    x[slot]! += amount * Math.cos((hue * Math.PI) / 180);
    y[slot]! += amount * Math.sin((hue * Math.PI) / 180);
  }
  if (total / (pixels.length / 4) < LEAST_COLOR) return null;
  const around = (values: number[], slot: number) =>
    values.at(slot - 1)! + values[slot]! + values[(slot + 1) % HUES]!;
  let best = 0;
  for (let slot = 1; slot < HUES; slot++)
    if (around(amounts, slot) > around(amounts, best)) best = slot;
  const angle = Math.atan2(around(y, best), around(x, best));
  return Math.round(withoutMud(((angle * 180) / Math.PI + 360) % 360)) % 360;
}

/** The size of the picture. It is stretched over the page, so it needs no detail. */
export const WIDTH = 96;
export const HEIGHT = 48;
const BLUR = 7;

/** Averages each line of pixels, three times over, which looks like a soft blur. */
function blur(pixels: Uint8ClampedArray): void {
  const pass = (count: number, length: number, start: number, step: number) => {
    for (let line = 0; line < count; line++) {
      for (let channel = 0; channel < 3; channel++) {
        const at = (i: number) =>
          (line * start + Math.min(length - 1, Math.max(0, i)) * step) * 4 + channel;
        const before = Array.from({ length }, (_, i) => pixels[at(i)]!);
        const value = (i: number) => before[Math.min(length - 1, Math.max(0, i))]!;
        let sum = 0;
        for (let i = -BLUR; i <= BLUR; i++) sum += value(i);
        for (let i = 0; i < length; i++) {
          pixels[at(i)] = sum / (BLUR * 2 + 1);
          sum += value(i + BLUR + 1) - value(i - BLUR);
        }
      }
    }
  };
  for (let round = 0; round < 3; round++) {
    pass(HEIGHT, WIDTH, WIDTH, 1);
    pass(WIDTH, HEIGHT, 1, WIDTH);
  }
}

/** Makes a picture of `WIDTH` by `HEIGHT` soft, and dark enough for white text. */
export function soften(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const color = fromOklch(
      behindText(toOklch([pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255])),
    );
    for (let channel = 0; channel < 3; channel++) pixels[i + channel] = color[channel]! * 255;
    pixels[i + 3] = 255;
  }
  blur(pixels);
}

/** In the order of posters by color, after all hues. Black and white posters come last. */
export const GRAY = 400;

/** Hues are a circle. The wall begins with red, so what comes before it is at the end, with pink. */
export const FIRST = 12;

export const isGray = (color: number): boolean => color >= GRAY;

const NAMES: [until: number, name: string][] = [
  [38, "Red"],
  [60, "Orange"],
  [90, "Yellow"],
  [165, "Green"],
  [215, "Teal"],
  [275, "Blue"],
  [325, "Purple"],
  [360 + FIRST, "Pink"],
];
export const colorName = (color: number): string =>
  NAMES.find(([until]) => color < until)?.[1] ?? "Gray";
