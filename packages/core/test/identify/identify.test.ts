import { describe, expect, test } from "vitest";
import {
  TitleFinder,
  episodeByTitle,
  sharedEndings,
  episodeInfoSchema,
  placeItem,
  withEpisodeTitle,
  type ReviewReason,
  SeriesFolders,
  answerFromName,
  betterOf,
  chosenTitle,
  choiceFromTmdb,
  lookAgain,
  createTvmaze,
  episodesFor,
  afterCheck,
  fetchAgain,
  findTitle,
  languageCode,
  titleIdFor,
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
  titleFrom,
  withoutDetails,
  type Answer,
  type Candidate,
  type QuestionItem,
  type Sources,
  type TmdbDetails,
  type TvmazeDetails,
  type TvmazeShow,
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
    ["Harbor/Season 1/Harbor - 1x11 - Red Mill - 1x12 - Glass Barn.avi", 1, 11, 12],
    ["Harbor.S01E11.Red.Mill.S01E12.Glass.Barn.720p.mkv", 1, 11, 12],
    ["Harbor - S01E11-S01E12-S01E13.mkv", 1, 11, 13],
    // The number of another list, and a season and an episode that do not follow.
    ["Harbor - 1x11 - Red Mill (1x12).avi", 1, 11, null],
    ["Harbor - 1x11 - Red Mill - 2x12.avi", 1, 11, null],
    ["Harbor - 1x11 - Red Mill - 1x15.avi", 1, 11, null],
    ["Show s1 e2.mkv", 1, 2, null],
    ["Show.S01E02-1080p.mkv", 1, 2, null],
    ["Show.S01E02.1080p.mkv", 1, 2, null],
    ["Show S2013E22 Name.mkv", 2013, 22, null],
    ["Movie Trailers/Movie Trailers - S01E02.mkv", 1, 2, null],
    ["הנמל/עונה 8/הנמל - 8.13 - הגשר הישן (1080p).mp4", 8, 13, null],
    ["Harbor/Season 02/Harbor - 2.5 - The Old Bridge.mkv", 2, 5, null],
    ["Harbor/Season 1.5 - Shorts/Harbor - 1.5x01 - The Kite (2160p).mp4", 10015, 1, null],
    ["Harbor/Season 1.5/Harbor.S01.5E02.mkv", 10015, 2, null],
    ["Harbor/Season 1/Harbor.S01E02.DD 5.1x264.mkv", 1, 2, null],
  ])("%s", (path, season, episode, episodeEnd) => {
    expect(parseEpisode(path)).toMatchObject({ season, episode, episodeEnd });
  });

  test.each([
    "Movies/The.Matrix.1999.1080p.mkv",
    "clip 1920x1080.mp4",
    "Show/Extras/Show.S01E02.mkv",
    "Show.S01E02.Trailer.mkv",
    // A date, a version, or a part of the title.
    "Harbor/Harbor - 8.13 - The Old Bridge.mkv",
    "Harbor/Season 3/Harbor - 8.13 - The Old Bridge.mkv",
    "Harbor/Season 8/Harbor 8.13.mkv",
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

describe("episodes by their title", () => {
  const episodes = (
    [
      [1, 1, "Pilot: Part 1"],
      [1, 2, "Pilot: Part 2"],
      [1, 3, "The Big Day"],
      [1, 4, "Reunion"],
      [2, 1, "The Big Day 2049"],
      [2, 2, "Reunion"],
      [2, 3, "Léon & Co. (feat. Dana)"],
      [2, 4, "Every Famous Review"],
      [2, 5, "Episode 5"],
      [2, 6, null],
      [2, 7, "In Need of Rest"],
      [2, 8, "Let Me Out"],
    ] as const
  ).map(([season, episode, name]) => episodeInfoSchema.parse({ season, episode, name }));
  const find = (path: string, guess = {}) => {
    const found = episodeByTitle(path, ["Famous Reviews", null], episodes, guess);
    return found && [found.season, found.episode];
  };

  test.each([
    ["Famous Reviews - The Big Day.mkv", [1, 3]],
    ["Famous Reviews - The Big Day 2049.mkv", [2, 1]],
    ["Famous.Reviews.The.Big.Day.1080p.WEB-DL.x264-GRP.mkv", [1, 3]],
    ["Famous Reviews/Big Day.mkv", [1, 3]],
    ["Big Day Famous Review [abc123].mp4", [1, 3]],
    ["Famous Reviews - 2013-10-01 - The Big Day (2013).mkv", [1, 3]],
    ["Famous Reviews - Leon and Co.mkv", [2, 3]],
    ["Famous Reviews - Pilot Pt 2.mkv", [1, 2]],
    ["Famous Reviews - Every Famous Review.mkv", [2, 4]],
    ["Famous Reviews/Season 2/Reunion.mkv", [2, 2]],
    ["Famous Reviews - Reunion.mkv", null],
    ["Famous Reviews - Pilot.mkv", null],
    ["Famous Reviews - Episode 5.mkv", null],
    ["Famous Reviews - Something else.mkv", null],
    ["Famous Reviews.mkv", null],
    ["Famous Reviews (by Dana) (2008-)/02 - Famous Reviews in _Let Me Out!_ (2008).mp4", [2, 8]],
    ["Famous Reviews in The Big Day.mkv", [1, 3]],
    ["Famous Reviews in Need of Rest.mkv", [2, 7]],
    ["01 - Famous Reviews - In Need of Rest.mkv", [2, 7]],
    ["In The Big Day.mkv", null],
    ["Famous Reviews in.mkv", null],
  ])("%s", (path, expected) => expect(find(path)).toEqual(expected));

  test("where seasons are years, the year in the name tells remakes apart", () => {
    const remade = (
      [
        [2008, 3, "Dinner"],
        [2008, 4, "Let Me Out"],
        [2026, 1, "Dinner"],
        [2026, 2, "Let Me Out - 4K Remaster!"],
      ] as const
    ).map(([season, episode, name]) => episodeInfoSchema.parse({ season, episode, name }));
    const findRemade = (path: string) => {
      const found = episodeByTitle(path, ["Famous Reviews"], remade);
      return found && [found.season, found.episode];
    };
    expect(findRemade("03 - Famous Reviews in _Dinner_ (2008).mp4")).toEqual([2008, 3]);
    expect(findRemade("90 - Famous Reviews in _Dinner_ (2026).mp4")).toEqual([2026, 1]);
    expect(findRemade("Famous Reviews in _Dinner_.mp4")).toBeNull();
    // This year is that of the show.
    expect(findRemade("Famous Reviews (2008) - Dinner.mp4")).toBeNull();
    expect(findRemade("91 - Famous Reviews in _Let Me Out - 4K Remaster!_ (2026).mp4")).toBeNull();
    // No season has this year, so it says nothing.
    expect(findRemade("Famous Reviews in _Let Me Out_ (2011).mp4")).toEqual([2008, 4]);
  });

  describe("words that many files have after the title", () => {
    const tails = [
      " in 9 Minutes and Told by Cats.mp4",
      " in 9 Minutes, Told by Cats.mp4",
    ] as const;
    const names = [
      "9 Days of Rain", "A Winter Song (1951)", "The Harbor", "Red Kite", "Red Kite 2",
      "Lighthouse 2", "Old Mill 2", "Orchard 2", "Garden 2", "Station 2", "Two Rivers (1933)",
      "Two Rivers (2005)", "Snowfall", "Lantern", "Marble", "Copper", "Thistle", "Juniper",
    ]; // prettier-ignore
    const paths = names.flatMap((name) => tails.map((tail) => `Cats/${name}${tail}`));
    const listed = ["9 Days of Rain", "A Winter Story", "Red Kite", "Two Rivers", "Snowfall"];
    const findAmong = (path: string, titles = listed, all = paths) =>
      episodeByTitle(
        path,
        ["9 Minute Cats Theatre"],
        titles.map((name, i) => episodeInfoSchema.parse({ season: 1, episode: i + 1, name })),
        {},
        sharedEndings(all, ["9 Minute Cats Theatre"]),
      )?.episode ?? null;

    test.each(tails)("are left out: %s", (tail) => {
      expect(findAmong(`Cats/9 Days of Rain${tail}`)).toBe(1);
      expect(findAmong(`Cats/Red Kite${tail}`)).toBe(3);
      expect(findAmong(`Cats/Snowfall${tail}`)).toBe(5);
      expect(findAmong(`Cats/A Winter Song (1951)${tail}`, ["A Winter Song"])).toBe(1);
    });

    test.each(tails)("never lead to the wrong episode: %s", (tail) => {
      expect(findAmong(`Cats/A Winter Song (1951)${tail}`)).toBeNull();
      // Many files have "2" before the ending too, but it belongs to the title.
      expect(findAmong(`Cats/Red Kite 2${tail}`)).toBeNull();
      // Two films of one name: the list does not say which it has.
      expect(findAmong(`Cats/Two Rivers (1933)${tail}`)).toBeNull();
    });

    test("count only when they are long, common and not in the list", () => {
      const parts = ["Kite", "Mill", "Rain", "Song", "Pond", "Hill"].map((n) => `${n} Part 2.mp4`);
      expect(findAmong("Kite Part 2.mp4", ["Kite"], parts)).toBeNull();
      const path = `Cats/Snowfall${tails[0]}`;
      expect(findAmong(path, ["Snowfall"], paths.slice(0, 8))).toBeNull();
      expect(findAmong(path, ["Snowfall", "Marble in 9 Minutes and Told by Cats"])).toBeNull();
    });
  });

  test("Claude's numbers choose only between equal titles", () => {
    expect(find("Famous Reviews - Reunion.mkv", { season: 1 })).toEqual([1, 4]);
    expect(find("Famous Reviews - The Big Day.mkv", { season: 2, episode: 2 })).toEqual([1, 3]);
  });

  test("the title settles the numbers, but not a doubt about the show", async () => {
    const [one, two] = [show(5, "Famous Reviews", null), show(6, "Famous Reviews", null)];
    one.episodes = episodes;
    const sources = { tmdb: tmdbWith(), tvmaze: tvmazeWith(one, two), tmdbForClaude: true };
    const place = async (path: string, doubt: ReviewReason | null) => {
      const guess = answer({
        kind: "series", title: "Famous Reviews", confidence: 0.4, season: 9, episode: 9,
      }); // prettier-ignore
      const looked = await withEpisodeTitle(sources, {
        item: groupItems([file(path)])[0]!,
        answer: guess,
        found: { details: one, doubt, confirmed: false },
      });
      const placed = await placeItem(
        looked.item,
        looked.answer,
        looked.found,
        new TitleFinder(),
        1,
      );
      const { season, episode, reviewReason } = placed.links[0]!.link;
      return [season, episode, reviewReason];
    };
    expect(await place("Famous Reviews - The Big Day.mkv", "episodes")).toEqual([1, 3, null]);
    expect(await place("Famous Reviews - The Big Day.mkv", "several")).toEqual([1, 3, "several"]);
    expect(await place("Famous Reviews - Other.mkv", null)).toEqual([9, 9, "unsure"]);
    expect(await place("Famous Reviews S01E04 The Big Day.mkv", null)).toEqual([1, 4, "unsure"]);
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

  test("music without a picture is a music video, whatever Claude says", () => {
    const items = groupItems([file("Ada Reed/01x02 Snow.m4a"), file("Ada Reed/01x03 Rain.m4a")]);
    expect(items).toHaveLength(2);
    const answer = {
      kind: "series", web: true, role: "other-extra", title: "Snow", performer: "Ada Reed",
      season: 1, episode: 2, label: "Snow", confidence: 0.9,
    }; // prettier-ignore
    expect(readAnswers({ items: [{ n: 0, ...answer }] }, items)).toEqual([
      { kind: "music-video", role: "main", title: "Snow", performer: "Ada Reed", confidence: 0.9 },
      null,
    ]);
    expect(answerFromName(items[1]!.files[0]!)).toMatchObject({
      kind: "music-video",
      title: "01x03 Rain",
    });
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
  listedName: null,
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
  external: { imdb: null, tvdb: type === "tv" ? id : null },
});
const show = (id: number, name: string, tvdb: number | null, last = 9): TvmazeDetails => ({
  ...details(id, name, "tv"),
  ref: null, tvmaze: { id, posterPath: "1/2.jpg" }, posterPath: null, minimumAge: null, ratingLabel: null, seasons: [1],
  episodeCounts: new Map([[1, last]]), episodes: [], country: "Israel", external: { imdb: null, tvdb },
}); // prettier-ignore
const tvmazeWith = (...all: TvmazeDetails[]): Sources["tvmaze"] => ({
  search: (name) =>
    Promise.resolve(
      all
        .filter((one) => normalizeName(one.name).startsWith(normalizeName(name)))
        .map(
          (one): TvmazeShow => ({
            id: one.tvmaze.id, name: one.name, year: one.year, country: "Israel", language: "Hebrew", genres: one.genres,
            overview: one.overview, weight: 50, posterPath: null,
          }),
        ),
    ),
  details: (id) => Promise.resolve(all.find((one) => one.tvmaze.id === id) ?? null),
  lookup: ({ tvdb }) =>
    Promise.resolve(all.find((one) => tvdb && one.external.tvdb === tvdb)?.tvmaze.id ?? null),
}); // prettier-ignore
const tmdbWith = (...all: TmdbDetails[]): Sources["tmdb"] => ({
  search: (type: string, query: string) =>
    Promise.resolve(
      all
        .filter((d) => d.ref.type === type && normalizeName(d.name) === normalizeName(query))
        .map((d) => ({
          ...candidate(d.ref.id, d.name, d.year),
          type: d.ref.type,
          originalName: d.originalName ?? d.name,
        })),
    ),
  details: (ref: { id: number }) => Promise.resolve(all.find((d) => d.ref.id === ref.id) ?? null),
  findSeries: ({ tvdb }) =>
    Promise.resolve(all.find((d) => tvdb && d.external.tvdb === tvdb)?.ref ?? null),
  episodes: () => Promise.resolve([]),
  films: () => Promise.resolve([]),
  imdbId: () => Promise.resolve(null),
  trailers: () => Promise.resolve({ videos: [], companies: [] }),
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
) =>
  resolveItem(
    groupItems([file(path)])[0]!,
    a,
    catalog,
    { tmdb, tvmaze: tvmazeWith(), tmdbForClaude: true },
    "US",
    now,
  );

describe("a folder with only the repeats of a show", () => {
  const episode = (number: number, name: string) => ({
    season: 1, episode: number, name, airDate: null, overview: null, runtimeMinutes: null,
  }); // prettier-ignore
  const findIn = (...names: string[]) => {
    const mills = { ...show(7, "Mills", null), episodes: names.map((name, i) => episode(i + 1, name)) }; // prettier-ignore
    const sources = { tmdb: tmdbWith(), tvmaze: tvmazeWith(mills), tmdbForClaude: true };
    const item = groupItems([file("Mills Revisited/Mills Revisited - 8x40 - Harbor.mkv")])[0]!;
    return findTitle(sources, item, answer({ kind: "series", title: "Mills Revisited", year: 2009 }), "US"); // prettier-ignore
  };

  test("is that show when its list has the repeats", async () => {
    const found = await findIn("Harbor", "Revisited - Harbor");
    expect(found).toMatchObject({ details: { name: "Mills" }, doubt: null });
    // Claude need not choose, because the list proves it.
    expect(found.choices).toBeUndefined();
  });

  test("is not that show without them", async () => {
    expect(await findIn("Harbor", "Valley")).toMatchObject({ details: null, doubt: "not-found" });
  });
});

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
    findTitle({ tmdb, tvmaze: tvmazeWith(), tmdbForClaude: true }, item, a, "US");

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

  test("Claude chooses between movies that the length does not settle", async () => {
    const both = [
      { ...movie(1, "Crash", 1996, 100), originalName: "Krash", posterPath: "/secret.jpg" },
      movie(2, "Crash", 2004, 112),
    ];
    const crash = answer({ title: "Crash" });
    delete crash.year;
    const look = async (length: number, choice: string, tmdbForClaude = true) => {
      const sources = { tmdb: tmdbWith(...both), tvmaze: tvmazeWith(), tmdbForClaude };
      const one = minutes("Cronenberg/Crash.mkv", length);
      const looked = [
        { item: one, answer: crash, found: await findTitle(sources, one, crash, "US") },
      ];
      const asked: string[] = [];
      await lookAgain(
        (retries) => {
          asked.push(retryQuestionFor(retries));
          return Promise.resolve([{ ...crash, choice }]);
        },
        sources, "US", looked,
      ); // prettier-ignore
      return { asked, found: looked[0]!.found };
    };
    const { asked, found } = await look(106, "m1");
    expect(found).toMatchObject({ details: { ref: { id: 1 } }, doubt: null });
    // These fields and nothing else of TMDB's.
    expect((JSON.parse(asked[0]!) as { choices: unknown }[])[0]!.choices).toEqual([
      { key: "m1", name: "Crash", originalName: "Krash", year: 1996 },
      { key: "m2", name: "Crash", year: 2004 },
    ]);
    expect((await look(106, "none")).found.doubt).toBe("several");
    // Turned off, or not needed because the length fits only one of them.
    expect((await look(106, "m1", false)).asked).toEqual([]);
    expect((await look(112, "m1")).asked).toEqual([]);
    // The length still counts.
    expect((await look(20, "m2")).found.doubt).toBe("length");
  });

  test("Claude gets only the title and the year of a TMDB result", () => {
    const all = {
      ...candidate(1, "Dune", 2021),
      originalName: "Dune",
      overview: "x",
      posterPath: "/x",
    };
    expect(choiceFromTmdb(all)).toEqual({ key: "m1", name: "Dune", year: 2021 });
  });

  test("without choices, the second question has only the first answer", () => {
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
    expect(movie.titleId).toBe(await titleIdFor({ ref: { type: "movie", id: 603 } }));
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
    expect(found).toMatchObject({ newTitle: { kind: "series" }, details: { seasons: [0, 1] } });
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
      backdrop_path: "/wide.jpg",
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
      year: 1999, genres: ["Action"], artPath: "/wide.jpg", ratingLabel: "16", minimumAge: 16, overview: null,
      runtimeMinutes: 136, names: ["The Matrix", "The Matrix", "Matrix", "מטריקס"],
    }); // prettier-ignore
    expect(await tmdb.details(ref, "IL")).toMatchObject({ ratingLabel: "R", minimumAge: 17 });
  });

  const crew = (job: string, name: string) => ({ job, name });
  test("people are saved by what they did, the leading actors first", async () => {
    const credits = {
      cast: [{ name: "Second", order: 1 }, { name: "First", order: 0 }, { name: "" }],
      crew: [
        crew("Director", "One"), crew("Director", "Two"), crew("Screenplay", "One"),
        crew("Story", "Three"), crew("Writer", "One"), crew("Novel", "Author"), crew("Producer", "Four"),
      ],
    }; // prettier-ignore
    const { tmdb, asked } = answering(
      [200, { id: 1, title: "Kite", credits }],
      [200, { id: 2, name: "Show", credits, created_by: [{ name: "Maker" }] }],
      [200, { id: 3, title: "Long", credits: { cast: Array.from({ length: 80 }, (_, i) => ({ name: `Actor ${i}`, order: i })) } }],
    ); // prettier-ignore
    const people = async (type: "movie" | "tv", id: number) =>
      (await tmdb.details({ type, id }, "US"))!.people!;
    expect(await people("movie", 1)).toEqual({
      directors: ["One", "Two"],
      writers: ["One", "Three"],
      actors: ["First", "Second"],
    });
    expect(asked[0]).toContain("credits");
    expect(await people("tv", 2)).toEqual({
      directors: [],
      writers: ["Maker"],
      actors: ["First", "Second"],
    });
    expect((await people("movie", 3)).actors).toHaveLength(15);
  });

  test("a film series lists its movies, also those without a date", async () => {
    const { tmdb, asked } = answering([
      200,
      { parts: [
        { id: 1, title: "Lantern", release_date: "1976-05-01", poster_path: "/1.jpg" },
        { id: 2, name: "Lantern II", release_date: "" }, // TMDB's description says "name"
        { id: "damaged" },
      ] },
    ], [404, {}]); // prettier-ignore
    expect(await tmdb.films(7)).toEqual([
      { id: 1, name: "Lantern", date: "1976-05-01", posterPath: "/1.jpg" },
      { id: 2, name: "Lantern II", date: null, posterPath: null },
    ]);
    expect(asked[0]).toContain("/3/collection/7?");
    expect(await tmdb.films(8)).toEqual([]);
  });

  test("a running series is looked up again sooner than one that ended", async () => {
    const lost = { id: 1, name: "Lost", seasons: [] };
    const { tmdb } = answering(
      [200, { ...lost, status: "Returning Series" }],
      [200, { ...lost, status: "Ended" }],
    );
    const days = async (id: number) => {
      const found = (await tmdb.details({ type: "tv", id }, "US"))!;
      return titleFrom("series", found, 0).tmdb!.refreshAt / 86_400_000;
    };
    expect(await days(1)).toBe(3);
    expect(await days(2)).toBe(30);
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
    expect(edited.people).toEqual({ directors: [], writers: [], actors: [] });
    const fresh = refreshTitle(edited, { ...details(603, "The Matrix"), overview: "New" }, now + 5);
    expect(fresh).toMatchObject({ name: "My name", overview: "New", tmdb: { fetchedAt: now + 5 } });
    expect(fresh.tmdb!.refreshAt - now).toBeLessThan(180 * 24 * 3600 * 1000);
    expect(withoutDetails(edited, now)).toMatchObject({
      name: "My name",
      overview: null,
      people: null,
      tmdb: null,
    });
  });

  test("a movie's film series is kept, and Claude's only where TMDB has none", async () => {
    const rocky = { name: "Rocky", tmdbId: 1575, posterPath: null };
    const raw = { id: 1367, title: "Rocky II", belongs_to_collection: { id: 1575, name: "Rocky Collection" } }; // prettier-ignore
    const { tmdb } = answering([200, raw]);
    const known = await tmdb.details({ type: "movie", id: 1367 }, "US");
    expect(known!.filmSeries).toEqual(rocky);

    const a = answer({ filmSeries: "Matrix" });
    const save = async (one: TmdbDetails) =>
      (await resolve("m.mkv", a, new TitleFinder(), tmdbWith(one))).newTitle!;
    const matrix = details(603, "The Matrix");
    const named = await save(matrix);
    expect(named.filmSeries).toMatchObject({ name: "Matrix", tmdbId: null });
    expect(refreshTitle(named, matrix, now).filmSeries).toMatchObject({ name: "Matrix" });
    expect((await save({ ...matrix, filmSeries: rocky })).filmSeries).toEqual(rocky);
  });

  test("the same question is sent once", async () => {
    const { tmdb, asked } = answering([200, { results: [] }]);
    await Promise.all([tmdb.search("movie", "Alien", 1979), tmdb.search("movie", "Alien", 1979)]);
    expect(asked).toHaveLength(1);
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

describe("series", () => {
  const lost = answer({ kind: "series", title: "Lost" });
  const item = (...names: string[]) =>
    groupItems(names.map((name) => file(`Lost/Lost.${name}.mkv`)))[0]!;
  const tmdbLost = {
    ...details(4607, "Lost", "tv"),
    originalName: "אבודים",
    genres: ["TMDB genre"],
    people: { directors: [], writers: ["TMDB writer"], actors: ["TMDB actor"] },
  };

  test("the English name comes first, and the one in TVmaze stays as another name", async () => {
    const japanese = { originalName: "山賊の娘ローニャ", language: "ja" };
    const find = async (tvmaze: Partial<TvmazeDetails>, tmdb: Partial<TmdbDetails> | null) => {
      const name = tvmaze.name!;
      const sources = {
        tmdb: tmdbWith(...(tmdb ? [{ ...details(7, name, "tv"), ...tmdb }] : [])),
        tvmaze: tvmazeWith({ ...show(1, name, 7), language: "ja", ...tvmaze }),
        tmdbForClaude: true,
      };
      const found = await findTitle(sources, item("S01E01"), { ...lost, title: name }, "US");
      const { name: shown, listedName } = found.details!;
      return [shown, listedName];
    };
    const [listed, english] = ["Sanzoku no Musume Ronja", "Ronja the Robber's Daughter"];
    expect(
      await find({ name: listed, englishName: "Ronja" }, { ...japanese, name: english }),
    ).toEqual([english, listed]);
    // An odd other name in TVmaze never replaces the usual one.
    const squid = { name: "Squid Game", englishName: "Round Six", language: "ko" };
    const korean = { name: "Squid Game", originalName: "오징어 게임", language: "ko" };
    expect(await find(squid, korean)).toEqual(["Squid Game", null]);
    expect(await find(squid, null)).toEqual(["Squid Game", null]);
    // Without an English name TMDB gives the original one.
    const original = { name: "山賊の娘ローニャ", ...japanese };
    expect(await find({ name: listed }, original)).toEqual([listed, null]);
    const spanish = { name: "Reina Roja", englishName: "Red Queen", language: "es" };
    const same = { name: "Reina Roja", originalName: "Reina Roja", language: "es" };
    expect(await find(spanish, same)).toEqual(["Red Queen", "Reina Roja"]);
    expect(await find(spanish, null)).toEqual(["Red Queen", "Reina Roja"]);
    // An English show keeps the name that it has in TVmaze.
    expect(
      await find({ name: "Lost", language: "en" }, { name: "Lost!", originalName: "L" }),
    ).toEqual(["Lost", null]);
  });

  test("TVmaze has the show, and TMDB only adds what it lacks", async () => {
    const sources = {
      tmdb: tmdbWith(tmdbLost),
      tvmaze: tvmazeWith({
        ...show(123, "Lost", 4607),
        people: { directors: [], writers: [], actors: ["Evangeline Lilly"] },
      }),
      tmdbForClaude: true,
    };
    const found = await findTitle(sources, item("S01E01"), lost, "US");
    expect(found).toMatchObject({
      doubt: null,
      confirmed: true,
      details: {
        tvmaze: { id: 123 }, ref: { id: 4607 }, genres: ["Drama"], originalName: "אבודים", ratingLabel: "PG-13",
        people: { writers: ["TMDB writer"], actors: ["Evangeline Lilly"] },
      },
      choices: [{ key: "v123" }],
    }); // prettier-ignore
    // Claude may see TVmaze's content, but none of TMDB's.
    const question = retryQuestionFor([
      { item: item("S01E01"), previous: lost, choices: found.choices },
    ]);
    expect(question).toContain('"key":"v123"');
    for (const secret of ["אבודים", "TMDB genre", "TMDB writer", "PG-13", "4607"])
      expect(question).not.toContain(secret);

    const { newTitle, titleId } = await resolveItem(
      item("S01E01"), lost, new TitleFinder(), sources, "US", now,
    ); // prettier-ignore
    expect(newTitle).toMatchObject({
      kind: "series",
      tmdb: { type: "tv", id: 4607 },
      tvmaze: { id: 123, posterPath: "1/2.jpg", refreshAt: null },
    });
    // A page that was made from TMDB earlier is used on.
    const catalog = new TitleFinder();
    const old = { kind: "series", name: "Lost", originalName: null, englishName: null, year: 2004, performer: null } as const; // prettier-ignore
    catalog.add("old", { ...old, tmdb: "t4607", tvmaze: null });
    expect(await resolveItem(item("S01E01"), lost, catalog, sources, "US", now)).toMatchObject({
      titleId: "old",
      newTitle: null,
    });
    // But not one of another show that TMDB has as the same.
    catalog.add("old", { ...old, tmdb: "t4607", tvmaze: 99 });
    expect((await resolveItem(item("S01E01"), lost, catalog, sources, "US", now)).titleId).toBe(
      titleId,
    );
  });

  test("a show that TVmaze does not have, or numbers differently, comes from TMDB", async () => {
    const long = { ...tmdbLost, episodeCounts: new Map([[1, 100]]) };
    const find = (...shows: TvmazeDetails[]) =>
      findTitle(
        { tmdb: tmdbWith(long), tvmaze: tvmazeWith(...shows), tmdbForClaude: true },
        item("S01E70", "S01E71"),
        lost,
        "US",
      );
    for (const found of [await find(), await find(show(123, "Lost", 4607))]) {
      expect(found).toMatchObject({ doubt: null, confirmed: true, details: { ref: { id: 4607 } } });
      expect(found.details!.tvmaze).toBeUndefined();
    }
  });

  test("the wide picture comes from TMDB, or else from TVmaze", async () => {
    const artOf = async (tmdbArt: string | null) => {
      const found = await findTitle(
        {
          tmdb: tmdbWith({ ...tmdbLost, artPath: tmdbArt }),
          tvmaze: tvmazeWith({ ...show(123, "Lost", 4607), artPath: "1/3.jpg" }),
          tmdbForClaude: true,
        },
        item("S01E01"),
        lost,
        "US",
      );
      return found.details!.artPath;
    };
    expect(await artOf("/wide.jpg")).toBe("/wide.jpg");
    expect(await artOf(null)).toBe("1/3.jpg");
  });

  test("a name that only TMDB knows still leads to the show in TVmaze", async () => {
    const tmdb = tmdbWith({ ...tmdbLost, name: "Avudim" });
    const found = await findTitle(
      { tmdb, tvmaze: tvmazeWith(show(123, "Lost", 4607)), tmdbForClaude: true },
      item("S01E01"),
      answer({ kind: "series", title: "Avudim" }),
      "US",
    );
    expect(found).toMatchObject({ doubt: null, details: { name: "Lost", tvmaze: { id: 123 } } });
  });

  test("an older title moves to TVmaze when the numbers of its files allow it", async () => {
    const long = { ...tmdbLost, episodeCounts: new Map([[1, 100]]) };
    const sources = {
      tmdb: tmdbWith(long),
      tvmaze: tvmazeWith(show(123, "Lost", 4607)),
      tmdbForClaude: true,
    };
    const again = (episode: number) =>
      fetchAgain(sources, { tmdb: long.ref, tvmaze: null }, [{ season: 1, episode }], "US");
    const moved = (await again(5))!;
    expect(moved.tvmaze?.id).toBe(123);
    expect(await episodesFor(sources, moved)).toBe(moved.episodes);
    const kept = (await again(70))!;
    expect(kept.tvmaze).toBeUndefined();

    const { newTitle } = await resolve("Lost.S01E01.mkv", lost, new TitleFinder(), tmdbWith(long));
    const edited = { ...newTitle!, name: "Mine", userFields: ["name"] };
    expect(refreshTitle(edited, moved, now)).toMatchObject({ name: "Mine", tvmaze: { id: 123 } });
    expect(refreshTitle(edited, kept, now).tvmaze).toMatchObject({ id: null });
  });

  describe("a series that came back as another show", () => {
    const seasons = (id: number, from: number, counts: number[], more: object = {}) => ({
      ...show(id, "Harbor", null),
      year: from,
      isEnded: true,
      episodeCounts: new Map(counts.map((count, i) => [i + 1, count])),
      episodes: counts.flatMap((count, i) =>
        Array.from({ length: count }, (_, n) =>
          episodeInfoSchema.parse({
            season: i + 1, episode: n + 1, name: `Tale ${id}.${i + 1}.${n + 1}`, airDate: `${from + i}-01-0${n + 1}`,
          }),
        ),
      ),
      ...more,
    }); // prettier-ignore
    const old = seasons(1, 2001, [3, 3]);
    const again = async (files: number[][], ...others: TvmazeDetails[]) =>
      (await fetchAgain(
        { tmdb: tmdbWith(), tvmaze: tvmazeWith(old, ...others), tmdbForClaude: true },
        { tmdb: null, tvmaze: { id: 1 } },
        files.map(([season, episode]) => ({ season: season!, episode: episode! })),
        "US",
      ))!;
    const back = seasons(2, 2020, [2, 2], { isEnded: false });

    test("its episodes follow with seasons that go on counting", async () => {
      const found = await again([[1, 1], [3, 1], [4, 2]], back); // prettier-ignore
      expect(found.episodes).toHaveLength(10);
      expect(found.episodes!.at(-1)).toMatchObject({ season: 4, episode: 2, name: "Tale 2.2.2" });
      expect(found.isEnded).toBe(false);
      expect(found.tvmaze?.id).toBe(1);
      expect(found.episodeCounts.get(3)).toBe(2);
    });

    test("nothing is added without files of it, or when another show could be meant", async () => {
      const same = async (files: number[][], ...others: TvmazeDetails[]) =>
        expect((await again(files, ...others)).episodes).toHaveLength(6);
      await same([[2, 3]], back);
      await same([[3, 1]]);
      await same([[3, 1]], back, seasons(3, 2021, [2]));
      await same([[3, 1]], { ...back, country: "France" });
      await same([[3, 1]], { ...back, language: "fr" });
      await same([[3, 1]], { ...back, year: 1990 });
      await same([[3, 1]], { ...back, name: "Harbor Lights" });
      await same([[9, 1], [9, 2]], back); // prettier-ignore
    });
  });

  test("the version of another country is not taken when Claude says that none is right", async () => {
    const german = { ...show(1, "Harbor", null), language: "de" };
    const sources = { tmdb: tmdbWith(), tvmaze: tvmazeWith(german), tmdbForClaude: true };
    const first = answer({ kind: "series", title: "Harbor", year: 1998, language: "de" });
    const look = async (second: Partial<Answer>) => {
      const one = groupItems([file("הנמל/עונה 1/הנמל - 1.01 - הגשר הישן.mp4")])[0]!;
      const found = await findTitle(sources, one, first, "US");
      expect(found.details?.tvmaze?.id).toBe(1);
      const looked = [{ item: one, answer: first, found }];
      const again = answer({ kind: "series", title: "Harbor", ...second });
      await lookAgain(() => Promise.resolve([again]), sources, "US", looked);
      const { newTitle, links } = await placeItem(
        one,
        looked[0]!.answer,
        looked[0]!.found,
        new TitleFinder(),
        now,
      );
      return { newTitle, link: links[0]!.link };
    };
    const { year: _, ...own } = answer({ title: "הנמל", language: "he", choice: "none" });
    const { newTitle, link } = await look({ ...own, kind: "series", year: undefined });
    expect(newTitle).toMatchObject({ name: "הנמל", language: "he", year: null, tvmaze: null });
    expect(link).toMatchObject({ season: 1, episode: 1, needsReview: true });
    // Under the same name, looking for it again would only find the same show.
    const same = await look({ language: "he", choice: "none", year: 2010 });
    expect(same.newTitle).toMatchObject({ name: "Harbor", tvmaze: null });
    // Without another language, the show stays and a person looks at it.
    expect((await look({ language: "de", choice: "none" })).newTitle?.tvmaze?.id).toBe(1);
    expect((await look({ language: "he", choice: "v1" })).newTitle?.tvmaze?.id).toBe(1);
  });

  test("Claude's choice settles a doubt about the name, but not about the episodes", async () => {
    const first = (doubt: "several" | "episodes" | null, id = 1) => ({
      answer: lost,
      found: { details: show(id, "Lost", null), doubt, confirmed: false },
    });
    const same = { answer: { ...lost, confidence: 0.9 }, found: null };
    expect(afterCheck(first("several"), same, true).found.doubt).toBeNull();
    expect(afterCheck(first("episodes"), same, true).found.doubt).toBe("episodes");

    const sources = {
      tmdb: tmdbWith(),
      tvmaze: tvmazeWith(show(1, "Lost", null), show(2, "Lost", null, 1)),
      tmdbForClaude: true,
    };
    const other = {
      answer: lost,
      found: await chosenTitle(sources, item("S01E01"), lost, "v2", "US"),
    };
    expect(afterCheck(first("several"), other, false).found.details!.tvmaze!.id).toBe(2);
    // The show it chose does not have this episode, and the first one was clear.
    const bad = {
      answer: lost,
      found: await chosenTitle(sources, item("S01E05"), lost, "v2", "US"),
    };
    expect(afterCheck(first(null), bad, false).found).toMatchObject({
      details: { tvmaze: { id: 1 } },
      doubt: "disagreed",
    });
    expect(afterCheck(first(null), { answer: lost, found: null }, false).found.doubt).toBe(
      "disagreed",
    );
  });
});

describe("TVmaze", () => {
  const raw = {
    id: 526, name: "Shtisel", type: "Scripted", language: "Hebrew", genres: ["Drama", "Science-Fiction"],
    premiered: "2013-06-29", weight: 80, network: { country: { name: "Israel" } }, webChannel: null,
    externals: { tvrage: null, thetvdb: 271067, imdb: "tt3069894" },
    image: { medium: "https://static.tvmaze.com/uploads/images/medium_portrait/481/1204342.jpg" },
    summary: "<p>A <b>father</b> &amp; son</p>",
  }; // prettier-ignore
  const answering = (...answers: [number, unknown][]) => {
    const asked: string[] = [];
    const waited: number[] = [];
    const tvmaze = createTvmaze({
      fetch: (url) => {
        asked.push(url);
        const [status, body] = answers.shift()!;
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      },
      wait: (ms) => {
        waited.push(ms);
        return Promise.resolve();
      },
    });
    return { tvmaze, asked, waited };
  };

  test("a show is read with its episodes, without the specials", async () => {
    const pictures = "https://static.tvmaze.com/uploads/images/original_untouched";
    const episode = {
      season: 2,
      number: 3,
      name: "Three",
      airdate: "",
      runtime: 45,
      summary: null,
    };
    const { tvmaze, asked } = answering(
      [200, [{ score: 1, show: raw }, { show: { id: "?" } }]],
      [200, { ...raw, _embedded: {
        akas: [{ name: "The Shtisels", country: null }, { name: "Shtisl", country: { name: "Israel" } }, { name: "שטיסל", country: { name: "Israel" } }],
        episodes: [episode, { ...episode, number: null }],
        cast: [{ person: { name: "Michael Aloni" } }, { person: { name: "Michael Aloni" } }],
        images: [
          { type: "poster", main: true, resolutions: { original: { url: `${pictures}/1/1.jpg` } } },
          { type: "background", main: false, resolutions: { original: { url: `${pictures}/1/2.jpg` } } },
          { type: "background", main: true, resolutions: { original: { url: `${pictures}/1/3.jpg` } } },
        ],
        crew: [{ type: "Creator", person: { name: "Ori Elon" } }, { type: "Producer", person: { name: "Dikla Barkai" } }],
      } }],
    ); // prettier-ignore
    expect(await tvmaze.search("Shtisel")).toEqual([
      {
        id: 526, name: "Shtisel", year: 2013, country: "Israel", language: "Hebrew", weight: 80,
        genres: ["Drama", "Science Fiction"], overview: "A father & son", posterPath: "481/1204342.jpg",
      },
    ]); // prettier-ignore
    for (let i = 0; i < 2; i++)
      expect(await tvmaze.details(526)).toMatchObject({
        name: "Shtisel", originalName: "שטיסל", englishName: "The Shtisels", language: "he", year: 2013, external: { tvdb: 271067 },
        artPath: "1/3.jpg",
        episodes: [{ season: 2, episode: 3, airDate: null, runtimeMinutes: 45 }],
        episodeCounts: new Map([[2, 3]]),
        people: { directors: [], writers: ["Ori Elon"], actors: ["Michael Aloni"] },
      }); // prettier-ignore
    expect(asked).toHaveLength(2);
  });

  test("it keeps to the allowed pace, and waits when TVmaze is busy", async () => {
    const { tvmaze, waited } = answering(
      [429, {}],
      ...Array.from({ length: 20 }, () => [404, {}] as [number, unknown]),
    );
    for (let id = 1; id <= 20; id++) expect(await tvmaze.details(id)).toBeNull();
    expect(waited).toContain(2000);
    expect(waited.filter((ms) => ms > 5000).length).toBeGreaterThan(0);
  });

  test("the names of languages become codes", () => {
    expect(["Hebrew", "English", "Norwegian", "Klingon-ish", null].map(languageCode)).toEqual([
      "he",
      "en",
      "no",
      null,
      null,
    ]);
  });
});
