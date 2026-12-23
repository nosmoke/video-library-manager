import {
  ANSWER_JSON_SCHEMA,
  INSTRUCTIONS,
  RETRY_INSTRUCTIONS,
  RETRY_JSON_SCHEMA,
  questionFor,
  retryQuestionFor,
  readAnswers,
  type Answer,
  type QuestionItem,
  type Retry,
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

export const askClaude = (items: QuestionItem[]) =>
  ask(INSTRUCTIONS, ANSWER_JSON_SCHEMA, questionFor(items), items);

/** Asks to check the titles that were found, and to read names again that were not. */
export const askClaudeAgain = (retries: Retry[]) =>
  ask(
    RETRY_INSTRUCTIONS,
    RETRY_JSON_SCHEMA,
    retryQuestionFor(retries),
    retries.map(({ item }) => item),
  );

const ask = async (
  instructions: string,
  schema: object,
  question: string,
  items: QuestionItem[],
): Promise<(Answer | null)[]> =>
  readAnswers(await askForOutput(instructions, schema, question), items);

/** The structured output, which still has to be checked. */
export async function askForOutput(
  instructions: string,
  schema: object,
  question: string,
): Promise<unknown> {
  let output: string;
  try {
    output = await native.askClaude({
      model: getLocalSettings().identification.model,
      instructions,
      schema: JSON.stringify(schema),
      question,
    });
  } catch (error) {
    const message = String(error);
    if (message === "claude-not-installed")
      throw new IdentifyError("not-installed", "Claude Code was not found on this PC.");
    throw new IdentifyError("failed", message);
  }
  return readClaudeOutput(output);
}
