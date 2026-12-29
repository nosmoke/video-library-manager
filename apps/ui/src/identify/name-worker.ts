/** Runs beside the window; see compare-names.ts. */
import { nameWork, type Question, type Reply } from "./name-work.ts";

const reply = (message: Reply) => postMessage(message);

addEventListener("message", ({ data }: MessageEvent<Question>) => {
  const { id, work, input } = data;
  try {
    const run = nameWork[work] as (...input: unknown[]) => unknown;
    reply({ id, result: run(...input) });
  } catch (error) {
    reply({ id, error: String(error) });
  }
});
