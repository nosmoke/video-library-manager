/** What the lists of the review page have in common. */
import type { FileEntry } from "@vlm/core";
import { ICONS } from "../icons.ts";
import { can } from "../platform.ts";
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

export const lengthText = ({ durationSeconds }: FileEntry) =>
  durationSeconds === null ? "Length not known" : formatDuration(durationSeconds);

export function episodeText(file: FileEntry): string | null {
  if (file.season === null) return null;
  if (file.episode === null) return `Season ${file.season}`;
  const last = file.episodeEnd === null ? "" : `–${file.episodeEnd}`;
  return `Season ${file.season}, episode ${file.episode}${last}`;
}
