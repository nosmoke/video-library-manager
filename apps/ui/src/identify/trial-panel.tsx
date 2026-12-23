import { isFilmSeries, type Shown } from "@vlm/core";
import { useMemo } from "react";
import { useCatalog } from "../catalog.ts";
import { Grid } from "../grid.tsx";
import { useWholeLibrary } from "../library-index.ts";
import { href } from "../route.ts";
import { plural } from "../text.ts";
import { backendFor, identifier, useRunnerState } from "./identifier.ts";
import { WHAT_TO_DO } from "./problem.ts";
import type { Store } from "./save.ts";
import { chooseTrial, useTrial } from "./trial.ts";

const GROUPS: Record<string, string> = {
  series: "TV series",
  movie: "Movies",
  "music-video": "Music videos",
  short: "Shorts",
};
const ORDER = Object.keys(GROUPS);
const kindOf = (item: Shown) => (isFilmSeries(item) ? "movie" : (item.kind ?? ""));
const groupOf = (item: Shown) => GROUPS[kindOf(item)] ?? "Others";
const place = (item: Shown) => {
  const at = ORDER.indexOf(kindOf(item));
  return at < 0 ? ORDER.length : at;
};

/** Chooses about 250 videos, identifies only those, and shows what was found. */
export function TrialPanel({ store, hasKey }: { store: Store | null; hasKey: boolean }) {
  const library = useWholeLibrary();
  const { choosing, files, problem } = useTrial();
  const { trial: running } = useRunnerState();

  const { left, review } = useMemo(() => {
    const chosen = [...files].flatMap((id) => library.files.get(id) ?? []);
    return {
      left: chosen.filter(({ titleId, missing }) => titleId === null && !missing).length,
      review: chosen.filter(({ needsReview }) => needsReview).length,
    };
  }, [files, library]);
  const begin = async () => {
    if (!store) return;
    const chosen = await chooseTrial(library, backendFor(store).rootNames);
    if (chosen) await identifier.startTrial(chosen);
  };
  const done = files.size - left;

  return (
    <section className="status-panel" aria-label="Trial">
      <h2>Trial with 250 videos</h2>
      <p>
        Claude looks through your file names and chooses series, movies, music videos and shorts
        that should give interesting results. Only those are identified, and the results are kept.
      </p>
      {files.size > 0 && !choosing && (
        <p role="status">
          {plural(done, "video")} of {files.size} identified
          {review > 0 && (
            <>
              , <a href={href("review")}>{review} to review</a>
            </>
          )}
          .{done > 0 && " The results are at the bottom of this page."}
        </p>
      )}
      {choosing && <p role="status">Claude is choosing the videos. This takes a few minutes.</p>}
      {problem && (
        <p role="alert">
          {problem.message} {WHAT_TO_DO[problem.reason]}
        </p>
      )}
      <p className="buttons">
        {running ? (
          <button onClick={() => identifier.stop()}>Stop the trial</button>
        ) : (
          <>
            {left > 0 && !choosing && (
              <button
                className="primary"
                disabled={!hasKey}
                onClick={() => void identifier.startTrial(files)}
              >
                Go on with the trial
              </button>
            )}
            <button
              className={left > 0 ? "" : "primary"}
              disabled={choosing || !hasKey || !library.ready}
              onClick={() => void begin()}
            >
              {files.size > 0 ? "Choose 250 other videos" : "Choose and identify 250 videos"}
            </button>
          </>
        )}
      </p>
      {!hasKey && <p className="hint">Add your TMDB key below first.</p>}
    </section>
  );
}

/** What the trial found, one kind after the other. */
export function TrialResults() {
  const { files } = useTrial();
  const library = useWholeLibrary();
  const catalog = useCatalog();
  const items = useMemo(() => {
    const titles = new Set([...files].map((id) => library.files.get(id)?.titleId));
    return catalog.items
      .filter(({ target }) => target.type === "title" && titles.has(target.id))
      .toSorted((a, b) => place(a) - place(b));
  }, [catalog, files, library]);
  if (items.length === 0) return null;
  return (
    <>
      <h2>Found in the trial</h2>
      <Grid items={items} groupOf={groupOf} />
    </>
  );
}
