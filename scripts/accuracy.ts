/**
 * Asks the installed Claude Code about the difficult names in
 * packages/core/test/identify/names.tsv and compares the answers:
 *
 *   node scripts/accuracy.ts [model] [--look-up]
 *
 * It uses the sign-in and the plan of whoever runs it, so CI does not run it.
 * TVmaze and TMDB are left out, which makes the app itself more careful than this result.
 * Two other questions find the web series, and the concerts and staged musicals among what was identified before, where only
 * a mistake counts.
 * With --look-up, it also takes the second look, with the real TVmaze and a stand-in for TMDB
 * that has only the movies of names.tsv.
 */
import { spawn } from "node:child_process";
import {
  ANSWER_JSON_SCHEMA,
  TitleFinder,
  INSTRUCTIONS,
  ITEMS_PER_QUESTION,
  REVIEW_BELOW,
  RETRY_INSTRUCTIONS,
  RETRY_JSON_SCHEMA,
  CONCERTS_JSON_SCHEMA,
  CONCERT_INSTRUCTIONS,
  answerFromName,
  concertsQuestion,
  createTvmaze,
  findTitle,
  groupItems,
  lookAgain,
  normalizeName,
  placeItem,
  questionFor,
  readAnswers,
  readConcerts,
  readWebSeries,
  retryQuestionFor,
  webSeriesInstructions,
  webSeriesQuestion,
  WEB_SERIES_JSON_SCHEMA,
  type Found,
  type Looked,
  type QuestionItem,
  type Sources,
} from "../packages/core/src/index.ts";
import { cases, judge } from "../packages/core/test/identify/names-file.ts";

/** Agreed targets: see ROADMAP.md. */
const LEAST_RIGHT = 0.95;
const MOST_UNNOTICED = 0.02;

const lookUp = process.argv.includes("--look-up");
const model = process.argv.slice(2).find((word) => !word.startsWith("--")) ?? "sonnet";

function ask(
  question: string,
  instructions = INSTRUCTIONS,
  schema: object = ANSWER_JSON_SCHEMA,
): Promise<unknown> {
  // Keep these arguments the same as in apps/windows/src-tauri/src/claude.rs.
  const args = [
    ["-p", "--output-format", "json", "--model", model, "--effort", "low"],
    ["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"],
    ["--system-prompt", instructions, "--json-schema", JSON.stringify(schema)],
  ].flat();
  return new Promise((resolve, reject) => {
    const claude = spawn("claude", args, { stdio: ["pipe", "pipe", "inherit"] });
    let output = "";
    claude.stdout.on("data", (data: Buffer) => (output += data.toString()));
    claude.on("error", reject);
    claude.on("close", () => {
      try {
        const answer = JSON.parse(output);
        if (answer.is_error) throw new Error(answer.result);
        resolve(answer.structured_output);
      } catch (error) {
        reject(error);
      }
    });
    claude.stdin.end(question);
  });
}

const files = cases.map((c, index) => {
  const [rootName, ...rest] = c.path.split("/");
  return { id: String(index), rootId: rootName!, rootName: rootName!, path: rest.join("/") };
});
const items = groupItems(files);
const batches: QuestionItem[][] = [];
for (let i = 0; i < items.length; i += ITEMS_PER_QUESTION)
  batches.push(items.slice(i, i + ITEMS_PER_QUESTION));

const answers = await Promise.all(
  batches.map(async (batch) => readAnswers(await ask(questionFor(batch)), batch)),
);

const MOVIES = new Set(["movie", "concert", "musical", "short", "stand-up"]);
/** Every movie of the list once, as if TMDB had only these. */
const movies = [
  ...new Map(
    cases
      .filter(({ kind, titles }) => MOVIES.has(kind) && titles[0] !== "*")
      .map(({ titles, years }) => [`${titles[0]}|${years[0]}`, { titles, year: years[0] ?? null }]),
  ).values(),
];
const standIn: Sources["tmdb"] = {
  search: (type, name) =>
    Promise.resolve(
      movies.flatMap(({ titles, year }, id) =>
        type === "movie" &&
        titles.some((title) => normalizeName(title).includes(normalizeName(name)))
          ? [
              {
                type,
                id: id + 1,
                name: titles[0]!,
                originalName: titles[1] ?? titles[0]!,
                year,
                votes: 0,
                posterPath: null,
                overview: null,
              },
            ]
          : [],
      ),
    ),
  imdbId: () => Promise.resolve(null),
  trailers: () => Promise.resolve({ videos: [], companies: [] }),
  films: () => Promise.resolve([]),
  details: (ref) => {
    const { titles, year } = movies[ref.id - 1]!;
    return Promise.resolve({
      ref,
      name: titles[0]!,
      originalName: titles[1] ?? null,
      englishName: titles[0]!,
      listedName: null,
      year,
      language: null,
      genres: [],
      overview: null,
      minimumAge: null,
      ratingLabel: null,
      posterPath: null,
      seasons: [],
      names: titles,
      runtimeMinutes: null,
      episodeCounts: new Map(),
      external: { imdb: null, tvdb: null },
    });
  },
  episodes: () => Promise.resolve([]),
  findSeries: () => Promise.resolve(null),
};
const sources: Sources = { tmdb: standIn, tvmaze: createTvmaze(), tmdbForClaude: true };
const NOTHING: Found = { details: null, doubt: null, confirmed: false };

const looked: Looked[] = [];
for (const [index, item] of batches.flat().entries()) {
  const answer = answers.flat()[index] ?? answerFromName(item.files[0]!);
  const found = lookUp ? await findTitle(sources, item, answer, "US") : NOTHING;
  looked.push({ item, answer, found });
}
const first = looked.map((one) => ({ ...one }));
let checked = 0;
if (lookUp)
  await lookAgain(
    async (retries) => {
      checked += retries.length;
      const output = await ask(retryQuestionFor(retries), RETRY_INSTRUCTIONS, RETRY_JSON_SCHEMA);
      return readAnswers(
        output,
        retries.map(({ item }) => item),
      );
    },
    sources,
    "US",
    looked,
  );

/** The name to compare is that of the title it was linked to. */
async function judgeAll(all: Looked[], print: boolean) {
  const count = { right: 0, wrong: 0, asks: 0 };
  for (const { item, answer, found } of all) {
    const { links } = await placeItem(item, answer, found, new TitleFinder(), 0);
    const names = found.details?.names ?? [];
    for (const { fileId, link } of links) {
      const expected = cases[Number(fileId)]!;
      // Without a look-up every movie would need a review, so only Claude's own doubt counts.
      const needsReview = lookUp ? link.needsReview : answer.confidence < REVIEW_BELOW;
      const isNamed = expected.titles.some((title) =>
        names.map(normalizeName).includes(normalizeName(title)),
      );
      const given = {
        ...answer,
        ...(found.details?.year ? { year: found.details.year } : {}),
        ...(isNamed
          ? { title: expected.titles[0]! }
          : found.details && names[0]
            ? { title: names[0] }
            : {}),
      };
      const verdict = judge(expected, given, { ...link, needsReview });
      count[verdict]++;
      if (print && verdict !== "right")
        console.log(
          `${verdict.padEnd(6)} ${expected.path}\n       ${link.reviewReason} ${found.details?.name} ${found.details?.year}\n       ${JSON.stringify(answer)}`,
        );
    }
  }
  return count;
}

const count = await judgeAll(looked, true);
if (lookUp) {
  console.log(`\nBefore the second look: ${JSON.stringify(await judgeAll(first, false))}`);
  console.log(`After it:               ${JSON.stringify(count)}`);
  console.log(`Looked at again:        ${checked} of ${looked.length}`);
}

const share = (n: number) => `${((n / cases.length) * 100).toFixed(1)}%`;
console.log(`\n${cases.length} names with ${model}`);
console.log(`Right:              ${share(count.right)} (target: at least ${LEAST_RIGHT * 100}%)`);
console.log(`On the review list: ${share(count.asks)}`);
console.log(`Wrong, unnoticed:   ${share(count.wrong)} (target: at most ${MOST_UNNOTICED * 100}%)`);
if (count.right / cases.length < LEAST_RIGHT || count.wrong / cases.length > MOST_UNNOTICED)
  process.exitCode = 1;

/** The search for web series that runs once in a library from before 0.8.10. */
const single = cases.filter(({ kind }) => ["web", "short", "series", "other"].includes(kind));
const groups = readWebSeries(
  await ask(
    webSeriesQuestion(single.map(({ path }) => ({ path }))),
    webSeriesInstructions([]),
    WEB_SERIES_JSON_SCHEMA,
  ),
  single.length,
);
const groupOf = (n: number) => groups?.find(({ entries }) => entries.includes(n))?.title;
const mistakes = single.flatMap(({ path, kind, titles }, n) => {
  const group = groupOf(n);
  const isRight =
    kind === "web"
      ? titles.some((title) => normalizeName(title) === normalizeName(group ?? ""))
      : group === undefined;
  return isRight ? [] : [`${path}: ${group ?? "not found"}`];
});
console.log(`\nWeb series: ${single.length - mistakes.length} of ${single.length} placed right`);
for (const mistake of mistakes) console.log(`  ${mistake}`);
if (mistakes.length > 0) process.exitCode = 1;

/** The same for concerts and staged musicals, in a library from before 0.8.16. */
const films = cases.filter(
  ({ kind, role }) => ["movie", "concert", "musical"].includes(kind) && role === "main",
);
const concerts = readConcerts(
  await ask(
    concertsQuestion(films.map(({ path }) => path)),
    CONCERT_INSTRUCTIONS,
    CONCERTS_JSON_SCHEMA,
  ),
  films.length,
);
const placeOf = (n: number) => {
  const found = concerts?.find((one) => one.n === n && one.confidence >= REVIEW_BELOW);
  if (!found) return "movie";
  return found.isMusical ? "musical" : "concert";
};
const misplaced = films.filter(({ kind }, n) => placeOf(n) !== kind);
console.log(
  `\nConcerts and staged musicals: ${films.length - misplaced.length} of ${films.length} movies placed right`,
);
for (const { path } of misplaced) console.log(`  ${path}`);
console.log(`  ${(concerts ?? []).map(({ performer }) => performer).join(", ")}`);
if (misplaced.length > 0) process.exitCode = 1;
