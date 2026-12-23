import type { FileEntry } from "@vlm/core";
import { useMemo, useState } from "react";
import { services } from "../firebase.ts";
import { useLibrary, type LibraryIndex } from "../library-index.ts";
import { CorrectDialog, KIND_NAMES, ROLE_NAMES } from "./correct-dialog.tsx";
import { asIdentifyError } from "./problem.ts";
import { reviewItems, type ReviewItem } from "./review-items.ts";
import { correctFiles } from "./save.ts";

const PAGE = 50;

export function ReviewPage() {
  const library = useLibrary();
  const items = useMemo(() => reviewItems(library), [library]);
  const [shown, setShown] = useState(PAGE);
  const [changing, setChanging] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accept = (item: ReviewItem) => {
    const uid = services?.auth.currentUser?.uid;
    if (!services || !uid) return;
    setError(null);
    const ids = item.files.map(([id]) => id);
    correctFiles({ db: services.db, uid }, ids, null, () => ({})).catch((failure: unknown) =>
      setError(asIdentifyError(failure).message),
    );
  };

  return (
    <>
      <h1>Review</h1>
      {items.length === 0 ? (
        <section className="empty">
          <h2>Nothing to review</h2>
          <p>Videos that Claude is not sure about appear here.</p>
        </section>
      ) : (
        <p>
          Claude is not sure about these. Confirm what is right, and change what is not. Your
          decisions are never overwritten.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <ul className="review">
        {items.slice(0, shown).map((item) => (
          <li key={item.key}>
            <Guess item={item} library={library} />
            <div className="buttons">
              <button className="primary" onClick={() => accept(item)}>
                Correct
              </button>
              <button onClick={() => setChanging(item.files.map(([id]) => id))}>Change…</button>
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

function Guess({ item, library }: { item: ReviewItem; library: LibraryIndex }) {
  const [, file] = item.files[0]!;
  const title = library.titles.get(item.titleId);
  const about = title && [
    KIND_NAMES[title.kind],
    title.performer,
    title.year,
    file.role === "main" ? null : ROLE_NAMES[file.role],
    item.files.length > 1 ? `${item.files.length} episodes` : episodeText(file),
  ];
  return (
    <>
      {title?.posterPath ? (
        <img
          src={`https://image.tmdb.org/t/p/w92${title.posterPath}`}
          alt=""
          width="46"
          height="69"
          loading="lazy"
        />
      ) : (
        <span className="no-poster" aria-hidden="true" />
      )}
      <div className="guess">
        <h2>
          <bdi>{title?.name ?? "Unknown"}</bdi>
        </h2>
        <p>{about?.filter(Boolean).join(" · ")}</p>
        <p className="path">
          <bdi>{file.path}</bdi>
        </p>
      </div>
    </>
  );
}

function episodeText(file: FileEntry): string | null {
  if (file.season === null) return null;
  if (file.episode === null) return `Season ${file.season}`;
  const last = file.episodeEnd === null ? "" : `–${file.episodeEnd}`;
  return `Season ${file.season}, episode ${file.episode}${last}`;
}
