/** Gets the discs from DVD Profiler on this PC. Only the Windows app has this page. */
import { useEffect, useState } from "react";
import { chosenCollection, useUpdateParts } from "./automatic-discs.ts";
import {
  cancelUpdate,
  saveUpdate,
  updateFrom,
  useUpdateState,
  type Preview,
} from "./dvd-profiler.ts";
import { updateLocalSettings, useLocalSettings } from "./local-settings.ts";
import { native, type DvdProfilerCollection } from "./platform.ts";
import { href } from "./route.ts";
import { formatMoment, formatNumber, plural } from "./text.ts";

type Found = Awaited<ReturnType<typeof native.findDvdProfiler>>;

export function DvdProfilerPage() {
  const parts = useUpdateParts();
  const { tmdbKey } = parts?.settings ?? {};
  const { dvdProfiler } = useLocalSettings();
  const state = useUpdateState();
  const [found, setFound] = useState<Found | null>(null);
  const { step } = state;
  // Again after each update, because the collection may have changed.
  useEffect(() => {
    native
      .findDvdProfiler()
      .then(setFound)
      .catch(() => setFound({ isInstalled: false, isOpen: false, collections: [] }));
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [step]);
  const collections = found?.collections ?? [];
  const chosen = chosenCollection(collections, dvdProfiler.folder);
  const isBusy = step === "exporting" || step === "matching" || step === "saving";

  return (
    <>
      <h1>DVD Profiler</h1>
      <p>
        The app can show the discs that you own next to your videos. It takes them from your
        collection in DVD Profiler on this PC. Prices, loans and notes are left out.
      </p>

      {found && !(found.isInstalled && collections.length > 0) ? (
        <p className="remark">
          {found.isInstalled
            ? "DVD Profiler is on this PC, but no collection was found."
            : "DVD Profiler was not found on this PC."}{" "}
          You can still choose a file that you exported from it as XML.
        </p>
      ) : (
        found && (
          <Collections
            collections={collections}
            chosen={chosen}
            isBusy={isBusy}
            updatedAt={dvdProfiler.updatedAt}
            collectionChangedAt={dvdProfiler.collectionChangedAt}
          />
        )
      )}

      <section className="status-panel" aria-label="Update">
        {step === "exporting" && (
          <p role="status">
            DVD Profiler is exporting your collection. Its window closes by itself, after about a
            minute.
          </p>
        )}
        {step === "matching" && (
          <>
            <p role="status">
              {state.total === 0
                ? "Comparing the discs with your library"
                : `Looking up discs in TMDB: ${formatNumber(state.done)} of ${formatNumber(state.total)}`}
            </p>
            <progress
              value={state.done}
              max={Math.max(1, state.total)}
              aria-label="Looking up discs"
            />
          </>
        )}
        {step === "failed" && <p role="alert">{state.message}</p>}
        {step === "saved" && (
          <p role="status">
            {plural(state.discs, "disc")} from DVD Profiler {state.discs === 1 ? "is" : "are"} in
            your library now. <a href={href("discs")}>Show the discs</a>
          </p>
        )}
        {(step === "ready" || step === "saving") && (
          <Result
            preview={state.preview}
            isSaving={step === "saving"}
            problem={step === "ready" ? state.problem : null}
            save={() => parts && void saveUpdate(parts, state.preview)}
          />
        )}
        {!isBusy && step !== "ready" && (
          <>
            {found?.isInstalled && collections.length > 0 && (
              <p>
                DVD Profiler opens for about a minute, exports, and closes by itself. This app never
                opens or changes its database. DVD Profiler may save its own settings, as it does
                whenever you open it.
              </p>
            )}
            <div className="buttons">
              {found?.isInstalled && collections.length > 0 && (
                <button
                  className="primary"
                  disabled={!parts || !chosen}
                  onClick={() => parts && chosen && void updateFrom(chosen, parts)}
                >
                  Update from DVD Profiler
                </button>
              )}
              <button disabled={!parts} onClick={() => parts && void updateFrom("file", parts)}>
                Choose an exported file
              </button>
            </div>
            <p className="hint">You see the result before anything is saved.</p>
          </>
        )}
      </section>
      {found?.isInstalled && collections.length > 0 && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={dvdProfiler.automatic}
              onChange={({ target }) =>
                updateLocalSettings((now) => ({
                  dvdProfiler: { ...now.dvdProfiler, automatic: target.checked },
                }))
              }
            />
            Update by itself when discs change
          </label>
          <p className="hint">
            {dvdProfiler.updatedAt === null
              ? "This begins after your first update. "
              : "At most once a day, when nobody has used this PC for five minutes and no video plays. "}
            DVD Profiler then opens for about a minute. Nothing is saved when no disc changed.
          </p>
        </>
      )}
      {parts && !tmdbKey && (
        <p className="remark">
          Without a TMDB key, only the discs of movies and series in your library are recognized.{" "}
          <a href={href("identification")}>Add a key</a>
        </p>
      )}
    </>
  );
}

function Collections({
  collections,
  chosen,
  isBusy,
  updatedAt,
  collectionChangedAt,
}: {
  collections: DvdProfilerCollection[];
  chosen: DvdProfilerCollection | undefined;
  isBusy: boolean;
  updatedAt: number | null;
  collectionChangedAt: number | null;
}) {
  return (
    <>
      <label className="field">
        Collection
        <select
          value={chosen?.folder ?? ""}
          disabled={isBusy}
          onChange={(event) => {
            const folder = event.target.value || null;
            updateLocalSettings(({ dvdProfiler }) => ({ dvdProfiler: { ...dvdProfiler, folder } }));
          }}
        >
          {!chosen && <option value="">Choose your collection</option>}
          {collections.map(({ name, folder }) => (
            <option key={folder} value={folder}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {chosen && (
        <p className="path">
          <bdi>{chosen.folder}</bdi>
        </p>
      )}
      {updatedAt !== null && (
        <p>
          Last update from this PC: {formatMoment(new Date(updatedAt))}.
          {chosen &&
            collectionChangedAt !== null &&
            (chosen.changedAt === collectionChangedAt
              ? " The collection has not changed since."
              : " The collection has changed since.")}
        </p>
      )}
    </>
  );
}

function Result({
  preview,
  isSaving,
  problem,
  save,
}: {
  preview: Preview;
  isSaving: boolean;
  problem: string | null;
  save: () => void;
}) {
  const { discs, titles, changes, leftOut, notLookedUp } = preview;
  const left = [
    leftOut.boxSets > 0 &&
      `${plural(leftOut.boxSets, "box set")}, because what is in them is listed instead`,
    leftOut.withoutProfile > 0 &&
      `${plural(leftOut.withoutProfile, "part")} of box sets without a profile in DVD Profiler`,
    leftOut.notOwned > 0 &&
      `${plural(leftOut.notOwned, "disc")} on your wish list or in another list that you do not own`,
  ].filter((part) => part !== false);
  const nothing = changes.added + changes.changed + changes.removed === 0;
  return (
    <>
      <p role="status">
        <strong>{plural(discs.size, "disc")} found.</strong> Nothing is saved yet.
      </p>
      <dl>
        <dt>Also a video in your library</dt>
        <dd>{plural(titles.video, "title")}</dd>
        <dt>Only on disc</dt>
        <dd>{plural(titles.discOnly, "title")}</dd>
        <dt>To check</dt>
        <dd>{plural(titles.check, "disc")}</dd>
        <dt>Since the last update</dt>
        <dd>
          {nothing
            ? "Nothing changed"
            : `${formatNumber(changes.added)} added, ${formatNumber(changes.changed)} changed, ${formatNumber(changes.removed)} removed`}
        </dd>
      </dl>
      {notLookedUp && (
        <p className="remark">
          {plural(notLookedUp.count, "disc")} could not be looked up in TMDB, and{" "}
          {notLookedUp.count === 1 ? "is" : "are"} counted as only on disc for now.{" "}
          {notLookedUp.reason} The next update tries again.
        </p>
      )}
      {left.length > 0 && (
        <>
          <p>Left out:</p>
          <ul>
            {left.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="buttons">
        <button className="primary" disabled={isSaving} onClick={save}>
          {isSaving ? "Saving…" : "Save"}
        </button>
        <button disabled={isSaving} onClick={cancelUpdate}>
          Cancel
        </button>
      </div>
    </>
  );
}
