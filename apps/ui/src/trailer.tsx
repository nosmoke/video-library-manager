/** The trailer of a title in YouTube, for one that has no trailer file. */
import type { Item } from "@vlm/core";
import { youtubeVideoAddress } from "@vlm/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Facts } from "./facts.tsx";
import { services } from "./firebase.ts";
import { ICONS } from "./icons.ts";
import { markUse } from "./idle.ts";
import { saveBrokenTrailers } from "./identify/save.ts";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { openLayer } from "./route.ts";
import { Icon } from "./shell.tsx";
import { PLAYER, playerAddress, playerMessage, readPlayer, skipTo } from "./youtube-player.ts";

/** The list of trailers on the page of a title, as for trailer files. */
export function YoutubeTrailer({ item, title }: { item: Item; title: string }) {
  // They stay the same while playing, also when the library changes meanwhile.
  const [playing, setPlaying] = useState<readonly string[] | null>(null);
  const stop = useCallback(() => setPlaying(null), []);
  if (item.youtubeTrailers.length === 0 && !playing) return null;
  return (
    <>
      {item.youtubeTrailers.length > 0 && (
        <section className="file-list">
          <h2>{title}</h2>
          <ul>
            <li>
              <span className="file-name">Trailer</span>
              <Facts facts={["From YouTube"]} />
              <span className="file-actions">
                <button
                  aria-label="Play Trailer"
                  title="Play"
                  onClick={() => {
                    openLayer();
                    setPlaying(item.youtubeTrailers);
                  }}
                >
                  <Icon path={ICONS.play} />
                </button>
              </span>
            </li>
          </ul>
        </section>
      )}
      {playing && <TrailerPlayer item={item} videos={playing} onClosed={stop} />}
    </>
  );
}

const SKIP_SECONDS = 10;

/** Covers the window, and closes by itself at the end. */
function TrailerPlayer({
  item,
  videos,
  onClosed,
}: {
  item: Item;
  videos: readonly string[];
  onClosed: () => void;
}) {
  const { uid } = useLibrary();
  // A profile with limits gets no links to YouTube.
  const isLimited = useWholeLibrary() !== useLibrary();
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [at, setAt] = useState(0);
  const video = videos[at];
  const titleId = item.target.id;
  const now = useRef({ seconds: 0, isPlaying: false });
  /** Closing goes one step back, so that Back closes it too. */
  const isClosing = useRef(false);
  const close = useCallback(() => {
    if (isClosing.current) return;
    isClosing.current = true;
    window.history.back();
  }, []);

  // Before the panel is gone from the page, or closing it would not bring the focus back.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.focus();
    window.addEventListener("popstate", onClosed);
    return () => {
      window.removeEventListener("popstate", onClosed);
      element.close();
    };
  }, [onClosed]);

  const send = useCallback(
    (message: string) => frame.current?.contentWindow?.postMessage(message, PLAYER),
    [],
  );
  useEffect(() => {
    if (video === undefined) return;
    now.current = { seconds: 0, isPlaying: false };
    // It answers only once it has loaded, and tells nothing before it is asked.
    const asking = setInterval(() => send(playerMessage.listen), 250);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== PLAYER || event.source !== frame.current?.contentWindow) return;
      const heard = readPlayer(event.data);
      if (!heard) return;
      clearInterval(asking);
      if (heard.isReady) for (const each of playerMessage.follow) send(each);
      if (heard.seconds !== undefined) now.current.seconds = heard.seconds;
      if (heard.state !== undefined) {
        now.current.isPlaying = heard.state === "playing";
        if (heard.state === "ended") close();
        // After a click on the video, the keys would go to YouTube, and Esc would not close it.
        else if (document.activeElement === frame.current) dialog.current?.focus();
      }
      // It reports the time while it plays, and nobody has to touch anything then.
      if (now.current.isPlaying) markUse();
      if (heard.isUnavailable) {
        if (services && uid)
          saveBrokenTrailers({ db: services.db, uid }, titleId, [video]).catch((error: unknown) =>
            console.warn("A trailer that does not play was not reported", error),
          );
        dialog.current?.focus();
        setAt((before) => before + 1);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      clearInterval(asking);
      window.removeEventListener("message", onMessage);
    };
  }, [video, send, close, uid, titleId]);

  return (
    <dialog
      ref={dialog}
      className="trailer"
      tabIndex={-1}
      aria-label={`Trailer of ${item.name}`}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const isOnButton = event.target instanceof Element && event.target.closest("a, button");
        const { seconds, isPlaying } = now.current;
        if (event.key === "ArrowLeft") send(skipTo(seconds - SKIP_SECONDS));
        else if (event.key === "ArrowRight") send(skipTo(seconds + SKIP_SECONDS));
        else if (event.key === " " && !isOnButton)
          send(isPlaying ? playerMessage.pause : playerMessage.play);
        else return;
        event.preventDefault();
      }}
    >
      <header>
        <h2>
          <bdi>{item.name}</bdi>
        </h2>
        <button onClick={close}>Close</button>
      </header>
      {video === undefined ? (
        <div className="no-trailer" role="alert">
          <p>YouTube does not play this trailer here. The app will look for another one.</p>
          {!isLimited && (
            <p>
              <a href={youtubeVideoAddress(videos[0]!)} target="_blank" rel="noreferrer">
                Try it on YouTube
              </a>
            </p>
          )}
        </div>
      ) : (
        <iframe
          key={video}
          ref={frame}
          title={`Trailer of ${item.name} in YouTube`}
          src={playerAddress(video, window.location.origin)}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          // Links to YouTube would leave the app, so they open nothing. The rule is about pages of one's own.
          // oxlint-disable-next-line react/iframe-missing-sandbox
          sandbox="allow-scripts allow-same-origin allow-presentation"
          // YouTube plays nothing for a page that does not say where it is.
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </dialog>
  );
}
