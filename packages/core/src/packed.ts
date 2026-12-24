/** Entries of the records that hold many things in short. Not exported from the package. */
export type Value = string | number | null | string[] | number[];

/** JSON array with trailing nulls removed. Fields may only ever be appended. */
export function pack(values: Value[]): string {
  let end = values.length;
  while (end > 0 && values[end - 1] === null) end--;
  return JSON.stringify(values.slice(0, end));
}

export function unpack(packed: string): (index: number) => Value {
  const values = JSON.parse(packed) as Value[];
  if (!Array.isArray(values)) throw new Error("Not a packed entry");
  return (index) => values[index] ?? null;
}

export const text = (value: Value) => (typeof value === "string" ? value : null);
export const number = (value: Value) => (typeof value === "number" ? value : null);
export const texts = (value: Value) =>
  Array.isArray(value) ? value.filter((each) => typeof each === "string") : null;
export const numbers = (value: Value) =>
  Array.isArray(value) ? value.filter((each) => typeof each === "number") : null;

/** FNV-1a over the UTF-8 bytes of an ID, to choose the record that holds it. */
export function hashOf(id: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(id)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash;
}
