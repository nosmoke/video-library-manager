import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

/** A color of the interface as red, green and blue from 0 to 1. */
function color(name: string, theme: "light" | "dark"): number[] {
  const value = new RegExp(`--${name}: ([^;]+);`).exec(css)?.[1] ?? "";
  const [light, dark = light] = value.match(/#[0-9a-f]{6}/g) ?? [];
  const hex = theme === "light" ? light! : dark!;
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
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

test.each(["light", "dark"] as const)("text is easy to read in the %s theme", (theme) => {
  for (const text of ["text", "quiet", "link", "danger-text"])
    for (const behind of ["ground", "panel"])
      expect(
        contrast(color(text, theme), color(behind, theme)),
        `${text} on ${behind}`,
      ).toBeGreaterThan(4.5);
  expect(contrast(color("text", theme), color("line", theme))).toBeGreaterThan(4.5);
  expect(contrast(color("on-accent", theme), color("accent", theme))).toBeGreaterThan(4.5);
  for (const mark of ["danger", "meter"])
    expect(contrast(color(mark, theme), color("panel", theme)), mark).toBeGreaterThan(3);
});
