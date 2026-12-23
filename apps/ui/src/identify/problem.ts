import { LookupError } from "@vlm/core";

/** Why identification cannot go on, and with that, what would help. */
export type Reason =
  | "not-installed"
  | "signed-out"
  | "claude-limit"
  | "daily-limit"
  | "tmdb-key"
  | "offline"
  | "failed";

export class IdentifyError extends Error {
  readonly reason: Reason;
  constructor(reason: Reason, message: string) {
    super(message);
    this.reason = reason;
  }
}

export function asIdentifyError(error: unknown): IdentifyError {
  if (error instanceof IdentifyError) return error;
  if (error instanceof LookupError)
    return new IdentifyError(error.reason === "key" ? "tmdb-key" : error.reason, error.message);
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  if (code === "unavailable")
    return new IdentifyError("offline", "The library database could not be reached.");
  if (code === "resource-exhausted")
    return new IdentifyError("daily-limit", "Today’s free Firebase limit is used up.");
  return new IdentifyError("failed", error instanceof Error ? error.message : String(error));
}

export const WHAT_TO_DO: Record<Reason, string> = {
  "not-installed":
    "Install Claude Code from claude.com/claude-code, sign in to it once, and start again.",
  "signed-out": "Open Claude Code on this PC and sign in, or check your API key, and start again.",
  "claude-limit": "Your Claude plan has reached its limit for now.",
  "daily-limit": "Identification goes on after the daily reset.",
  "tmdb-key": "Check your TMDB key below.",
  offline: "Check the internet connection.",
  failed: "",
};
