/**
 * The trial of identification: Claude chooses about 250 videos, and the runner identifies them.
 * The choice is kept on this PC, so that a trial can go on after a restart.
 */
import {
  TRIAL_INSTRUCTIONS,
  TRIAL_JSON_SCHEMA,
  TRIAL_SHARE,
  readPicks,
  trialFiles,
  trialQuestionFor,
  trialQuestions,
  type TrialPick,
} from "@vlm/core";
import { useSyncExternalStore } from "react";
import type { LibraryIndex } from "../library-index.ts";
import { usageMeter } from "../usage-meter.ts";
import { askForOutput } from "./ask-claude.ts";
import { IdentifyError, asIdentifyError } from "./problem.ts";
import { unidentified } from "./runner.ts";

const KEY = "vlm.trial";
/** Questions that wait for Claude at the same time. */
const PARALLEL = 3;
/** More than 250 videos have ever needed, so that a trial does not stop halfway. */
const WRITES_NEEDED = 1200;

export interface TrialState {
  choosing: boolean;
  files: ReadonlySet<string>;
  problem: IdentifyError | null;
}

function load(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

let state: TrialState = { choosing: false, files: load(), problem: null };
const listeners = new Set<() => void>();
function set(change: Partial<TrialState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

export async function choose(
  library: LibraryIndex,
  rootNames: ReadonlyMap<string, string>,
  ask = askForOutput,
): Promise<string[]> {
  const files = unidentified(library).map(([id, { rootId, path, durationSeconds }]) => ({
    id,
    rootId,
    rootName: rootNames.get(rootId) ?? "Library",
    path,
    durationSeconds,
  }));
  const questions = trialQuestions(files);
  const answers: TrialPick[][] = [];
  for (let i = 0; i < questions.length; i += PARALLEL)
    answers.push(
      ...(await Promise.all(
        questions
          .slice(i, i + PARALLEL)
          .map(async (items) =>
            readPicks(
              await ask(TRIAL_INSTRUCTIONS, TRIAL_JSON_SCHEMA, trialQuestionFor(items)),
              items,
            ),
          ),
      )),
    );
  return trialFiles(answers);
}

/** Returns the chosen files, or null when that failed; the state then says why. */
export async function chooseTrial(
  library: LibraryIndex,
  rootNames: () => Promise<ReadonlyMap<string, string>>,
): Promise<ReadonlySet<string> | null> {
  if (state.choosing) return null;
  set({ choosing: true, problem: null });
  try {
    if (usageMeter.room(TRIAL_SHARE).writes < WRITES_NEEDED)
      throw new IdentifyError(
        "daily-limit",
        "Too little of today’s free Firebase limit is left for a trial.",
      );
    const files = new Set(await choose(library, await rootNames()));
    if (files.size === 0)
      throw new IdentifyError("failed", "Claude found no suitable videos. Try again.");
    localStorage.setItem(KEY, JSON.stringify([...files]));
    set({ files });
    return files;
  } catch (error) {
    set({ problem: asIdentifyError(error) });
    return null;
  } finally {
    set({ choosing: false });
  }
}

export const useTrial = (): TrialState =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );
