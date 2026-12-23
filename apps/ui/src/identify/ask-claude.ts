import {
  ANSWER_JSON_SCHEMA,
  INSTRUCTIONS,
  RETRY_INSTRUCTIONS,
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

export const askClaude = (items: QuestionItem[]) => ask(INSTRUCTIONS, questionFor(items), items);

/** Asks for another reading of names whose first answer could not be confirmed. */
export const askClaudeAgain = (retries: Retry[]) =>
  ask(
    RETRY_INSTRUCTIONS,
    retryQuestionFor(retries),
    retries.map(({ item }) => item),
  );

async function ask(
  instructions: string,
  question: string,
  items: QuestionItem[],
): Promise<(Answer | null)[]> {
  let output: string;
  try {
    output = await native.askClaude({
      model: getLocalSettings().identification.model,
      instructions,
      schema: JSON.stringify(ANSWER_JSON_SCHEMA),
      question,
    });
  } catch (error) {
    const message = String(error);
    if (message === "claude-not-installed")
      throw new IdentifyError("not-installed", "Claude Code was not found on this PC.");
    throw new IdentifyError("failed", message);
  }
  return readAnswers(readClaudeOutput(output), items);
}
