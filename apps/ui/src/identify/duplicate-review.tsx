/** Videos with several copies, side by side, so that a person can decide which to delete. */
import {
  findDuplicates,
  isAudioFile,
  describeQuality,
  targetKey,
  type DuplicateFile,
  type DuplicateTitle,
  type DuplicateVideo,
  type VideoCopy,
  shownName,
} from "@vlm/core";
import { useMemo, useState } from "react";
import { AUDIO_ONLY, Facts } from "../facts.tsx";
import { keepCopies } from "../ignored.ts";
import { useLibrary, useWholeLibrary } from "../library-index.ts";
import { posterAddress } from "../picture-address.ts";
import { useRoots } from "../roots.ts";
import { href } from "../route.ts";
import { formatBytes, formatDuration, formatNumber, plural } from "../text.ts";
import { TrackText } from "../track-names.tsx";
import { CorrectDialog, kindNameOf } from "./correct-dialog.tsx";
import { FolderButton, PlayButton, episodeText } from "./review-parts.tsx";

const PAGE = 50;

export function useDuplicates(): DuplicateTitle[] {
  const { titles, files, ignored, ignoredMarks } = useLibrary();
  return useMemo(
    () => findDuplicates(titles, files, ignored, ignoredMarks.kept),
    [titles, files, ignored, ignoredMarks],
  );
}

const filesOf = (videos: DuplicateVideo[]): DuplicateFile[] =>
  videos.flatMap(({ copies }) => copies.flatMap(({ files }) => files));

export function DuplicateReview({ titles }: { titles: DuplicateTitle[] }) {
  const [shown, setShown] = useState(PAGE);
  const [changing, setChanging] = useState<string | null>(null);
  if (titles.length === 0)
    return (
      <section className="empty">
        <h2>No duplicates</h2>
        <p>Movies, episodes and other videos that you have more than once appear here.</p>
      </section>
    );
  const spare = titles.reduce((sum, { spareCopies }) => sum + spareCopies, 0);
  const bytes = titles.reduce((sum, { spareBytes }) => sum + spareBytes, 0);
  const isUnknown = titles.some(({ videos }) => filesOf(videos).some(({ size }) => size === null));
  return (
    <>
      <p>
        You have these more than once, with {plural(spare, "spare copy", "spare copies")}
        {bytes > 0 && ` that ${spare === 1 ? "takes" : "take"} up ${formatBytes(bytes)}`}. The best
        copy comes first, by its resolution and then its size. The app never deletes videos, so
        delete what you do not need in Windows. It leaves this list after the next scan.
      </p>
      {isUnknown && (
        <p className="hint">Some sizes are not known until the Windows app has scanned again.</p>
      )}
      <ul className="duplicates">
        {titles.slice(0, shown).map((title) => (
          <Duplicates key={title.titleId} found={title} onChange={setChanging} />
        ))}
      </ul>
      {titles.length > shown && (
        <button onClick={() => setShown(shown + PAGE)}>
          Show more ({formatNumber(titles.length - shown)} left)
        </button>
      )}
      {changing && <CorrectDialog fileIds={[changing]} onClose={() => setChanging(null)} />}
    </>
  );
}

function Duplicates({
  found: { titleId, videos, spareBytes },
  onChange,
}: {
  found: DuplicateTitle;
  onChange: (fileId: string) => void;
}) {
  const library = useLibrary();
  const whole = useWholeLibrary();
  const [open, setOpen] = useState(false);
  const title = library.titles.get(titleId)!;
  const name = shownName(title, library.languages);
  const files = filesOf(videos);
  const about = [
    kindNameOf(title),
    title.performer,
    title.year,
    spareBytes > 0 && `${formatBytes(spareBytes)} could be freed`,
  ];
  const ids = files.map(({ id }) => id);
  const list = () =>
    videos.map((video) => (
      <Copies key={video.copies[0]!.files[0]!.id} video={video} onChange={onChange} />
    ));
  return (
    <li data-target={targetKey({ type: "title", id: titleId })}>
      {title.posterPath ? (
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
      <div className="duplicates-head">
        <div>
          <h2>
            <a href={href("title", titleId)}>
              <bdi>{name}</bdi>
            </a>
          </h2>
          <p>{about.filter(Boolean).join(" · ")}</p>
        </div>
        <button
          aria-label={`Keep all copies of ${name}`}
          onClick={() => keepCopies(whole, titleId, ids, name)}
        >
          Keep all
        </button>
      </div>
      <div className="duplicates-list">
        {files.some(({ needsReview }) => needsReview) && (
          <p className="reason">
            It is not certain yet that all of these are this title. Look at{" "}
            <a href={href("review")}>Identification</a> first.
          </p>
        )}
        {videos.length === 1 ? (
          list()
        ) : (
          <details onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>
              Show the {videos.length} {title.kind === "series" ? "episodes" : "editions"}
            </summary>
            {open && list()}
          </details>
        )}
      </div>
    </li>
  );
}

function Copies({
  video: { copies, edition, mayDiffer },
  onChange,
}: {
  video: DuplicateVideo;
  onChange: (fileId: string) => void;
}) {
  const places = copies.map(({ files }) => episodeText(files[0]!));
  // One file can hold two episodes that others have singly.
  const isSame = new Set(places).size === 1;
  const name = [isSame && places[0], edition].filter(Boolean).join(" · ");
  return (
    <section>
      {name && (
        <h3>
          <bdi>{name}</bdi>
        </h3>
      )}
      {mayDiffer && (
        <p className="reason">
          The lengths differ, so these may be different cuts. If they are, press Change… and name
          the edition of one, such as “Director’s cut”. They then no longer count as duplicates.
        </p>
      )}
      <ul className="copies">
        {copies.map((copy, i) => (
          <Copy
            key={copy.files[0]!.id}
            copy={copy}
            place={isSame ? null : places[i]!}
            onChange={onChange}
          />
        ))}
      </ul>
    </section>
  );
}

function Copy({
  copy: { files, size, height, durationSeconds },
  place,
  onChange,
}: {
  copy: VideoCopy;
  place: string | null;
  onChange: (fileId: string) => void;
}) {
  const roots = useRoots();
  const { audio, subtitles } = files[0]!;
  // Only what a copy has helps to choose one.
  const tracks = {
    audio: audio?.length ? audio : null,
    subtitles: subtitles?.length ? subtitles : null,
  };
  return (
    <li>
      <Facts
        facts={[
          place,
          isAudioFile(files[0]!.path) && AUDIO_ONLY,
          describeQuality({ height, hdr: files[0]!.hdr }),
          { text: size === null ? "Size not known" : formatBytes(size), isStrong: size !== null },
          durationSeconds && formatDuration(durationSeconds),
          files.length > 1 && plural(files.length, "part"),
        ]}
      />
      {(tracks.audio || tracks.subtitles) && (
        <p>
          <TrackText file={tracks} />
        </p>
      )}
      {files.map((file) => {
        const fileName = file.path.split("/").at(-1);
        // Two folders of the library can hold files with the same path.
        const root = roots.size > 1 ? roots.get(file.rootId)?.name : undefined;
        return (
          <div key={file.id} className="copy-file">
            <p className="path selectable">
              {root && <bdi>{root}: </bdi>}
              <bdi>{file.path}</bdi>
            </p>
            <div className="buttons">
              <PlayButton entry={[file.id, file]} />
              <FolderButton file={file} />
              <button aria-label={`Change ${fileName}`} onClick={() => onChange(file.id)}>
                Change…
              </button>
            </div>
          </div>
        );
      })}
    </li>
  );
}
