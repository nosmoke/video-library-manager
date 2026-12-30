/** The second look: Claude checks what was found, and reads names again where nothing fits. */
import {
  afterCheck,
  betterOf,
  chosenTitle,
  deservesCheck,
  deservesRetry,
  findTitle,
  isForeignVersion,
  isSameTitle,
  NOTHING,
  type Found,
  type Sources,
} from "./check.ts";
import { choiceKeysOf } from "./choices.ts";
import { ITEMS_PER_QUESTION, type Answer, type QuestionItem, type Retry } from "./claude.ts";

export interface Looked {
  item: QuestionItem;
  answer: Answer;
  found: Found;
}

/** Changes the entries of `looked` for which the second answer is better. */
export async function lookAgain(
  askAgain: (retries: Retry[]) => Promise<(Answer | null)[]>,
  sources: Sources,
  country: string,
  looked: Looked[],
): Promise<void> {
  const open = looked.filter(
    ({ answer, found }) => deservesRetry(answer, found) || deservesCheck(answer, found),
  );
  const parts = Array.from({ length: Math.ceil(open.length / ITEMS_PER_QUESTION) }, (_, n) =>
    open.slice(n * ITEMS_PER_QUESTION, (n + 1) * ITEMS_PER_QUESTION),
  );
  const answers = await Promise.all(
    parts.map((part) =>
      askAgain(
        part.map(({ item, answer, found }) => ({ item, previous: answer, choices: found.choices })),
      ),
    ),
  );
  for (const [n, first] of open.entries()) {
    const answer = answers.flat()[n];
    if (!answer) continue;
    const { item, found } = first;
    // It was asked about the title, and may leave this out.
    if (first.answer.web && answer.kind === "series") answer.web ??= true;
    if (first.answer.concert && answer.kind === "movie" && !answer.musical) {
      answer.concert ??= true;
      answer.performer ??= first.answer.performer;
    }
    if (first.answer.musical && answer.kind === "movie") answer.musical ??= true;
    const chosen = found.choices?.find(({ key }) => key === answer.choice);
    if (chosen) {
      const isSame = found.details !== null && choiceKeysOf(found.details).includes(chosen.key);
      const other = isSame ? null : await chosenTitle(sources, item, answer, chosen.key, country);
      Object.assign(first, afterCheck(first, { answer, found: other }, isSame));
      continue;
    }
    if (answer.choice === "none" && isForeignVersion(answer, found)) {
      // A page of its own is better than the episodes and the poster of the other show.
      const other = isSameTitle(answer, first.answer)
        ? NOTHING
        : await findTitle(sources, item, answer, country);
      const isFound = other.doubt === null && !isForeignVersion(answer, other);
      Object.assign(first, { answer, found: isFound ? other : NOTHING });
      continue;
    }
    let better: Pick<Looked, "answer" | "found"> = first;
    if (!isSameTitle(answer, first.answer))
      better = betterOf(first, { answer, found: await findTitle(sources, item, answer, country) });
    if (better === first && answer.choice === "none")
      better = afterCheck(first, { answer, found: null }, false);
    Object.assign(first, better);
  }
}
