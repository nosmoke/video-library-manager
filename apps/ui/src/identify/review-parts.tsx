/** What the lists of the review page have in common. */
import { seasonNumber, type FileEntry } from "@vlm/core";
import { ICONS } from "../icons.ts";
import { getLocalSettings } from "../local-settings.ts";
import { notify } from "../notices.tsx";
import { can } from "../platform.ts";
import { describeShowFailure, showInFolder } from "../playback.ts";
import { Icon } from "../shell.tsx";
import { formatDuration } from "../text.ts";
import { useCommands } from "../watching-parts.tsx";

export function PlayButton({ entry: [id, file] }: { entry: [string, FileEntry] }) {
  const { act } = useCommands();
  if (!can("play")) return null;
  return (
    <button
      className="play"
      aria-label={`Play ${file.path.split("/").at(-1)}`}
      onClick={() => void act.previewFile({ ...file, id })}
    >
      <Icon path={ICONS.play} /> Play
    </button>
  );
}

/** So that a person can delete, move or rename the file there. The app never does. */
export function FolderButton({ file }: { file: FileEntry }) {
  if (!can("show-in-folder")) return null;
  const show = () =>
    showInFolder(file, getLocalSettings()).catch((error: unknown) => {
      console.error("Could not show the folder", error);
      notify({ text: describeShowFailure(error), isProblem: true });
    });
  return (
    <button
      aria-label={`Show ${file.path.split("/").at(-1)} in its folder`}
      onClick={() => void show()}
    >
      Show in folder
    </button>
  );
}

export const lengthText = ({ durationSeconds }: FileEntry) =>
  durationSeconds === null ? "Length not known" : formatDuration(durationSeconds);

export function episodeText(file: FileEntry): string | null {
  if (file.season === null) return null;
  const season = seasonNumber(file.season);
  if (file.episode === null) return `Season ${season}`;
  const last = file.episodeEnd === null ? "" : `–${file.episodeEnd}`;
  return `Season ${season}, episode ${file.episode}${last}`;
}
