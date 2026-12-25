import { NAME_REASONS, type FileEntry } from "@vlm/core";
import type { LibraryIndex } from "../library-index.ts";

export interface ReviewItem {
  key: string;
  titleId: string;
  files: [string, FileEntry][];
}

/** The episodes of one series are decided together; everything else one by one. */
export function reviewItems(library: LibraryIndex): ReviewItem[] {
  const items = new Map<string, ReviewItem>();
  for (const entry of library.files) {
    const [id, file] = entry;
    if (library.ignored.has(id)) continue;
    if (!file.needsReview || file.missing || file.titleId === null) continue;
    // The videos of a web series rarely have a number.
    const isTogether =
      file.type === "episode" &&
      (file.episode !== null || library.titles.get(file.titleId)?.isWeb === true);
    // Videos with a name of their own that differs are another question than the whole series.
    const reason = NAME_REASONS.has(file.reviewReason) ? file.reviewReason : "";
    const key = isTogether ? `series ${file.titleId} ${reason}` : id;
    const item = items.get(key);
    if (item) item.files.push(entry);
    else items.set(key, { key, titleId: file.titleId, files: [entry] });
  }
  for (const item of items.values()) item.files.sort(([, a], [, b]) => compare(a.path, b.path));
  return [...items.values()].toSorted((a, b) => compare(a.files[0]![1].path, b.files[0]![1].path));
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
