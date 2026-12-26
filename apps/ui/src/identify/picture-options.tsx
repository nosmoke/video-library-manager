/** Pictures to choose from for a title without a poster: under Review, and when a person edits it. */
import type { CatalogFile, FileEntry, NewPicture, PictureOption, TitleEntry } from "@vlm/core";
import { useState } from "react";
import { services } from "../firebase.ts";
import { Bytes } from "../metered.ts";
import { can, openLink } from "../platform.ts";
import { formatDuration } from "../text.ts";
import { findMoreInVideo } from "./pictures.ts";
import type { Store } from "./save.ts";

export type Option = PictureOption & {
  image: Bytes;
  address: string;
  /** The one that the title has already, wherever it came from. */
  isCurrent?: boolean;
};

export const storeNow = (): Store | null => {
  const uid = services?.auth.currentUser?.uid;
  return services && uid ? { db: services.db, uid } : null;
};

/** One that is not in the database, and is saved like any other when it is chosen. */
export const toOption = (found: NewPicture): Option => {
  const { from, page, seconds, width, height, jpegBase64 } = found;
  const image = Bytes.fromBase64String(jpegBase64);
  const address = `data:image/jpeg;base64,${jpegBase64}`;
  return { from, page, seconds, width, height, image, address };
};

/** The file that has the picture of a title, or gets one; see stillFileOf in catalog.ts. */
export function pictureFileOf(files: readonly CatalogFile[]): CatalogFile | undefined {
  const own = files.filter((file) => file.hasThumbnail);
  return own.find((file) => file.role === "main") ?? own[0] ?? files[0];
}

export function PictureOptions({
  name,
  options,
  chosen,
  disabled,
  onChoose,
}: {
  name: string;
  options: readonly Option[];
  chosen: number | null;
  disabled: boolean;
  onChoose: (position: number) => void;
}) {
  return (
    <ul className="picture-options" aria-label={`Pictures for ${name}`}>
      {options.map((option, i) => (
        <li key={option.address}>
          <button
            className="picture-option"
            aria-pressed={i === chosen}
            aria-label={`${sourceText(option)}${option.page ? ` ${siteOf(option.page)}` : ""}`}
            disabled={disabled}
            onClick={() => onChoose(i)}
          >
            <img src={option.address} alt="" width={option.width} height={option.height} />
          </button>
          <span>
            {option.page ? (
              <button className="link" onClick={() => void openLink(option.page!)}>
                {siteOf(option.page)}
              </button>
            ) : (
              sourceText(option)
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function sourceText({ from, seconds, isCurrent }: Option): string {
  if (isCurrent) return "The picture until now";
  if (from === "web") return "From the web:";
  const place = seconds === null ? "" : `, at ${formatDuration(seconds)}`;
  return from === "title" ? `Title in the video${place}` : `From the video${place}`;
}

const siteOf = (page: string) => URL.parse(page)?.hostname.replace(/^www\./, "") ?? page;

/** Adds pictures of other moments. They are only on this page, until one is chosen. */
export function MoreFromVideo({
  file,
  title,
  options,
  onFound,
}: {
  file: FileEntry | undefined;
  title: TitleEntry;
  options: readonly Option[];
  onFound: (more: Option[]) => void;
}) {
  const [isLooking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Where in the video the first look begins, and how many there were. */
  const [start] = useState(() => Math.random());
  const [round, setRound] = useState(0);
  if (!can("identify") || !file) return null;

  const look = async () => {
    setLooking(true);
    setProblem(null);
    setRound(round + 1);
    try {
      const shown = options.flatMap(({ seconds }) => seconds ?? []);
      onFound((await findMoreInVideo(file, title, shown, round, start)).map(toOption));
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLooking(false);
    }
  };
  return (
    <>
      <button disabled={isLooking} onClick={() => void look()}>
        {isLooking ? "Looking in the video…" : "More from the video"}
      </button>
      {problem && <span role="alert">{problem}</span>}
    </>
  );
}
