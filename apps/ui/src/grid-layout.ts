/** Where the rows and headings of a grid of posters are. */
import type { Shown } from "@vlm/core";

export interface Row {
  top: number;
  height: number;
  /** The first column. Short groups share a line. */
  column: number;
  /** For a heading, how many columns wide it is. */
  span: number;
  /** A heading, or a row of items from `from` up to `to`. */
  heading: string | null;
  from: number;
  to: number;
}

const HEADING = 56;

export function layOut(
  items: Shown[],
  columns: number,
  rowHeight: number,
  groupOf: ((item: Shown) => string) | null,
): Row[] {
  const rows: Row[] = [];
  let top = 0;
  /** The next free column of the line that groups are sharing. */
  let column = 0;
  let from = 0;
  while (from < items.length) {
    let end = items.length;
    if (groupOf) {
      const heading = groupOf(items[from]!);
      end = from + 1;
      while (end < items.length && groupOf(items[end]!) === heading) end++;
      const span = Math.min(end - from, columns);
      if (column > 0 && column + span <= columns) top -= HEADING + rowHeight;
      else column = 0;
      rows.push({ top, height: HEADING, column, span, heading, from, to: from });
      top += HEADING;
    }
    const isShort = end - from <= columns;
    for (; from < end; from += columns) {
      const to = Math.min(from + columns, end);
      rows.push({ top, height: rowHeight, column, span: to - from, heading: null, from, to });
      top += rowHeight;
    }
    column = isShort ? column + rows.at(-1)!.span : 0;
    from = end;
  }
  return rows;
}
