import { expect, test } from "vitest";
import {
  buildCatalog,
  fileSchema,
  foldersOf,
  foldersToAdd,
  limitLibrary,
  packFile,
  packTitle,
  profileLimitsSchema,
  searchCatalog,
  searchFolders,
  titleSchema,
  unpackFile,
  unpackTitle,
  type Target,
} from "@vlm/core";
import { sampleLibrary } from "../src/sample.ts";

const title = (more: object) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({
        kind: "movie",
        name: "X",
        source: "tmdb",
        createdAt: 1,
        updatedAt: 1,
        ...more,
      }),
    ),
  );
const file = (path: string, more: object = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r",
        path,
        size: 1,
        modifiedAt: 1,
        fingerprint: "f",
        addedAt: 1,
        updatedAt: 1,
        ...more,
      }),
    ),
  );

const library = {
  titles: new Map([
    ["family", title({ name: "Family", minimumAge: 0, genres: ["Animation"], language: "en" })],
    ["teen", title({ name: "Teen", minimumAge: 13, genres: ["Action"], language: "en" })],
    ["adult", title({ name: "Adult", minimumAge: 17, genres: ["Drama"], language: "he" })],
    ["unrated", title({ name: "Unrated", genres: ["Drama"] })],
    ["show", title({ name: "Show", kind: "series", minimumAge: 7, genres: ["Animation"] })],
    ["wished", title({ name: "Wished", minimumAge: 0 })],
  ]),
  files: new Map([
    ["f-family", file("Kids/family.mkv", { titleId: "family" })],
    ["f-teen", file("Movies/teen.mkv", { titleId: "teen" })],
    ["f-adult", file("Movies/adult.mkv", { titleId: "adult" })],
    ["t-adult", file("Trailers/adult.mkv", { titleId: "adult", role: "trailer" })],
    ["f-unrated", file("Movies/unrated.mkv", { titleId: "unrated" })],
    ["e1", file("Kids/Show/1.mkv", { titleId: "show", season: 1, episode: 1 })],
    ["e2", file("Other/Show/2.mkv", { titleId: "show", season: 1, episode: 2 })],
    ["loose", file("Kids/loose.mkv")],
  ]),
};
const ALL_TITLES = [...library.titles.keys()];

function shown(limits: object) {
  const { titles, files } = limitLibrary(library, profileLimitsSchema.parse(limits));
  return { titles: [...titles.keys()], files: [...files.keys()] };
}
const on = (id: string) => ({ type: "title", id });
const inFolder = (path: string) => ({ type: "folder", rootId: "r", path });

test("without limits everything is there, and nothing is copied", () => {
  expect(limitLibrary(library, null)).toBe(library);
  expect(limitLibrary(library, profileLimitsSchema.parse({}))).toBe(library);
  // Showing something that is shown anyway limits nothing.
  expect(limitLibrary(library, profileLimitsSchema.parse({ alwaysShow: [on("teen")] }))).toBe(
    library,
  );
});

test("an age limit hides what is rated higher, and keeps what has no rating", () => {
  const { titles, files } = shown({ maximumAge: 13 });
  expect(titles).toEqual(["family", "teen", "unrated", "show", "wished"]);
  expect(files).not.toContain("f-adult");
  expect(files).not.toContain("t-adult"); // its trailer goes with it
  expect(files).toContain("loose");
});

test("kid-friendly mode also hides everything without a rating", () => {
  expect(shown({ kidFriendly: true })).toEqual({
    titles: ["family", "show", "wished"],
    files: ["f-family", "e1", "e2"],
  });
  expect(shown({ kidFriendly: true, maximumAge: 0 }).titles).toEqual(["family", "wished"]);
  expect(shown({ kidFriendly: true, maximumAge: 17 }).titles).toEqual(
    ALL_TITLES.filter((id) => id !== "unrated"),
  );
  // Until it is allowed, by itself or with its folder.
  expect(
    shown({ kidFriendly: true, alwaysShow: [on("unrated"), { type: "file", id: "loose" }] }),
  ).toMatchObject({
    titles: ["family", "unrated", "show", "wished"],
    files: expect.arrayContaining(["f-unrated", "loose"]),
  });
});

test("a filter keeps what matches every part of it", () => {
  expect(shown({ filter: { types: ["episode"] } }).titles).toEqual(["show"]);
  expect(shown({ filter: { genres: ["Animation", "Action"] } }).titles).toEqual([
    "family",
    "teen",
    "show",
  ]);
  expect(shown({ filter: { genres: ["Animation", "Action"], languages: ["en"] } }).titles).toEqual([
    "family",
    "teen",
  ]);
  const kids = shown({ filter: { folders: [{ rootId: "r", path: "KIDS" }] } });
  expect(kids).toEqual({ titles: ["family", "show"], files: ["f-family", "e1", "loose"] });
  expect(shown({ filter: { folders: [{ rootId: "another", path: "Kids" }] } }).files).toEqual([]);
});

test("the lists win over the filter and the age limit, and hide wins over show", () => {
  const limits = { maximumAge: 7, alwaysShow: [on("adult"), on("teen")] };
  expect(shown(limits).titles).toEqual(["family", "teen", "adult", "unrated", "show", "wished"]);
  expect(shown({ ...limits, alwaysHide: [on("adult")] }).titles).not.toContain("adult");
  // A folder that is hidden wins over a title that is shown, and the other way around.
  const hidden = shown({ ...limits, alwaysHide: [inFolder("Movies")] });
  expect(hidden.titles).toEqual(["family", "show", "wished"]);
  expect(hidden.files).toEqual(["f-family", "e1", "e2", "loose"]);
  expect(
    shown({ alwaysHide: [on("family"), on("wished")], alwaysShow: [inFolder("Kids")] }).titles,
  ).toEqual(["teen", "adult", "unrated", "show"]);
});

test("a hidden episode or folder leaves the rest of the series", () => {
  const limits = { alwaysHide: [inFolder("Other")] };
  expect(shown(limits).titles).toEqual(ALL_TITLES);
  expect(shown(limits).files).not.toContain("e2");
  expect(
    shown({ alwaysHide: [{ type: "file", id: "e1" }, inFolder("Other")] }).titles,
  ).not.toContain("show");
});

test("a hidden title is in no list, not found, and its files do not stand alone", () => {
  const sample = sampleLibrary(3000);
  const whole = {
    titles: new Map([...sample.titles].map(([id, t]) => [id, unpackTitle(packTitle(t))])),
    files: new Map([...sample.files].map(([id, f]) => [id, unpackFile(packFile(f))])),
  };
  const limited = limitLibrary(whole, profileLimitsSchema.parse({ kidFriendly: true }));
  const catalog = buildCatalog(limited.titles, limited.files);
  expect(catalog.items.length).toBeGreaterThan(20);
  expect(catalog.items.every(({ kind, minimumAge }) => kind && minimumAge! <= 10)).toBe(true);
  const hidden = buildCatalog(whole.titles, whole.files).items.filter(
    ({ key }) => !catalog.byKey.has(key),
  );
  expect(hidden.length).toBeGreaterThan(20);
  for (const { name, key } of hidden.slice(0, 50))
    expect(searchCatalog(catalog, name).some((item) => item.key === key)).toBe(false);
});

test("folders are offered with those above them, once each", () => {
  const paths = ["a/b/1.mkv", "a/b/2.mkv", "A/c.mkv", "top.mkv"].map((path) => file(path));
  expect(foldersOf(paths).map(({ path }) => path)).toEqual(["", "a", "a/b"]);
});

test("a folder that was selected is not offered again", () => {
  const folders = ["", "Movies", "Movies/Old", "Movies 2", "Series", "Series/New"].map((path) => ({
    rootId: "r",
    path,
  }));
  const elsewhere = { rootId: "other", path: "Movies" };
  const folder = (path: string) => ({ type: "folder" as const, rootId: "r", path });
  const offered = (list: Target[], others: Target[]) =>
    foldersToAdd([...folders, elsewhere], list, others).map(
      ({ rootId, path }) => `${rootId}:${path}`,
    );

  expect(offered([], [])).toHaveLength(7);
  // With what is inside it, in the same list. Windows ignores case.
  expect(offered([folder("movies")], [])).toEqual([
    "r:", "r:Movies 2", "r:Series", "r:Series/New", "other:Movies",
  ]); // prettier-ignore
  // Only the folder itself, in another list.
  expect(offered([{ type: "title", id: "t" }], [folder("Movies"), folder("series/new")])).toEqual([
    "r:", "r:Movies/Old", "r:Movies 2", "r:Series", "other:Movies",
  ]); // prettier-ignore
  expect(offered([folder("")], [])).toEqual(["other:Movies"]);
});

test("folders are found by any words of their names", () => {
  const folders = ["", "Films/Amélie", "Kids", "Kids/Films", "Kids/Films/Old"].map((path) => ({
    path,
    name: ["Media", ...path.split("/").filter(Boolean)].join(" / "),
  }));
  const found = (query: string) => searchFolders(folders, query).map(({ path }) => path);
  expect(found(" ")).toHaveLength(5);
  expect(found("amelie")).toEqual(["Films/Amélie"]);
  expect(found("FILMS")).toEqual(["Kids/Films", "Films/Amélie", "Kids/Films/Old"]);
  expect(found("old kid")).toEqual(["Kids/Films/Old"]);
  expect(found("media")[0]).toBe("");
  expect(found("nothing")).toEqual([]);
});
