/**
 * Where in a wide picture the people are. A tall window shows only a part of it, and the middle is
 * often empty.
 */

/** The size at which a picture is looked at. */
export const COLUMNS = 64;
export const LINES = 36;

/** How much there is to see in each column: edges everywhere, and skin above all. */
export function interest(pixels: Uint8ClampedArray, columns: number, lines: number): number[] {
  const light = (i: number) =>
    0.3 * pixels[i * 4]! + 0.59 * pixels[i * 4 + 1]! + 0.11 * pixels[i * 4 + 2]!;
  return Array.from({ length: columns }, (_, x) => {
    let sum = 0;
    for (let y = 1; y < lines; y++) {
      const i = y * columns + x;
      const [red, green, blue] = [pixels[i * 4]!, pixels[i * 4 + 1]!, pixels[i * 4 + 2]!];
      const edges =
        Math.abs(light(i) - light(i - columns)) + (x ? Math.abs(light(i) - light(i - 1)) : 0);
      const isSkin =
        red > 70 &&
        red > green &&
        green > blue &&
        red - blue > 25 &&
        red - blue < 130 &&
        red - green < 75;
      sum += edges + (isSkin ? 45 : 0);
    }
    return sum;
  });
}

/**
 * From 0 to 1, how far from the left the part of `width` with the most in it begins, as
 * `object-position` counts it. Parts near the middle win when there is little between them.
 */
export function bestPart(columns: number[], width: number): number {
  const wide = Math.max(1, Math.round(columns.length * Math.min(1, width)));
  const last = columns.length - wide;
  if (last === 0) return 0.5;
  let [best, most] = [last / 2, -1];
  for (let from = 0; from <= last; from++) {
    const sum = columns.slice(from, from + wide).reduce((all, each) => all + each, 0);
    const worth = sum * (1 - 0.25 * Math.abs(from / last - 0.5));
    if (worth > most) [best, most] = [from, worth];
  }
  return best / last;
}
