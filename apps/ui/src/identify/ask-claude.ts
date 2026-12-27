import {
  ANSWER_JSON_SCHEMA,
  CONCERTS_JSON_SCHEMA,
  CONCERT_INSTRUCTIONS,
  INSTRUCTIONS,
  PAGES_INSTRUCTIONS,
  PAGES_JSON_SCHEMA,
  RETRY_INSTRUCTIONS,
  RETRY_JSON_SCHEMA,
  WEB_SERIES_JSON_SCHEMA,
  PERFORMER_INSTRUCTIONS,
  PERFORMERS_JSON_SCHEMA,
  concertsQuestion,
  performersQuestion,
  questionFor,
  retryQuestionFor,
  readAnswers,
  pagesQuestion,
  readConcerts,
  readPerformers,
  readPages,
  readWebSeries,
  webSeriesInstructions,
  webSeriesQuestion,
  withKnownWebSeries,
  type Answer,
  type FoundConcert,
  type UnnamedConcert,
  type NamedTitle,
  type QuestionItem,
  type Retry,
  type WebEntry,
  type WebGroup,
} from "@vlm/core";
import { getLocalSettings } from "../local-settings.ts";
import { native } from "../platform.ts";
import { IdentifyError } from "./problem.ts";

/** Reads what `claude -p --output-format json` printed. */
export function readClaudeOutput(output: string): unknown {
  let result: Record<string, unknown>;
  try {
    // A warning can come before the result, which is one line.
    result = JSON.parse(output.slice(output.lastIndexOf("\n{") + 1)) as Record<string, unknown>;
  } catch {
    throw new IdentifyError(
      "failed",
      `Claude Code gave an unexpected answer: ${output.slice(0, 200)}`,
    );
  }
  if (!result.is_error) return result.structured_output;

  const message = typeof result.result === "string" ? result.result : "Claude Code failed.";
  if (
    result.api_error === "no_credential" ||
    result.api_error_status === 401 ||
    /not logged in|\/login|authenticat|invalid api key/i.test(message)
  )
    throw new IdentifyError("signed-out", message);
  if (result.api_error_status === 429 || /limit/i.test(message))
    throw new IdentifyError("claude-limit", message);
  throw new IdentifyError("failed", message);
}

/** `webSeries` are the names of those in the library. */
export const askClaude = (items: QuestionItem[], webSeries: string[]) =>
  askItems(
    withKnownWebSeries(INSTRUCTIONS, webSeries),
    ANSWER_JSON_SCHEMA,
    questionFor(items),
    items,
  );

/** Asks to check the titles that were found, and to read names again that were not. */
export const askClaudeAgain = (retries: Retry[]) =>
  askItems(
    RETRY_INSTRUCTIONS,
    RETRY_JSON_SCHEMA,
    retryQuestionFor(retries),
    retries.map(({ item }) => item),
  );

const askItems = async (
  instructions: string,
  schema: object,
  question: string,
  items: QuestionItem[],
): Promise<(Answer | null)[]> => readAnswers(await ask(instructions, schema, question), items);

/** Asks which of these videos and series are web series. */
export async function askWebSeries(entries: WebEntry[], webSeries: string[]): Promise<WebGroup[]> {
  const question = webSeriesQuestion(entries);
  const instructions = webSeriesInstructions(webSeries);
  const output = await ask(instructions, WEB_SERIES_JSON_SCHEMA, question);
  const groups = readWebSeries(output, entries.length);
  if (!groups) throw new IdentifyError("failed", "Claude Code gave an unexpected answer.");
  return groups;
}

/** Asks which of these movies are concerts or staged musicals. */
export async function askConcerts(paths: string[]): Promise<FoundConcert[]> {
  const output = await ask(CONCERT_INSTRUCTIONS, CONCERTS_JSON_SCHEMA, concertsQuestion(paths));
  const concerts = readConcerts(output, paths.length);
  if (!concerts) throw new IdentifyError("failed", "Claude Code gave an unexpected answer.");
  return concerts;
}

/** Asks whose concerts these are. */
export async function askPerformers(concerts: UnnamedConcert[]): Promise<(string | null)[]> {
  const question = performersQuestion(concerts);
  const output = await ask(PERFORMER_INSTRUCTIONS, PERFORMERS_JSON_SCHEMA, question);
  const performers = readPerformers(output, concerts.length);
  if (!performers) throw new IdentifyError("failed", "Claude Code gave an unexpected answer.");
  return performers;
}

/** Searches the web for pages with the posters of these titles. */
export async function askPages(titles: NamedTitle[]): Promise<string[][]> {
  const question = pagesQuestion(titles);
  const output = await ask(PAGES_INSTRUCTIONS, PAGES_JSON_SCHEMA, question, true);
  const pages = readPages(output, titles.length);
  if (!pages) throw new IdentifyError("failed", "Claude Code gave an unexpected answer.");
  return pages;
}

async function ask(
  instructions: string,
  schema: object,
  question: string,
  search = false,
): Promise<unknown> {
  let output: string;
  try {
    output = await native.askClaude({
      model: getLocalSettings().identification.model,
      instructions,
      schema: JSON.stringify(schema),
      question,
      search,
    });
  } catch (error) {
    const message = String(error);
    if (message === "claude-not-installed")
      throw new IdentifyError("not-installed", "Claude Code was not found on this PC.");
    throw new IdentifyError("failed", message);
  }
  return readClaudeOutput(output);
}
