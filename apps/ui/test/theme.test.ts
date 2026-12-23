import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { fromOklch, mainHue, soften } from "../src/colors.ts";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

/** A color of the interface as red, green and blue from 0 to 1, on a page of this hue. */
function color(name: string, theme: "light" | "dark", hue: number): number[] {
  const value = new RegExp(`--${name}: ([^;]+);`).exec(css)?.[1] ?? "";
  const [light, dark = light] = value.match(/#[0-9a-f]{6}|oklch\([\d. ]+(var\(--hue\))?\)/g) ?? [];
  const shown = theme === "light" ? light! : dark!;
  if (shown.startsWith("#"))
    return [1, 3, 5].map((at) => parseInt(shown.slice(at, at + 2), 16) / 255);
  const [lightness, chroma] = shown.match(/[\d.]+/g)!.map(Number);
  return fromOklch([lightness!, chroma!, hue]);
}
/** The contrast of WCAG, from 1 to 21. */
function contrast(a: number[], b: number[]): number {
  const [dim, bright] = [a, b]
    .map((parts) => {
      const [red, green, blue] = parts.map((part) =>
        part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
    })
    .toSorted((x, y) => x - y);
  return (bright! + 0.05) / (dim! + 0.05);
}

/** Posters can give a page any hue. */
const HUES = Array.from({ length: 24 }, (_, i) => i * 15);

test.each(["light", "dark"] as const)("text is easy to read in the %s theme", (theme) => {
  for (const hue of HUES) {
    const compare = (text: string, behind: string) =>
      expect(
        contrast(color(text, theme, hue), color(behind, theme, hue)),
        `${text} on ${behind}, hue ${hue}`,
      );
    for (const text of ["text", "quiet", "link", "danger-text"])
      for (const behind of ["ground", "panel"]) compare(text, behind).toBeGreaterThan(4.5);
    compare("text", "line").toBeGreaterThan(4.5);
    compare("link", "tint").toBeGreaterThan(4.5);
    compare("on-accent", "accent").toBeGreaterThan(4.5);
    compare("on-hero", "hero").toBeGreaterThan(4.5);
    for (const mark of ["danger", "meter"]) compare(mark, "panel").toBeGreaterThan(3);
  }
});

/** A picture of 96 by 48 in stripes of these colors. */
function picture(...colors: number[][]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(96 * 48 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const across = (i / 4) % 96;
    pixels.set([...colors[Math.floor((across / 96) * colors.length)]!, 255], i);
  }
  return pixels;
}

test("white text is easy to read on any poster", () => {
  const strong = [0, 255].flatMap((r) => [0, 255].flatMap((g) => [0, 255].map((b) => [r, g, b])));
  for (const colors of [...strong.map((each) => [each]), strong]) {
    const pixels = picture(...colors);
    soften(pixels);
    for (let i = 0; i < pixels.length; i += 4) {
      const behind = [...pixels.subarray(i, i + 3)].map((part) => part / 255);
      if (contrast([1, 1, 1], behind) <= 4.5) expect.fail(`${colors} gives ${behind}`);
    }
  }
});

test("a page takes the main hue of its poster", () => {
  const [gray, blue, red] = [
    [120, 120, 120],
    [40, 90, 220],
    [210, 40, 30],
  ];
  const near = (hue: number | null, expected: number) =>
    expect(Math.abs(hue! - expected)).toBeLessThan(12);
  near(mainHue(picture(gray!, gray!, blue!)), 264);
  near(mainHue(picture(red!, red!, blue!)), 29);
  expect(mainHue(picture(gray!, [0, 0, 0], [255, 255, 255]))).toBeNull();
});
