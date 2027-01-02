// @vitest-environment jsdom
import { describe, expect, test, vi } from "vitest";
import {
  buildCatalog,
  isDiscOnly,
  physicalCopies,
  sortItems,
  titlesWithoutPage,
  decodeExport,
  discChanges,
  discFacet,
  fileSchema,
  groupDiscs,
  isShown,
  LookupError,
  matchDiscs,
  namesOnDisc,
  packAnswer,
  packDisc,
  packFile,
  packTitle,
  readExport,
  repairHebrew,
  seriesIn,
  titleSchema,
  unpackAnswer,
  unpackDisc,
  unpackFile,
  unpackTitle,
  type Candidate,
  type Disc,
  type DiscFacts,
  type Sources,
  type TmdbDetails,
} from "../src/index.ts";

const profile = (id: string, title: string, more = "") =>
  `<DVD><ID>${id}</ID><Title>${title}</Title>${more}
   <PurchaseInfo><PurchasePrice>19.95</PurchasePrice></PurchaseInfo>
   <LoanInfo><Loaned>True</Loaned><User FirstName="Dana"/></LoanInfo><Notes>secret</Notes></DVD>`;
const media = (...names: string[]) =>
  `<MediaTypes>${["DVD", "HDDVD", "BluRay", "UltraHD"]
    .map((name) => `<${name}>${names.includes(name) ? "true" : "false"}</${name}>`)
    .join("")}</MediaTypes>`;
const collection = (...profiles: string[]) =>
  `<?xml version="1.0" encoding="windows-1252"?>\n<Collection>${profiles.join("\n")}</Collection>`;

const facts = (title: string, change: Partial<DiscFacts> = {}): DiscFacts => ({
  title,
  originalTitle: null,
  edition: null,
  year: 1990,
  minutes: 100,
  count: 1,
  formats: ["DVD"],
  number: null,
  boxSet: null,
  seasons: [],
  isSeries: false,
  isSet: false,
  ...change,
});

describe("the export of DVD Profiler", () => {
  test("gives what the app shows, and nothing private", () => {
    const { discs } = readExport(
      collection(
        profile(
          "0123.4",
          "The Harbor &amp; the Sea",
          `${media("BluRay", "UltraHD")}<DistTrait>Director's Cut</DistTrait>
           <OriginalTitle>Le Port</OriginalTitle><ProductionYear>1994</ProductionYear>
           <RunningTime>121</RunningTime><CollectionNumber>17</CollectionNumber>
           <Genres><Genre>Drama</Genre></Genres><Discs><Disc/><Disc/></Discs>`,
        ),
      ),
    );
    expect([...discs]).toEqual([
      [
        "0123.4",
        facts("The Harbor & the Sea", {
          originalTitle: "Le Port",
          edition: "Director's Cut",
          year: 1994,
          minutes: 121,
          count: 2,
          formats: ["4K Blu-ray", "Blu-ray"],
          number: "17",
        }),
      ],
    ]);
    expect(JSON.stringify([...discs])).not.toMatch(/19\.95|Dana|secret/);
  });

  test("3D is a format of its own, next to the others", () => {
    const dimensions = (is3D: boolean) =>
      `<Format><Dimensions><Dim2D>true</Dim2D><Dim3DAnaglyph>false</Dim3DAnaglyph>
       <Dim3DBluRay>${is3D}</Dim3DBluRay></Dimensions></Format>`;
    const { discs } = readExport(
      collection(
        profile("1", "Lantern", media("DVD", "BluRay", "UltraHD") + dimensions(true)),
        profile("2", "Harbor", media("BluRay") + dimensions(false)),
      ),
    );
    expect([...discs.values()].map(({ formats }) => formats)).toEqual([
      ["4K Blu-ray", "3D Blu-ray", "Blu-ray", "DVD"],
      ["Blu-ray"],
    ]);
  });

  test("lists what is owned, and the movies of a box set in place of the box", () => {
    const box = (parent: string, ...parts: string[]) =>
      `<BoxSet><Parent>${parent}</Parent><Contents>${parts
        .map((part) => `<Content>${part}</Content>`)
        .join("")}</Contents></BoxSet>`;
    const list = (name: string, owned: boolean) =>
      `<CollectionType IsPartOfOwnedCollection="${owned}">${name}</CollectionType>`;
    const found = readExport(
      collection(
        profile("1", "Lantern Collection", list("Owned", true) + box("", "2", "3", "9")),
        profile("2", "Lantern", box("1")),
        profile("3", "Lantern II", box("1")),
        profile("4", "Two in One", box("", "8", "9")),
        profile("5", "For later", list("Wish List", false)),
        profile("6", "On the shelf", list("For sale", true)),
        profile("7", "Old file", "<CollectionType>Ordered</CollectionType>"),
      ),
    );
    expect([...found.discs.values()].map(({ title, boxSet, isSet }) => [title, boxSet, isSet]))
      .toEqual([
        ["Lantern", "Lantern Collection", false],
        ["Lantern II", "Lantern Collection", false],
        ["Two in One", null, true],
        ["On the shelf", null, false],
      ]); // prettier-ignore
    expect(found).toMatchObject({ boxSets: 1, withoutProfile: 1, notOwned: 2 });
  });

  test("is read in its own encoding, also with signs that XML does not allow", () => {
    const bytes = Uint8Array.from(collection(profile("1", "Am\u00e9lie&#11;\u0001")), (char) =>
      char.charCodeAt(0),
    );
    expect(readExport(decodeExport(bytes)).discs.get("1")?.title).toBe("Am\u00e9lie");
  });

  test("Hebrew from an older Windows program is readable, and accents stay", () => {
    expect(repairHebrew("\u00f9\u00ec\u00e5\u00ed: Part 2")).toBe("שלום: Part 2");
    for (const name of [
      "\u00c0 bient\u00f4t",
      "\u00e9t\u00e9",
      "No\u00ebl \u00e0 la mer",
      "\u00cele",
    ])
      expect(repairHebrew(name)).toBe(name);
  });

  test("is refused when it is cut off or something else", () => {
    const whole = collection(profile("1", "Lantern"));
    expect(() => readExport(whole.slice(0, -20))).toThrow("not a complete XML export");
    expect(() => readExport("<Other/>")).toThrow("not a complete XML export");
  });

  test.each([
    ["Harbor: The Complete First Season", "Harbor", [1]],
    ["Harbor - Season 2", "Harbor", [2]],
    ["Harbor: Seasons 1-3", "Harbor", [1, 2, 3]],
    ["Harbor: Season Four", "Harbor", [4]],
    ["Harbor: The 10th Season", "Harbor", [10]],
    ["Harbor Series Two", "Harbor", [2]],
    ["Harbor: The Complete Series", "Harbor", []],
    ["Harbor: The Complete Series: Season 3: Disc 2", "Harbor", [3]],
    ["Harbor: The Fifth and Final Season", "Harbor", [5]],
    ["Harbor: The First and Second Seasons", "Harbor", [1, 2]],
    ["Harbor: Book 2: Storm", "Harbor", [2]],
    ["נמל: עונה שנייה", "נמל", []],
  ])("%s is a series", (title, name, seasons) => {
    expect(seriesIn(title)).toEqual({ name, seasons });
  });
  test.each(["Harbor", "The Four Seasons", "Series 7"])("%s names no season", (title) => {
    expect(seriesIn(title)).toBeNull();
  });

  test("the name of an edition is left out only as a second try", () => {
    expect(namesOnDisc(facts("The Harbor: Special Edition"))).toEqual([
      "The Harbor: Special Edition",
      "The Harbor",
    ]);
    expect(namesOnDisc(facts("Lantern (Widescreen)"))).toEqual(["Lantern (Widescreen)", "Lantern"]);
    expect(namesOnDisc(facts("The Final Cut"))[0]).toBe("The Final Cut");
  });
});

const title = (change: object) =>
  unpackTitle(
    packTitle(
      titleSchema.parse({
        kind: "movie", name: "Lantern", year: 1990, source: "tmdb", createdAt: 1, updatedAt: 1, ...change,
      }),
    ),
  ); // prettier-ignore
const tmdb = (id: number, type = "movie") => ({ type, id, posterPath: `/${id}.jpg`, fetchedAt: 1 });
const file = (titleId: string, change: object = {}) =>
  unpackFile(
    packFile(
      fileSchema.parse({
        rootId: "r", path: `${titleId}.mkv`, size: 1, modifiedAt: 1, fingerprint: "f", addedAt: 1, updatedAt: 1, titleId, ...change,
      }),
    ),
  ); // prettier-ignore

const titles = new Map([
  ["lantern", title({ tmdb: tmdb(1) })],
  ["old", title({ name: "Twins", year: 1950, tmdb: tmdb(2) })],
  ["new", title({ name: "Twins", year: 1990, tmdb: tmdb(3) })],
  ["own", title({ name: "Our Play", tmdb: null })],
  ["show", title({ kind: "series", name: "Harbor", year: 1980, tmdb: tmdb(9, "tv") })],
]);

const candidate = (id: number, name: string, year: number | null, votes = 100): Candidate => ({
  type: "movie", id, name, originalName: name, year, votes, posterPath: `/${id}.jpg`, overview: null,
}); // prettier-ignore
function sourcesWith(candidates: Candidate[], runtimeMinutes = 100) {
  const search = vi.fn(async (type: string, name: string) =>
    candidates.filter((each) => each.type === type && name.includes(each.name)),
  );
  const details = vi.fn(async ({ type, id }: { type: string; id: number }) => {
    const found = candidates.find((each) => each.type === type && each.id === id)!;
    const more = { names: [found.name], runtimeMinutes, episodeCounts: new Map(), seasons: [] };
    return { ...found, ref: { type, id }, ...more } as unknown as TmdbDetails;
  });
  const sources = { tmdb: { search, details }, tvmaze: {}, tmdbForClaude: true };
  return { search, sources: sources as unknown as Sources };
}
const NOW = 1_798_000_000_000;
const TODAY = Math.floor(NOW / 86_400_000);
const match = (
  discs: Record<string, DiscFacts>,
  sources: Sources | null = null,
  known: ReadonlyMap<string, Disc> = new Map(),
  now = NOW,
) =>
  matchDiscs({
    discs: new Map(Object.entries(discs)), known, titles, sources, country: "US", now,
  }); // prettier-ignore

describe("matching discs", () => {
  test("the library is enough for a name with a year, and for a series", async () => {
    const { sources, search } = sourcesWith([]);
    const { discs } = await match(
      {
        a: facts("Lantern: Special Edition", { year: 1991 }),
        b: facts("Twins"),
        c: facts("Our Play"),
        d: facts("Harbor: Season 2", { year: 2004, seasons: [2], isSeries: true }),
      },
      sources,
    );
    expect([...discs.values()].map((disc) => disc.match.title)).toEqual([
      "m1",
      "m3",
      "title:own",
      "t9",
    ]);
    expect(search).not.toHaveBeenCalled();
  });

  test("the rest is looked up, and the running time and the year must fit", async () => {
    const { sources } = sourcesWith([
      candidate(20, "Compass", 1990),
      candidate(21, "Signal", 1970),
      { ...candidate(22, "Island", 2001), type: "tv" },
    ]);
    const found = await match(
      {
        fits: facts("Compass"),
        short: facts("Compass", { minutes: 30 }),
        early: facts("Signal"),
        undated: facts("Compass", { year: null }),
        nothing: facts("Nobody knows"),
        show: facts("Island: Season 1", { seasons: [1], isSeries: true }),
        film: facts("Compass", { isSeries: true }),
        set: facts("Compass and Signal", { isSet: true }),
      },
      sources,
    );
    const results = [...found.discs].map(([id, disc]) => [id, disc.match.title, disc.match.doubt]);
    expect(Object.fromEntries(results.map(([id, ...rest]) => [id, rest]))).toEqual({
      fits: ["m20", null],
      short: ["m20", "length"],
      early: ["m21", "year"],
      undated: ["m20", "several"],
      nothing: [null, "not-found"],
      show: ["t22", null],
      film: ["m20", null],
      set: [null, "set"],
    });
    expect(found.discs.get("fits")!.match).toMatchObject({
      posterPath: "/20.jpg",
      lookedOn: TODAY,
    });
  });

  test("one movie on several discs is no box set of movies", async () => {
    const { sources } = sourcesWith([candidate(20, "Compass", 1990)]);
    const found = await match(
      {
        known: facts("Lantern", { isSet: true }),
        one: facts("Compass", { isSet: true }),
        long: facts("Compass", { isSet: true, minutes: 200 }),
        two: facts("Compass", { isSet: true, edition: "Double Feature" }),
        extras: facts("Compass: Bonus Disc"),
      },
      sources,
    );
    const results = [...found.discs].map(([id, disc]) => [id, disc.match.title, disc.match.doubt]);
    expect(results).toEqual([
      ["known", "m1", null],
      ["one", "m20", null],
      ["long", "m20", "set"],
      ["two", "m20", "set"],
      ["extras", null, null],
    ]);
  });

  test("another year is accepted only when it is near and the length is the same", async () => {
    const { sources } = sourcesWith([candidate(20, "Compass", 1992)]);
    const { discs } = await match(
      {
        near: facts("Compass"),
        far: facts("Compass", { year: 1985 }),
        length: facts("Compass", { minutes: 115 }),
        unknown: facts("Compass", { minutes: null }),
      },
      sources,
    );
    expect([...discs.values()].map((disc) => disc.match.doubt)).toEqual([
      null,
      "year",
      "year",
      "year",
    ]);
  });

  test("a series is found without the words of its package, when the year fits", async () => {
    const tv = (id: number, name: string, year: number): Candidate => ({
      ...candidate(id, name, year),
      type: "tv",
    });
    const { sources } = sourcesWith([
      tv(30, "Island", 1978),
      tv(31, "Island", 2004),
      tv(32, "Storm", 1999),
      tv(33, "Valley", 1985),
    ]);
    const series = (name: string, year: number, seasons: number[] = []) =>
      facts(name, { year, seasons, isSeries: true });
    const { discs } = await match(
      {
        remake: series("Island: Season 3", 2006, [3]),
        either: series("Island: Season 3", 1995, [3]),
        volume: series("Valley: Volume Two", 1988),
        subtitle: series("Island: Storm: Season 3", 2006, [3]),
        other: series("Valley: The Return", 2011),
      },
      sources,
    );
    expect([...discs].map(([id, disc]) => [id, disc.match.title, disc.match.doubt])).toEqual([
      ["remake", "t31", null],
      ["either", "t30", "several"],
      ["volume", "t33", null],
      ["subtitle", "t31", null],
      ["other", "t33", "several"],
    ]);
  });

  test("a doubt is looked at again in the next update", async () => {
    const first = await match({ a: facts("Compass") }, sourcesWith([]).sources);
    expect(first.discs.get("a")!.match.doubt).toBe("not-found");
    const { sources } = sourcesWith([candidate(20, "Compass", 1990)]);
    const second = await match({ a: facts("Compass") }, sources, first.discs);
    expect(second.discs.get("a")!.match).toMatchObject({ title: "m20", doubt: null });
  });

  test("an unchanged disc is looked up again only after months", async () => {
    const { sources, search } = sourcesWith([candidate(20, "Compass", 1990)]);
    const first = await match({ a: facts("Compass") }, sources);
    const asked = search.mock.calls.length;
    const renumbered = facts("Compass", { number: "5" });
    const second = await match({ a: renumbered }, sources, first.discs);
    expect(second.discs.get("a")!.match.title).toBe("m20");
    expect(search).toHaveBeenCalledTimes(asked);
    await match({ a: facts("Compass", { year: 1991 }) }, sources, first.discs);
    expect(search.mock.calls.length).toBeGreaterThan(asked);
    search.mockClear();
    await match({ a: renumbered }, sources, first.discs, NOW + 151 * 86_400_000);
    expect(search).toHaveBeenCalled();
  });

  test("without TMDB, the rest waits for the next update", async () => {
    const without = await match({ a: facts("Compass"), b: facts("Lantern") });
    expect(without).toMatchObject({ problem: null, notLookedUp: 1 });
    const { sources, search } = sourcesWith([]);
    search.mockRejectedValue(new LookupError("offline", "TMDB could not be reached."));
    const offline = await match({ a: facts("Compass"), b: facts("Signal") }, sources);
    expect(offline.problem?.reason).toBe("offline");
    expect(offline.notLookedUp).toBe(2);
    expect(offline.discs.get("a")!.match).toMatchObject({ title: null, lookedOn: null });
  });
});

const disc = (name: string, link: string | null, change: Partial<Disc> = {}): Disc => ({
  ...facts(name),
  match: { title: link, posterPath: null, doubt: null, lookedOn: null },
  ...change,
});

test("a disc and an answer survive packing", () => {
  const full: Disc = {
    title: "Harbor: Seasons 1-2",
    originalTitle: "נמל",
    edition: "Steelbook",
    year: 1994,
    minutes: 600,
    count: 6,
    formats: ["4K Blu-ray", "VHS"],
    number: "17",
    boxSet: "Everything",
    seasons: [1, 2],
    isSeries: true,
    isSet: false,
    match: { title: "t9", posterPath: "/9.jpg", doubt: "several", lookedOn: TODAY },
  };
  expect(unpackDisc(packDisc(full))).toEqual(full);
  const plain = disc("Lantern", null, { isSet: true });
  expect(unpackDisc(packDisc(plain))).toEqual(plain);
  const answer = [{ title: "m1", name: "Lantern", year: null, posterPath: "/1.jpg" }];
  expect(unpackAnswer(packAnswer(answer))).toEqual(answer);
  expect(unpackAnswer(packAnswer([]))).toEqual([]);
});

test("only what changed is saved", () => {
  const same = disc("Same", "m1");
  const changes = discChanges(
    new Map([["same", same], ["edited", same], ["gone", same]]),
    new Map([["same", { ...same }], ["edited", { ...same, number: "2" }], ["new", same]]),
  ); // prettier-ignore
  expect([...changes.keys()].toSorted()).toEqual(["edited", "gone", "new"]);
  expect(changes.get("gone")).toBeNull();
});

test("looking again at a disc in doubt is no change, but finding it is", () => {
  const doubt = { title: "m1", posterPath: null, doubt: "length", lookedOn: 1 } as const;
  const saved = new Map([["1", disc("Lantern", null, { match: doubt })]]);
  const next = (change: Partial<Disc["match"]>) =>
    new Map([["1", disc("Lantern", null, { match: { ...doubt, lookedOn: 9, ...change } })]]);
  expect(discChanges(saved, next({})).size).toBe(0);
  expect(discChanges(saved, next({ title: "m2" })).size).toBe(1);
  expect(discChanges(saved, next({ doubt: null })).size).toBe(1);
});

describe("the discs of a library", () => {
  const files = new Map([
    ["f1", file("lantern")],
    ["f2", file("old", { role: "trailer", type: "trailer" })],
    ["f3", file("new")],
  ]);
  const doubtful = { title: "m1", posterPath: null, doubt: "length", lookedOn: 1 } as const;
  const discs = new Map([
    ["1", disc("Lantern", "m1", { formats: ["DVD"] })],
    ["2", disc("Lantern", "m1", { formats: ["Blu-ray"] })],
    ["3", disc("Twins", "m2")],
    ["4", disc("Compass", "m20")],
    ["5", disc("Lantern", null, { match: doubtful })],
    ["6", disc("Two in One", null, { isSet: true })],
    ["7", disc("Extras", null, { match: doubtful })],
    ["8", disc("Hidden", "m3")],
  ]);
  const answers = new Map([
    [
      "6",
      [
        { title: "m1", name: "Lantern", year: 1990, posterPath: null },
        { title: "m30", name: "Atlas", year: 1999, posterPath: "/30.jpg" },
      ],
    ],
    ["7", []],
  ]);
  const catalog = buildCatalog(titles, files, new Set(["f3"]));
  const groups = groupDiscs({ discs, answers }, titles, catalog, false);
  const named = (show: keyof typeof isShown) =>
    groups.filter(isShown[show]).map((group) => [group.name, group.year, group.discs.length]);

  test("those of one movie are together, and answers decide", () => {
    expect(named("video")).toEqual([
      ["Hidden", 1990, 1],
      ["Lantern", 1990, 3],
    ]);
    expect(groups.find(({ key }) => key === "title_lantern")!.formats).toEqual(["Blu-ray", "DVD"]);
    // Only a trailer of Twins is there.
    expect(named("disc-only")).toEqual([
      ["Atlas", 1999, 1],
      ["Compass", 1990, 1],
      ["Extras", 1990, 1],
      ["Twins", 1950, 1],
    ]);
    expect(named("check")).toEqual([["Lantern", 1990, 1]]);
  });

  test("what is only on disc is in the library, and is no missing movie", () => {
    const all = { discs, purchases: new Map(), answers };
    const physical = physicalCopies(all, titles);
    const { byKey } = buildCatalog(titles, files, new Set(["f3"]), new Map(), physical);
    const [lantern, twins] = [byKey.get("title_lantern")!, byKey.get("title_old")!];
    expect(lantern.physical).toMatchObject({ formats: ["Blu-ray", "DVD"] });
    expect(lantern).toMatchObject({ owned: true, hasVideo: true });
    // Only a trailer of Twins is there, and the disc tells how long it is.
    expect(twins).toMatchObject({ owned: true, hasVideo: false, durationSeconds: 6000 });
    expect([lantern, twins].map(isDiscOnly)).toEqual([false, true]);
    expect(sortItems([twins, lantern], "added", false)).toEqual([lantern, twins]);
    expect(titlesWithoutPage(all, titles).map((one) => one.title)).toEqual(["m20", "m30"]);
  });

  test("titles can be filtered by their physical copies", () => {
    const facet = discFacet(groups)!;
    const values = (id: string) => facet.values(catalog.byKey.get(`title_${id}`)!);
    expect(values("lantern")).toEqual(["Any physical copy", "Blu-ray", "DVD"]);
    expect(values("show")).toEqual(["No physical copy"]);
    expect(facet.order).toEqual(["Any physical copy", "Blu-ray", "DVD", "No physical copy"]);
    expect(discFacet([])).toBeNull();
  });

  test("a profile with limits sees only the discs of what it may see", () => {
    const visible = { byKey: new Map([["title_lantern", catalog.byKey.get("title_lantern")!]]) };
    const shown = groupDiscs({ discs, answers }, titles, visible, true);
    expect(shown.map(({ name }) => name)).toEqual(["Lantern"]);
  });
});
