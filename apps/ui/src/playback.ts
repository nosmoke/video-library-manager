/** Plays a video in the player of this PC, and saves what was watched. */
import {
  isDisc,
  isExtra,
  judgeViewing,
  namedPath,
  placeToResume,
  sharedSettingsSchema,
  toLocalPath,
  type FileEntry,
  type LocalSettings,
  type SharedSettings,
  type ViewingResult,
} from "@vlm/core";
import { markUse } from "./idle.ts";
import { native, type PlayErrorCode } from "./platform.ts";
import { knownPlayer } from "./players.ts";
import { endViewing, startViewing, type ProfileRef } from "./profiles.ts";

export type PlayProblem = PlayErrorCode | "folder-unknown";

export class PlayFailure extends Error {
  readonly problem: PlayProblem;
  constructor(problem: PlayProblem, detail = "") {
    super(detail || problem);
    this.problem = problem;
  }
}

const PROBLEMS: Record<PlayProblem, string> = {
  "folder-unknown":
    "This PC does not know where this library folder is. Set it on the This PC page.",
  "folder-unreachable":
    "The library folder cannot be reached. Check that the drive or the other PC is on.",
  "file-missing": "The file is not there any more. Scan the library to update it.",
  "player-missing": "The media player was not found. Choose it in Settings.",
  "image-failed":
    "Windows could not open this DVD image. It may be damaged. VLC can open images by itself, so choose it in Settings to try.",
  "start-failed": "The media player could not be started.",
};

export function describePlayFailure(error: unknown): string {
  return PROBLEMS[error instanceof PlayFailure ? error.problem : "start-failed"];
}

/** Opens the folder of a video in Windows. Of a disc, the folder with all of it is selected. */
export async function showInFolder(file: FileEntry, local: LocalSettings): Promise<void> {
  const folder = local.rootLocations[file.rootId];
  if (!folder) throw new PlayFailure("folder-unknown");
  const path = toLocalPath(folder, namedPath(file.path) || file.path);
  await native.showInFolder(folder, path).catch((error: unknown) => {
    throw asFailure(error);
  });
}

export function describeShowFailure(error: unknown): string {
  return error instanceof PlayFailure && error.problem !== "start-failed"
    ? PROBLEMS[error.problem]
    : "The folder could not be opened.";
}

function asFailure(error: unknown): PlayFailure {
  const { code, detail } = (error ?? {}) as { code?: string; detail?: string };
  return code && code in PROBLEMS
    ? new PlayFailure(code as PlayProblem, detail)
    : new PlayFailure("start-failed", String(error));
}

/** Whether the player of this PC can start in the middle. */
export function canResume(player: LocalSettings["player"]): boolean {
  const known = knownPlayer(player);
  return known === "mpc" || known === "vlc";
}

/** Videos that this app started and that are still open. */
let open = 0;
export const isPlaying = (): boolean => open > 0;

/** Saving waits for the server, which may be out of reach. The change is safe by then. */
const SAVING_MS = 5_000;

/**
 * Starts the player. The returned `ended` settles when it closes and the
 * viewing is saved: `unknown` means that the person should say whether they
 * watched it.
 */
export async function play(input: {
  /** Everyone who is watching. Null for a look at a video that is not known for certain, which leaves no trace. */
  viewers: readonly [ProfileRef, ...ProfileRef[]] | null;
  file: FileEntry & { id: string };
  local: LocalSettings;
  shared?: SharedSettings;
  /** In seconds. Null leaves it to the player. */
  start?: number | null;
  /** When the viewers watched it for the first time; see firstTimes. */
  first?: Parameters<typeof endViewing>[6];
}): Promise<{ ended: Promise<ViewingResult> }> {
  const { viewers, file, local } = input;
  const { watchedThreshold } = input.shared ?? sharedSettingsSchema.parse({});
  const folder = local.rootLocations[file.rootId];
  if (!folder) throw new PlayFailure("folder-unknown");

  const playing = await native
    .playVideo(folder, toLocalPath(folder, file.path), local.player, input.start ?? null)
    .catch((error: unknown) => {
      throw asFailure(error);
    });
  open++;
  const viewing = viewers && startViewing(viewers, file, local.deviceId);
  viewing?.saved.catch((error: unknown) => console.error("The history was not saved", error));

  const follow = async (): Promise<ViewingResult> => {
    try {
      const report = await native.playbackReport(playing).finally(() => {
        open--;
        markUse();
      });
      if (!viewers || !viewing) return "partly";
      const result = judgeViewing(report, file.durationSeconds, watchedThreshold);
      const place =
        isDisc(file.path) || isExtra(file.role)
          ? null
          : placeToResume(report, file.durationSeconds);
      const saved = endViewing(
        viewers,
        viewing.id,
        file,
        report,
        result === "watched",
        place,
        input.first,
      );
      await Promise.race([saved, new Promise((resolve) => setTimeout(resolve, SAVING_MS))]);
      return result;
    } finally {
      // The app may have been closed during the video, and waits for this.
      await native.playbackSaved(playing);
    }
  };
  return { ended: follow() };
}
