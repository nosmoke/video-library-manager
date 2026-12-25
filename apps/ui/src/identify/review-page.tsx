import {
  CONCERT_LABEL,
  NAME_REASONS,
  WEB_SERIES_LABEL,
  episodeListSchema,
  parseEpisode,
  type EpisodeList,
  type FileEntry,
  type ReviewReason,
} from "@vlm/core";
import { useMemo, useState } from "react";
import { useRecord } from "../catalog.ts";
import { services } from "../firebase.ts";
import { ICONS } from "../icons.ts";
import { setIgnored } from "../ignored.ts";
import { useLibrary, useWholeLibrary, type LibraryIndex } from "../library-index.ts";
import { posterAddress } from "../picture-address.ts";
import { can } from "../platform.ts";
import { Icon } from "../shell.tsx";
import { formatDuration, formatNumber, plural } from "../text.ts";
import { useCommands } from "../watching-parts.tsx";
import { CorrectDialog, KIND_NAMES, ROLE_NAMES } from "./correct-dialog.tsx";
import { href, type Route } from "../route.ts";
import { identifier, useRunnerState } from "./identifier.ts";
import { PosterReview, posterItems } from "./poster-review.tsx";
import { asIdentifyError } from "./problem.ts";
import { reviewItems, type ReviewItem } from "./review-items.ts";
import { correctFiles } from "./save.ts";

const PAGE = 50;

const REASONS: Record<ReviewReason, string> = {
  unsure: "Claude is not sure what this is.",
  "not-found": "This title was not found in TMDB or TVmaze.",
  several: "Several titles have this name.",
  year: "The title that was found is from another year.",
  length: "The video is much shorter or longer than this title.",
  episodes: "This series does not have these episodes.",
  "second-guess": "The first idea did not fit, so this is a second guess.",
  "no-number": "The episode number is not known.",
  disagreed: "Claude doubts that this is the right title.",
  grouped: "Claude is not sure that these videos are one web series.",
  "other-number":
    "The name of the episode belongs to another number than the one in the file name. The app followed the name.",
  "other-name": "The file name has another episode name than the list has for this number.",
};

/** Two lists: what the videos are, and the pictures of titles that have no poster. */
export function ReviewPage({ route }: { route: Route }) {
  const library = useLibrary();
  const toIdentify = useMemo(() => reviewItems(library).length, [library]);
  const posters = useMemo(() => posterItems(library).length, [library]);
  const isPosters = route.id === "posters";
  const tab = (name: string, count: number, id: string | null, isOpen: boolean) => (
    <a href={href("review", id)} aria-current={isOpen ? "page" : undefined}>
      {name} <span className="count">{formatNumber(count)}</span>
    </a>
  );
  return (
    <>
      <h1>Review</h1>
      <nav className="review-tabs" aria-label="What to review">
        {tab("Identification", toIdentify, null, !isPosters)}
        {tab("Posters", posters, "posters", isPosters)}
      </nav>
      {isPosters ? <PosterReview /> : <IdentificationReview />}
    </>
  );
}

function IdentificationReview() {
  const library = useLibrary();
  const whole = useWholeLibrary();
  const items = useMemo(() => reviewItems(library), [library]);
  const [shown, setShown] = useState(PAGE);
  const [changing, setChanging] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const waiting = useRunnerState().retry?.waiting;

  const accept = (item: ReviewItem) => {
    const uid = services?.auth.currentUser?.uid;
    if (!services || !uid) return;
    setError(null);
    const ids = item.files.map(([id]) => id);
    correctFiles({ db: services.db, uid }, ids, null, () => ({})).catch((failure: unknown) =>
      setError(asIdentifyError(failure).message),
    );
  };

  const ignore = (item: ReviewItem) =>
    setIgnored(
      whole,
      item.files.map(([id]) => id),
      true,
      library.titles.get(item.titleId)?.name,
    );

  return (
    <>
      {items.length === 0 ? (
        <section className="empty">
          <h2>Nothing to review</h2>
          <p>Videos that could not be identified for certain appear here.</p>
        </section>
      ) : (
        <p>
          These need a look from you. Confirm what is right, and change what is not. Your decisions
          are never overwritten.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {can("identify") && <TryAgain items={items} />}
      <ul className="review">
        {items.slice(0, shown).map((item) => (
          <li key={item.key}>
            <Guess item={item} library={library} onChange={(id) => setChanging([id])} />
            <div className="buttons">
              {item.files.length === 1 && <PlayButton entry={item.files[0]!} />}
              <button className="primary" onClick={() => accept(item)}>
                Correct
              </button>
              <button onClick={() => setChanging(item.files.map(([id]) => id))}>Change…</button>
              {can("identify") && (
                <button
                  disabled={item.files.every(([id]) => waiting?.has(id))}
                  onClick={() => void identifier.retry(item.files.map(([id]) => id))}
                >
                  Try again
                </button>
              )}
              <button onClick={() => ignore(item)}>Ignore</button>
            </div>
          </li>
        ))}
      </ul>
      {items.length > shown && (
        <button onClick={() => setShown(shown + PAGE)}>
          Show more ({(items.length - shown).toLocaleString()} left)
        </button>
      )}
      {changing && <CorrectDialog fileIds={changing} onClose={() => setChanging(null)} />}
    </>
  );
}

/** Sends the whole list to Claude again, and tells how that goes, also for a single video. */
function TryAgain({ items }: { items: ReviewItem[] }) {
  const { retry, working, problem, waitsForScan } = useRunnerState();
  const left = retry?.waiting.size ?? 0;
  const total = left + (retry?.done ?? 0);
  return (
    <section className="try-again" aria-label="Try again">
      {left > 0 ? (
        <>
          <p role="status">
            {working === "retrying"
              ? `Trying again: ${formatNumber(retry!.done)} of ${formatNumber(total)}`
              : waitsForScan
                ? "This goes on after the library is scanned."
                : `${plural(left, "video")} will be tried again.`}
          </p>
          {problem && (
            <p role="alert">
              {problem.message} <a href={href("identification")}>Look at Identification</a>
            </p>
          )}
          <button onClick={() => void identifier.stopRetry()}>Stop trying</button>
        </>
      ) : (
        <>
          {retry && retry.done > 0 && (
            <p role="status">
              {retry.settled === 0
                ? "Claude is still not certain, so nothing was changed."
                : `${formatNumber(retry.settled)} of ${plural(retry.done, "video")} ${retry.settled === 1 ? "is" : "are"} certain now, and left this list.`}
            </p>
          )}
          {items.length > 0 && (
            <>
              <button
                onClick={() =>
                  void identifier.retry(items.flatMap(({ files }) => files.map(([id]) => id)))
                }
              >
                Try all again
              </button>
              <p className="hint">
                Claude looks at the names again, and only what is certain then is changed. A
                stronger model, which you choose on{" "}
                <a href={href("identification")}>Identification</a>, can help.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Guess({
  item,
  library,
  onChange,
}: {
  item: ReviewItem;
  library: LibraryIndex;
  onChange: (fileId: string) => void;
}) {
  const [, file] = item.files[0]!;
  const title = library.titles.get(item.titleId);
  const isNamed = item.files.length === 1 && NAME_REASONS.has(file.reviewReason);
  const list = useListOf(isNamed ? item.titleId : null);
  const about = title && [
    title.isWeb ? WEB_SERIES_LABEL : title.isConcert ? CONCERT_LABEL : KIND_NAMES[title.kind],
    title.performer,
    title.year,
    file.role === "main" ? null : ROLE_NAMES[file.role],
    ...(item.files.length > 1
      ? [plural(item.files.length, title.isWeb ? "video" : "episode")]
      : [episodeText(file), lengthText(file)]),
  ];
  return (
    <>
      {title?.posterPath ? (
        <img
          src={posterAddress(title.posterPath, "small") ?? undefined}
          alt=""
          width="46"
          height="69"
          loading="lazy"
        />
      ) : (
        <span className="no-image" aria-hidden="true" />
      )}
      <div className="guess">
        <h2>
          <bdi>{title?.name ?? "Unknown"}</bdi>
        </h2>
        <p>{about?.filter(Boolean).join(" · ")}</p>
        {file.reviewReason && <p className="reason">{REASONS[file.reviewReason]}</p>}
        {item.files.length > 1 ? (
          <Files item={item} onChange={onChange} />
        ) : (
          <>
            {NAME_REASONS.has(file.reviewReason) && <InList list={list} file={file} />}
            <p className="path">
              <bdi>{file.path}</bdi>
            </p>
          </>
        )}
      </div>
    </>
  );
}

/** The episodes of a series, because a wrong one can be among them. */
function Files({
  item: { titleId, files },
  onChange,
}: {
  item: ReviewItem;
  onChange: (fileId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const list = useListOf(open && NAME_REASONS.has(files[0]![1].reviewReason) ? titleId : null);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Show the {files.length} files</summary>
      {open && (
        <ul className="review-files">
          {files.slice(0, shown).map((entry) => {
            const [id, file] = entry;
            return (
              <li key={id}>
                <div>
                  <p>{[episodeText(file), lengthText(file)].filter(Boolean).join(" · ")}</p>
                  {NAME_REASONS.has(file.reviewReason) && <InList list={list} file={file} />}
                  <p className="path">
                    <bdi>{file.path}</bdi>
                  </p>
                </div>
                <div className="buttons">
                  <PlayButton entry={entry} />
                  <button
                    aria-label={`Change ${file.path.split("/").at(-1)}`}
                    onClick={() => onChange(id)}
                  >
                    Change…
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {open && files.length > shown && (
        <button onClick={() => setShown(shown + PAGE)}>
          Show more ({(files.length - shown).toLocaleString()} left)
        </button>
      )}
    </details>
  );
}

const useListOf = (titleId: string | null): EpisodeList | null =>
  useRecord("episodes", titleId, episodeListSchema);

/** What the list calls the episode that a video is now, beside the number in its file name. */
function InList({ list, file }: { list: EpisodeList | null; file: FileEntry }) {
  const last = file.episodeEnd ?? file.episode ?? 0;
  const name = list?.episodes
    .filter(
      ({ season, episode }) =>
        season === file.season && episode >= (file.episode ?? 0) && episode <= last,
    )
    .map((one) => one.name)
    .filter(Boolean)
    .join(" + ");
  const inName = parseEpisode(file.path);
  return (
    <p className="in-list">
      {name && (
        <>
          In the list: <bdi>{name}</bdi>
        </>
      )}
      {file.reviewReason === "other-number" &&
        inName &&
        `${name ? " · " : ""}File name: ${episodeText({ ...file, ...inName })?.toLowerCase()}`}
    </p>
  );
}

function PlayButton({ entry: [id, file] }: { entry: [string, FileEntry] }) {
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

const lengthText = ({ durationSeconds }: FileEntry) =>
  durationSeconds === null ? "Length not known" : formatDuration(durationSeconds);

function episodeText(file: FileEntry): string | null {
  if (file.season === null) return null;
  if (file.episode === null) return `Season ${file.season}`;
  const last = file.episodeEnd === null ? "" : `–${file.episodeEnd}`;
  return `Season ${file.season}, episode ${file.episode}${last}`;
}
