import { describe, expect, test } from "vitest";
import {
  TitleFinder,
  SeriesFolders,
  answerFromName,
  betterOf,
  findInTmdb,
  retryQuestionFor,
  ageOf,
  chooseMatch,
  createTmdb,
  fileSchema,
  groupItems,
  normalizeName,
  parseEpisode,
  questionFor,
  readAnswers,
  refreshTitle,
  resolveItem,
  tmdbTitleId,
  withoutTmdb,
  type Answer,
  type Candidate,
  type QuestionItem,
  type TmdbDetails,
  type UnidentifiedFile,
} from "../../src/index.ts";
import { cases } from "./names-file.ts";

const now = 1_798_000_000_000;
const file = (path: string, id = path): UnidentifiedFile => ({
  id,
  rootId: "r",
  rootName: "Media",
  path,
});

describe("file names", () => {
  test.each([
    ["TV/Lost/Lost.S04E13-E14.mkv", 4, 13, 14],
    ["TV/Lost/Lost.S04E13E14.mkv", 4, 13, 14],
    ["TV/Friends/2x12-13 Name.avi", 2, 12, 13],
    ["Show s1 e2.mkv", 1, 2, null],
    ["Show.S01E02-1080p.mkv", 1, 2, null],
    ["Show.S01E02.1080p.mkv", 1, 2, null],
  ])("%s", (path, season, episode, episodeEnd) => {
    expect(parseEpisode(path)).toMatchObject({ season, episode, episodeEnd });
  });

  test.each([
    "Movies/The.Matrix.1999.1080p.mkv",
    "clip 1920x1080.mp4",
    "Show/Extras/Show.S01E02.mkv",
    "Show.S01E02.Trailer.mkv",
  ])("%s is not a plain episode", (path) => expect(parseEpisode(path)).toBeNull());

  test("the numbers read without Claude agree with the difficult names", () => {
    for (const c of cases) {
      const found = parseEpisode(c.path);
      if (!found || c.kind !== "series") continue;
      expect({ path: c.path, ...found }).toMatchObject({
        season: c.season,
        episode: c.episode,
        episodeEnd: c.episodeEnd,
      });
    }
  });

  test("names compare without accents, punctuation and articles", () => {
    expect(normalizeName("The Léon & Co.")).toBe(normalizeName("leon and co"));
    expect(normalizeName("שטיסל")).toBe("שטיסל");
    expect(normalizeName("M")).toBe("m");
    expect(normalizeName("The")).toBe("the");
  });
});

describe("questions and answers", () => {
  test("all episodes of a series are one item, whatever their season", () => {
    const items = groupItems([
      file("TV/Lost/Season 2/Lost.S02E01.mkv"),
      file("TV/Lost/Season 1/Lost.S01E01.mkv"),
      file("TV/Lost/Season 1/Lost.S01E02.mkv"),
      file("Movies/Up.mkv"),
    ]);
    expect(JSON.parse(questionFor(items))).toEqual([
      { n: 0, path: "Media/Movies/Up.mkv" },
      { n: 1, path: "Media/TV/Lost/Season 1/Lost.S01E01.mkv", episodes: 3 },
    ]);
  });

  test("a malformed answer costs only its own item", () => {
    const items = groupItems([file("a.mkv"), file("b.mkv"), file("c.mkv")]);
    const good = { kind: "movie", role: "main", title: "A", confidence: 3, year: 3 };
    expect(
      readAnswers(
        {
          items: [
            { n: 0, ...good },
            { n: 1, ...good, kind: "nonsense" },
            { n: 0, ...good, title: "again" },
            { n: 9, ...good },
          ],
        },
        items,
      ),
    ).toEqual([{ kind: "movie", role: "main", title: "A", confidence: 1 }, null, null]);
    expect(readAnswers("nonsense", items)).toEqual([null, null, null]);
  });
});

const candidate = (id: number, name: string, year: number | null, votes = 100): Candidate => ({
  type: "movie",
  id,
  name,
  originalName: name,
  year,
  votes,
  posterPath: null,
  overview: null,
});

describe("choosing a TMDB result", () => {
  test("the year decides between equal names", () => {
    const both = [candidate(1, "Dune", 2021, 9000), candidate(2, "Dune", 1984, 3000)];
    for (const year of [1984, 1985])
      expect(chooseMatch(both, ["Dune"], year)).toMatchObject([
        { candidates: [{ id: 2 }], doubt: null },
      ]);
    expect(chooseMatch(both, ["Dune"], null)).toMatchObject([
      { candidates: [{ id: 1 }, { id: 2 }], doubt: "several" },
    ]);
  });

  test("a far better known title wins without a year", () => {
    const both = [candidate(1, "Up", 1976, 20), candidate(2, "Up", 2009, 20_000)];
    expect(chooseMatch(both, ["Up"], null)).toMatchObject([
      { candidates: [{ id: 2 }], doubt: null },
    ]);
  });

  test("another name is only a suggestion", () => {
    expect(chooseMatch([candidate(1, "Spirited Away", 2001)], ["Sen"], 2001)).toMatchObject([
      { doubt: "other-name" },
    ]);
    expect(chooseMatch([candidate(1, "Other", 1990)], ["Sen"], 2001)).toEqual([]);
  });
});

const details = (id: number, name: string, type: "movie" | "tv" = "movie"): TmdbDetails => ({
  ref: { type, id },
  name,
  originalName: name,
  englishName: name,
  language: "en",
  year: 1999,
  genres: ["Drama"],
  overview: "About it",
  minimumAge: 13,
  ratingLabel: "PG-13",
  posterPath: "/p.jpg",
  seasons: type === "tv" ? [0, 1] : [],
  names: [name],
  runtimeMinutes: null,
  episodeCounts: new Map(),
});
const tmdbWith = (...all: TmdbDetails[]) => ({
  search: (type: string, query: string) =>
    Promise.resolve(
      all
        .filter((d) => d.ref.type === type && normalizeName(d.name) === normalizeName(query))
        .map((d) => ({ ...candidate(d.ref.id, d.name, d.year), type: d.ref.type })),
    ),
  details: (ref: { id: number }) => Promise.resolve(all.find((d) => d.ref.id === ref.id) ?? null),
});
const answer = (fields: Partial<Answer>): Answer => ({
  kind: "movie",
  role: "main",
  title: "The Matrix",
  year: 1999,
  confidence: 0.95,
  ...fields,
});
const resolve = (
  path: string,
  a: Answer,
  catalog: TitleFinder,
  tmdb = tmdbWith(details(603, "The Matrix")),
) => resolveItem(groupItems([file(path)])[0]!, a, catalog, tmdb, "US", now);

describe("checking a match", () => {
  const minutes = (path: string, length: number) =>
    groupItems([{ ...file(path), durationSeconds: length * 60 }])[0]!;
  const movie = (id: number, name: string, year: number, runtimeMinutes: number): TmdbDetails => ({
    ...details(id, name), year, runtimeMinutes,
  }); // prettier-ignore
  /** Answers every search with everything, as TMDB does for names it knows from a translation. */
  const anyName = (...all: TmdbDetails[]) => ({
    ...tmdbWith(...all),
    search: () => Promise.resolve(all.map((d) => candidate(d.ref.id, d.name, d.year))),
  });
  const find = (item: QuestionItem, a: Answer, tmdb: ReturnType<typeof tmdbWith>) =>
    findInTmdb(tmdb, item, a, "US");

  test("a translated name counts, and an unrelated movie of that year does not", async () => {
    const sen = answer({ title: "Sen to Chihiro", year: 2001 });
    const known = { ...details(129, "Spirited Away"), year: 2001 };
    const item = minutes("sen.mkv", 125);
    expect(
      await find(item, sen, anyName({ ...known, names: ["Spirited Away", "Sen to Chihiro"] })),
    ).toMatchObject({ details: { ref: { id: 129 } }, doubt: null });
    expect(await find(item, sen, anyName(known))).toMatchObject({
      details: null,
      doubt: "not-found",
    });
  });

  test("the running time chooses between equal names", async () => {
    const both = tmdbWith(movie(1, "Crash", 1996, 100), movie(2, "Crash", 2004, 112));
    const crash = answer({ title: "Crash" });
    delete crash.year;
    expect(await find(minutes("Crash.mkv", 111), crash, both)).toMatchObject({
      details: { ref: { id: 2 } }, doubt: null, confirmed: true,
    }); // prettier-ignore
    // Both are within reach of this length.
    expect(await find(minutes("Crash.mkv", 106), crash, both)).toMatchObject({ doubt: "several" });
  });

  test.each([
    ["The Matrix.mkv", 130, {}, null],
    ["The Matrix.mkv", 45, {}, "length"],
    ["The Matrix CD1.avi", 68, {}, null],
    ["The Matrix.mkv", 210, {}, "length"],
    ["The Matrix.mkv", 210, { edition: "Extended" }, null],
    ["trailer.mkv", 2, { role: "trailer" }, null],
  ] as const)("%s of %i minutes %o", async (path, length, fields, doubt) => {
    const tmdb = tmdbWith(movie(603, "The Matrix", 1999, 136));
    expect((await find(minutes(path, length), answer(fields), tmdb)).doubt).toBe(doubt);
  });

  test("a series must have the episodes", async () => {
    const lost: TmdbDetails = {
      ...details(4607, "Lost", "tv"),
      episodeCounts: new Map([[0, 5], [1, 2]]),
    }; // prettier-ignore
    const series = answer({ kind: "series", title: "Lost" });
    const check = async (...names: string[]) =>
      find(
        groupItems(names.map((name) => file(`Lost/Lost.${name}.mkv`)))[0]!,
        series,
        tmdbWith(lost),
      );
    expect(await check("S01E01", "S01E02")).toMatchObject({ doubt: null, confirmed: true });
    expect(await check("S01E02", "S01E03")).toMatchObject({ doubt: null, confirmed: false });
    expect(await check("S07E01", "S07E02", "S01E01")).toMatchObject({ doubt: "episodes" });
    expect(await check("S00E44")).toMatchObject({ doubt: null, confirmed: false });
  });

  test("a second answer needs more than a name that exists", () => {
    const first = { answer: answer({ title: "Mtrx" }), found: { details: null, doubt: "not-found" as const, confirmed: false } }; // prettier-ignore
    const second = { answer: answer({}), found: { details: details(603, "The Matrix"), doubt: null, confirmed: true } }; // prettier-ignore
    expect(betterOf(first, second)).toBe(second);
    const guess = { ...second, found: { ...second.found, confirmed: false } };
    expect(betterOf(first, guess)).toMatchObject({ found: { doubt: "second-guess" } });
    const odd = { ...first, found: { ...guess.found, doubt: "length" as const } };
    expect(betterOf(odd, guess)).toBe(odd);
    expect(betterOf(first, { ...first, answer: answer({}) })).toBe(first);
  });

  test("Claude is told nothing that comes from TMDB", () => {
    const question = retryQuestionFor([{ item: minutes("a.mkv", 90), previous: answer({}) }]);
    expect(JSON.parse(question)).toEqual([
      {
        n: 0,
        path: "Media/a.mkv",
        previous: { kind: "movie", role: "main", title: "The Matrix", year: 1999 },
      },
    ]);
  });
});

describe("linking files to titles", () => {
  test("a movie, its second copy and its extras share one page", async () => {
    const catalog = new TitleFinder();
    const movie = await resolve("The Matrix.mkv", answer({}), catalog);
    expect(movie.titleId).toBe(await tmdbTitleId({ type: "movie", id: 603 }));
    expect(movie.newTitle).toMatchObject({ kind: "movie", source: "tmdb", tmdb: { id: 603 } });
    expect(movie.links[0]!.link).toMatchObject({ type: "movie", role: "main", needsReview: false });

    const copy = await resolve("4K.mkv", answer({ edition: "3D" }), catalog);
    const trailer = await resolve(
      "t.mp4",
      answer({ role: "trailer", label: "Trailer 2" }),
      catalog,
    );
    for (const other of [copy, trailer])
      expect(other).toMatchObject({ titleId: movie.titleId, newTitle: null });
    expect(trailer.links[0]!.link).toMatchObject({ type: "trailer", label: "Trailer 2" });
  });

  test("a trailer whose movie is really a series goes to the series", async () => {
    const lost = tmdbWith(details(4607, "Lost", "tv"));
    const found = await resolve(
      "l.mp4",
      answer({ title: "Lost", role: "trailer" }),
      new TitleFinder(),
      lost,
    );
    expect(found).toMatchObject({ newTitle: { kind: "series" }, seasons: [0, 1] });
  });

  test("unknown and doubtful titles go to the review list, but still share a page", async () => {
    const catalog = new TitleFinder();
    const unknown = await resolve("x.mkv", answer({ title: "Unknown" }), catalog);
    expect(unknown).toMatchObject({ newTitle: { source: "claude", tmdb: null } });
    expect(unknown.links[0]!.link).toMatchObject({ needsReview: true, reviewReason: "not-found" });
    const extra = await resolve("y.mkv", answer({ title: "unknown", role: "featurette" }), catalog);
    expect(extra).toMatchObject({ titleId: unknown.titleId, newTitle: null });
    const doubtful = await resolve("z.mkv", answer({ confidence: 0.5 }), catalog);
    expect(doubtful.links[0]!.link).toMatchObject({ needsReview: true, reviewReason: "unsure" });
  });

  test("songs with one name are told apart by their artist", async () => {
    const song = (performer: string) => answer({ kind: "music-video", title: "Hurt", performer });
    const catalog = new TitleFinder();
    const first = await resolve("1.mkv", song("Nine Inch Nails"), catalog);
    const second = await resolve("2.mkv", song("Johnny Cash"), catalog);
    const again = await resolve("3.mkv", song("johnny cash"), catalog);
    expect(second.titleId).not.toBe(first.titleId);
    expect(again.titleId).toBe(second.titleId);
    expect(first.links[0]!.link.needsReview).toBe(false);
  });

  test("every home video has its own page", async () => {
    const home = answer({ kind: "home-video", title: "Birthday", label: "Dana's birthday" });
    const catalog = new TitleFinder();
    const [a, b] = [await resolve("1.mov", home, catalog), await resolve("2.mov", home, catalog)];
    expect(a.titleId).not.toBe(b.titleId);
    expect(a.newTitle?.name).toBe("Dana's birthday");
  });

  test("an episode without numbers needs a review", async () => {
    const lost = tmdbWith(details(4607, "Lost", "tv"));
    const { links } = await resolve(
      "Lost pilot.mkv",
      answer({ kind: "series", title: "Lost" }),
      new TitleFinder(),
      lost,
    );
    expect(links[0]!.link).toMatchObject({ season: null, reviewReason: "no-number" });
  });

  test("a file that Claude did not answer about keeps its name and is reviewed", async () => {
    const lonely = file("some_clip.v2.mp4");
    const { newTitle, links } = await resolve(
      lonely.path,
      answerFromName(lonely),
      new TitleFinder(),
    );
    expect(newTitle).toMatchObject({ name: "some clip v2", kind: "other", source: "file-name" });
    expect(links[0]!.link).toMatchObject({ needsReview: true, identifiedBy: "file-name" });
  });
});

test("a new episode follows the title that the person chose for the earlier ones", () => {
  const folders = new SeriesFolders();
  const known = (path: string, titleId: string) =>
    folders.add(fileSchema.parse({
      rootId: "r", path, size: 1, modifiedAt: now, fingerprint: "x", addedAt: now, updatedAt: now,
      titleId, type: "episode", identifiedBy: "user",
    })); // prettier-ignore
  known("TV/The Office/Season 1/The.Office.S01E01.mkv", "uk");
  expect(folders.linkFor(file("TV/The Office/Season 2/The.Office.S02E03.mkv"))).toMatchObject({
    titleId: "uk",
    season: 2,
    episode: 3,
    needsReview: false,
  });
  expect(folders.linkFor(file("TV/Other/Other.S02E03.mkv"))).toBeNull();
  known("TV/The Office/Season 1/The.Office.S01E02.mkv", "us");
  expect(folders.linkFor(file("TV/The Office/The.Office.S02E04.mkv"))).toBeNull();
});

describe("TMDB", () => {
  const answering = (...answers: [number, unknown][]) => {
    const asked: string[] = [];
    const waited: number[] = [];
    const tmdb = createTmdb("0123456789abcdef0123456789abcdef", {
      fetch: (url) => {
        asked.push(url);
        const [status, body] = answers.shift()!;
        return Promise.resolve(
          new Response(JSON.stringify(body), { status, headers: { "Retry-After": "2" } }),
        );
      },
      wait: (ms) => {
        waited.push(ms);
        return Promise.resolve();
      },
    });
    return { tmdb, asked, waited };
  };

  test("details use the chosen country's rating, or else the American one", async () => {
    const movie = {
      id: 603, title: "The Matrix", original_title: "The Matrix", original_language: "en",
      release_date: "1999-03-31", genres: [{ id: 1, name: "Action" }], poster_path: "/p.jpg",
      release_dates: { results: [
        { iso_3166_1: "US", release_dates: [{ certification: "" }, { certification: "R" }] },
        { iso_3166_1: "DE", release_dates: [{ certification: "16" }] },
      ] },
      runtime: 136, alternative_titles: { titles: [{ title: "Matrix" }] },
      translations: { translations: [{ data: { title: "מטריקס" } }, { data: { title: "" } }] },
    }; // prettier-ignore
    const { tmdb } = answering([200, movie], [200, movie]);
    const ref = { type: "movie", id: 603 } as const;
    expect(await tmdb.details(ref, "DE")).toMatchObject({
      year: 1999, genres: ["Action"], ratingLabel: "16", minimumAge: 16, overview: null,
      runtimeMinutes: 136, names: ["The Matrix", "The Matrix", "Matrix", "מטריקס"],
    }); // prettier-ignore
    expect(await tmdb.details(ref, "IL")).toMatchObject({ ratingLabel: "R", minimumAge: 17 });
  });

  test("it waits when told to, and reports a refused key", async () => {
    const { tmdb, waited } = answering([429, {}], [200, { results: [] }], [401, {}]);
    expect(await tmdb.search("tv", "Lost", 2004)).toEqual([]);
    expect(waited).toEqual([2000]);
    await expect(tmdb.search("tv", "Lost")).rejects.toMatchObject({ reason: "key" });
  });

  test("a series with many seasons is fetched in parts", async () => {
    const season = (n: number) => ({
      [`season/${n}`]: {
        episodes: [{ season_number: n, episode_number: 1, name: "One", air_date: "", runtime: 0 }],
      },
    });
    const { tmdb, asked } = answering([200, season(1)], [200, season(21)]);
    const all = await tmdb.episodes(
      1,
      Array.from({ length: 21 }, (_, i) => i + 1),
    );
    expect(asked).toHaveLength(2);
    expect(all).toMatchObject([{ season: 1, airDate: null, runtimeMinutes: null }, { season: 21 }]);
  });

  test("a refresh keeps what the person typed, and a removed title loses TMDB's content", async () => {
    const { newTitle } = await resolve("m.mkv", answer({}), new TitleFinder());
    const edited = { ...newTitle!, name: "My name", userFields: ["name"] };
    const fresh = refreshTitle(edited, { ...details(603, "The Matrix"), overview: "New" }, now + 5);
    expect(fresh).toMatchObject({ name: "My name", overview: "New", tmdb: { fetchedAt: now + 5 } });
    expect(fresh.tmdb!.refreshAt - now).toBeLessThan(180 * 24 * 3600 * 1000);
    expect(withoutTmdb(edited, now)).toMatchObject({ name: "My name", overview: null, tmdb: null });
  });

  test("ratings become ages", () => {
    expect(["12A", "FSK 16", "TV-14", "18+", "U", "NR"].map(ageOf)).toEqual([
      12,
      16,
      14,
      18,
      0,
      null,
    ]);
  });
});
