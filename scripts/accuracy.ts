/**
 * Asks the installed Claude Code about the difficult names in
 * packages/core/test/identify/names.tsv and compares the answers:
 *
 *   node scripts/accuracy.ts [model]
 *
 * It uses the sign-in and the plan of whoever runs it, so CI does not run it.
 * TVmaze and TMDB are left out, which makes the app itself more careful than this result.
 */
import { spawn } from "node:child_process";
import {
  ANSWER_JSON_SCHEMA,
  TitleFinder,
  INSTRUCTIONS,
  ITEMS_PER_QUESTION,
  REVIEW_BELOW,
  answerFromName,
  groupItems,
  questionFor,
  readAnswers,
  resolveItem,
  type QuestionItem,
} from "../packages/core/src/index.ts";
import { cases, judge } from "../packages/core/test/identify/names-file.ts";

/** Agreed targets: see ROADMAP.md. */
const LEAST_RIGHT = 0.95;
const MOST_UNNOTICED = 0.02;

const model = process.argv[2] ?? "sonnet";

function ask(question: string): Promise<unknown> {
  // Keep these arguments the same as in apps/windows/src-tauri/src/claude.rs.
  const args = [
    ["-p", "--output-format", "json", "--model", model, "--effort", "low"],
    ["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"],
    ["--system-prompt", INSTRUCTIONS, "--json-schema", JSON.stringify(ANSWER_JSON_SCHEMA)],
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

const none = {
  search: () => Promise.resolve([]),
  details: () => Promise.resolve(null),
  episodes: () => Promise.resolve([]),
  findSeries: () => Promise.resolve(null),
  lookup: () => Promise.resolve(null),
};
const nothing = { tmdb: none, tvmaze: none };
const count = { right: 0, wrong: 0, asks: 0 };
for (const [index, item] of batches.flat().entries()) {
  const answer = answers.flat()[index] ?? answerFromName(item.files[0]!);
  const { links } = await resolveItem(item, answer, new TitleFinder(), nothing, "US", 0);
  for (const { fileId, link } of links) {
    const expected = cases[Number(fileId)]!;
    // Without them every movie would need a review, so only Claude's own doubt counts.
    const needsReview = answer.confidence < REVIEW_BELOW;
    const verdict = judge(expected, answer, { ...link, needsReview });
    count[verdict]++;
    if (verdict !== "right")
      console.log(`${verdict.padEnd(6)} ${expected.path}\n       ${JSON.stringify(answer)}`);
  }
}

const share = (n: number) => `${((n / cases.length) * 100).toFixed(1)}%`;
console.log(`\n${cases.length} names with ${model}`);
console.log(`Right:              ${share(count.right)} (target: at least ${LEAST_RIGHT * 100}%)`);
console.log(`On the review list: ${share(count.asks)}`);
console.log(`Wrong, unnoticed:   ${share(count.wrong)} (target: at most ${MOST_UNNOTICED * 100}%)`);
if (count.right / cases.length < LEAST_RIGHT || count.wrong / cases.length > MOST_UNNOTICED)
  process.exitCode = 1;
