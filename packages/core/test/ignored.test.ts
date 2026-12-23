import { expect, test } from "vitest";
import {
  buildCatalog,
  fileSchema,
  ignoredFiles,
  ignoredMarksSchema,
  packFile,
  packTitle,
  titleSchema,
  unmarkedFiles,
  unpackFile,
  unpackTitle,
} from "../src/index.ts";

const file = (path: string, fields: object = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r", path, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1, ...fields,
      }),
    ),
  ); // prettier-ignore
const marks = (given: object) => ignoredMarksSchema.parse(given);

const files = new Map([
  ["raw1", file("Home/RAW/a.mov")],
  ["raw2", file("home/raw/deep/b.mov")],
  ["rawer", file("Home/Rawer/c.mov")],
  ["other", file("Home/Raw/d.mov", { rootId: "r2" })],
  ["top", file("e.mov")],
]);

test("a folder is ignored with everything below it, however it is spelled", () => {
  const found = ignoredFiles(files, marks({ folders: [{ rootId: "r", path: "Home/Raw" }] }));
  expect([...found]).toEqual(["raw1", "raw2"]);
  const all = ignoredFiles(files, marks({ folders: [{ rootId: "r", path: "" }] }));
  expect([...all]).toEqual(["raw1", "raw2", "rawer", "top"]);
  expect(ignoredFiles(files, marks({})).size).toBe(0);
});

test("a file's own mark wins over its folder", () => {
  const given = marks({
    files: { raw1: false, top: true },
    folders: [{ rootId: "r", path: "Home/Raw" }],
  });
  expect([...ignoredFiles(files, given)]).toEqual(["raw2", "top"]);
  // raw1 is shown on purpose, so only raw2 still needs a mark for when the folder is renamed.
  expect(unmarkedFiles(files, given)).toEqual(["raw2"]);
});

test("ignored files are not browsed, and neither is a title that has no others", () => {
  const title = (name: string) =>
    unpackTitle(
      packTitle(
        titleSchema.parse({ kind: "movie", name, source: "claude", createdAt: 1, updatedAt: 1 }),
      ),
    );
  const titles = new Map([
    ["junk", title("Junk")],
    ["film", title("Film")],
    ["wish", title("Wish")],
  ]);
  const owned = new Map([
    ["j", file("junk.mkv", { titleId: "junk", type: "movie" })],
    ["f1", file("film.mkv", { titleId: "film", type: "movie" })],
    ["f2", file("film copy.mkv", { titleId: "film", type: "movie" })],
    ["loose", file("loose.mkv")],
  ]);
  const catalog = buildCatalog(titles, owned, new Set(["j", "f2", "loose"]));
  expect(catalog.items.map((item) => item.name)).toEqual(["Film", "Wish"]);
  expect(catalog.filesOf.get("film")!.map(({ id }) => id)).toEqual(["f1"]);
});
