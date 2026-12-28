/** The audio and subtitles of a file in words. Of many subtitles, only the first few are shown. */
import { trackNames } from "@vlm/core";
import { useId, useRef, useState } from "react";
import { useLibrary } from "./library-index.ts";

export const SHOWN_SUBTITLES = 3;

type ShortTracks = Parameters<typeof trackNames>[0];

/** Subtitles in the languages from Settings come first, so that they are among those shown. */
export const useTrackNames = (file: ShortTracks) => trackNames(file, useLibrary().languages);

/**
 * Says how many subtitles are not shown, and lists all of them while the mouse is over it or after
 * it was pressed. Nothing when all are shown.
 */
export function MoreSubtitles({ names }: { names: string[] }) {
  const id = useId();
  const list = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const isUnderMouse = useRef(false);
  const [isOpen, setOpen] = useState(false);
  if (names.length <= SHOWN_SUBTITLES) return null;
  const open = () => list.current?.showPopover({ source: button.current! });
  const more = `+${names.length - SHOWN_SUBTITLES}`;
  return (
    <span
      className="more-subtitles"
      // Empty, so that the tooltip of what is around it does not cover the list.
      title=""
      onPointerEnter={({ pointerType }) => {
        if (pointerType !== "mouse") return;
        isUnderMouse.current = true;
        open();
      }}
      onPointerLeave={() => {
        if (isUnderMouse.current) list.current?.hidePopover();
        isUnderMouse.current = false;
      }}
    >
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={`${more}, show all ${names.length} subtitles`}
        onClick={(event) => {
          // The mouse has opened it already, and a click would close it.
          if (!isUnderMouse.current || event.detail === 0) return;
          event.preventDefault();
          open();
        }}
      >
        {more}
      </button>
      <span
        ref={list}
        id={id}
        popover="auto"
        role="list"
        aria-label="All subtitles"
        onBeforeToggle={({ newState }) => setOpen(newState === "open")}
      >
        {isOpen &&
          names.map((name) => (
            <span key={name} role="listitem">
              {name}
            </span>
          ))}
      </span>
    </span>
  );
}

/** In one line, such as "Audio: English 5.1 · Subtitles: Hebrew". What is not known is left out. */
export function TrackText({ file }: { file: ShortTracks }) {
  const { audio, subtitles } = useTrackNames(file);
  return (
    <>
      {audio && (audio.length > 0 ? `Audio: ${audio.join(", ")}` : "No audio")}
      {audio && subtitles && " · "}
      {subtitles &&
        (subtitles.length > 0
          ? `Subtitles: ${subtitles.slice(0, SHOWN_SUBTITLES).join(", ")}`
          : "No subtitles")}
      {subtitles && subtitles.length > SHOWN_SUBTITLES && " "}
      {subtitles && <MoreSubtitles names={subtitles} />}
    </>
  );
}
