/** What the person bought on YouTube: the page that reads the list, one purchase, and those of a title. */
import {
  DAILY_LIMITS,
  DISC_SHARDS,
  PURCHASES_ADDRESS,
  createTmdb,
  createTvmaze,
  discChanges,
  groupDiscs,
  isShown,
  matchDiscs,
  readPurchases,
  videoOfPurchase,
  withPurchases,
  type Disc,
  type DiscDoubt,
  type Item,
  type PurchasesProblem,
} from "@vlm/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useUpdateParts } from "./automatic-discs.ts";
import { WhatIsOnIt } from "./discs-page.tsx";
import { removeUnusedTitles, saveDiscs, useDiscs } from "./discs.ts";
import type { UpdateParts } from "./dvd-profiler.ts";
import { Facts } from "./facts.tsx";
import { ICONS } from "./icons.ts";
import { asIdentifyError } from "./identify/problem.ts";
import { can, openLink } from "./platform.ts";
import { itemHref } from "./poster.tsx";
import { href, type Route } from "./route.ts";
import { Icon } from "./shell.tsx";
import { formatDuration, formatNumber, plural } from "./text.ts";
import { usageMeter } from "./usage-meter.ts";
import { useCommands } from "./watching-parts.tsx";

const PROBLEMS: Record<PurchasesProblem, string> = {
  "not-youtube":
    "This is not the source of a page on YouTube. Copy all of it, from the first line to the last.",
  "other-page":
    "This is another page of YouTube. Open your purchases with the button above, signed in with the account that bought them, and copy the source of that page.",
};

const DOUBTS: Record<DiscDoubt, string> = {
  "not-found": "No movie with this name was found.",
  several: "Several movies have this name, or YouTube does not tell the year.",
  year: "The movie that was found came out in another year. YouTube sometimes has a wrong one.",
  length: "The movie that was found has another length.",
  set: "This seems to be several movies in one.",
};

interface Preview {
  found: Map<string, Disc>;
  isComplete: boolean;
  /** Those that no movie was asked about, and why. */
  notLookedUp: { count: number; reason: string } | null;
}

type State =
  | { step: "idle"; problem?: string }
  | { step: "matching"; done: number; total: number }
  | { step: "ready" | "saving"; preview: Preview; problem?: string }
  | { step: "saved"; count: number };

export function PurchasesPage() {
  const parts = useUpdateParts();
  const { purchases } = useDiscs();
  const [state, setState] = useState<State>({ step: "idle" });
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  const show = (next: State) => {
    if (isOpen.current) setState(next);
  };
  const saved = parts?.saved.purchases.size ?? 0;
  const toCheck = purchases?.filter(isShown.check) ?? [];
  // TMDB was out of reach, or there was no key for it.
  const waiting = parts
    ? [...parts.saved.purchases].filter(
        ([id, { match }]) => !match.title && !match.doubt && !parts.saved.answers.has(id),
      ).length
    : 0;

  async function read(source: string, { library, saved: known, settings }: UpdateParts) {
    const page = readPurchases(source);
    if (typeof page === "string") {
      show({ step: "idle", problem: PROBLEMS[page] });
      return;
    }
    if (page.purchases.size === 0) {
      show({ step: "idle", problem: "No movies are on this page." });
      return;
    }
    show({ step: "matching", done: 0, total: 0 });
    try {
      const { discs, problem, notLookedUp } = await matchDiscs({
        discs: page.purchases,
        known: known.purchases,
        titles: library.titles,
        sources: settings.tmdbKey
          ? { tmdb: createTmdb(settings.tmdbKey), tvmaze: createTvmaze(), tmdbForClaude: false }
          : null,
        country: settings.ratingCountry,
        now: Date.now(),
        progress: (done, total) => show({ step: "matching", done, total }),
      });
      show({
        step: "ready",
        preview: {
          found: discs,
          isComplete: page.isComplete,
          notLookedUp:
            notLookedUp > 0
              ? { count: notLookedUp, reason: problem?.message ?? "There is no TMDB key." }
              : null,
        },
      });
    } catch (error) {
      console.error("The purchases could not be matched", error);
      show({ step: "idle", problem: asIdentifyError(error).message });
    }
  }

  async function save(
    preview: Preview,
    removesOthers: boolean,
    { db, uid, library, saved: known }: UpdateParts,
  ) {
    const next = withPurchases(known.purchases, preview.found, removesOthers);
    const changes = discChanges(known.purchases, next);
    if (changes.size > 0 && usageMeter.get().today.writes + DISC_SHARDS > DAILY_LIMITS.writes) {
      const problem = `Today’s free Firebase limit is used up. Save after ${usageMeter.room().resetsAt.toLocaleString()}.`;
      show({ step: "ready", preview, problem });
      return;
    }
    show({ step: "saving", preview });
    try {
      await saveDiscs({ db, uid }, changes, "purchases");
      removeUnusedTitles({ db, uid }, library, known, { ...known, purchases: next }).catch(
        (error: unknown) => console.warn("Unused titles were not removed", error),
      );
      show({ step: "saved", count: next.size });
    } catch (error) {
      console.error("The purchases could not be saved", error);
      const problem = "The purchases could not be saved. Try again in a moment.";
      show({ step: "ready", preview, problem });
    }
  }

  return (
    <>
      <h1>YouTube purchases</h1>
      <p>
        Movies that you bought on YouTube can be in your library, with a button that opens them
        there. YouTube does not tell apps what you bought, so you copy the list here yourself, and
        again after you buy something.
      </p>
      {saved > 0 && state.step !== "saved" && (
        <p>{plural(saved, "purchase")} in your library now.</p>
      )}
      {(state.step === "idle" || state.step === "saved") && (
        <section className="status-panel" aria-label="Add purchases">
          {state.step === "saved" && (
            <p role="status">
              Saved. Your library has {plural(state.count, "purchase")}.{" "}
              {can("identify")
                ? "Movies that are new here appear in the next minutes, while the app identifies them."
                : "Movies that are new here appear after the Windows app has been open for some minutes."}
            </p>
          )}
          <ol>
            <li>
              On a computer, open your purchases in the browser.{" "}
              <button onClick={() => void openLink(PURCHASES_ADDRESS)}>
                Open my purchases on YouTube
              </button>
            </li>
            <li>
              Press <kbd>Ctrl+U</kbd> there, which shows the source of the page.
            </li>
            <li>
              Press <kbd>Ctrl+A</kbd> and <kbd>Ctrl+C</kbd> to copy all of it, and paste it here.
            </li>
          </ol>
          <label className="field">
            Source of the page
            <textarea
              rows={3}
              disabled={!parts}
              placeholder="Paste it here"
              // It is megabytes long, so the field never shows it.
              value=""
              onChange={() => {}}
              onPaste={(event) => {
                event.preventDefault();
                if (parts) void read(event.clipboardData.getData("text/plain"), parts);
              }}
            />
          </label>
          {state.step === "idle" && state.problem && <p role="alert">{state.problem}</p>}
          <p className="hint">
            Only names, years, lengths and links of the movies are kept. The rest of the page, which
            has codes of your session with YouTube, is not saved or sent anywhere.
          </p>
        </section>
      )}
      {state.step === "matching" && (
        <section className="status-panel" aria-label="Add purchases">
          <p role="status">
            {state.total === 0
              ? "Comparing the purchases with your library"
              : `Looking up movies in TMDB: ${formatNumber(state.done)} of ${formatNumber(state.total)}`}
          </p>
          <progress
            value={state.done}
            max={Math.max(1, state.total)}
            aria-label="Looking up movies"
          />
        </section>
      )}
      {(state.step === "ready" || state.step === "saving") && parts && (
        <Result
          preview={state.preview}
          parts={parts}
          isSaving={state.step === "saving"}
          problem={state.problem ?? null}
          save={(removesOthers) => void save(state.preview, removesOthers, parts)}
          cancel={() => setState({ step: "idle" })}
        />
      )}
      {parts && !parts.settings.tmdbKey && (
        <p className="remark">
          Without a TMDB key, only movies that are in your library already are recognized.{" "}
          {can("identify") && <a href={href("identification")}>Add a key</a>}
        </p>
      )}
      {waiting > 0 && state.step === "idle" && (
        <p className="remark">
          {plural(waiting, "saved purchase")} could not be looked up in TMDB yet, and{" "}
          {waiting === 1 ? "is" : "are"} not in your library. Paste the page again to try again.
        </p>
      )}
      {toCheck.length > 0 && (state.step === "idle" || state.step === "saved") && (
        <section className="file-list">
          <h2>To check</h2>
          <p>The app is not sure which movie these are, so they are not in your library yet.</p>
          <ul>
            {toCheck.map(({ key, name, year, doubt, discs }) => (
              <li key={key}>
                <a className="file-name" href={href("purchase", discs[0]!.id)} dir="auto">
                  {name} {year && `(${year})`}
                </a>
                <p className="path">{doubt && DOUBTS[doubt]}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Result({
  preview: { found, isComplete, notLookedUp },
  parts: { library, catalog, saved },
  isSaving,
  problem,
  save,
  cancel,
}: {
  preview: Preview;
  parts: UpdateParts;
  isSaving: boolean;
  problem: string | null;
  save: (removesOthers: boolean) => void;
  cancel: () => void;
}) {
  const [removesOthers, setRemovesOthers] = useState(false);
  const { here, added, check } = useMemo(() => {
    const groups = groupDiscs(
      { discs: found, answers: saved.answers },
      library.titles,
      catalog,
      false,
    );
    return {
      here: groups.filter(isShown.video).length,
      added: groups.filter(isShown["disc-only"]).length,
      check: groups.filter(isShown.check).length,
    };
  }, [found, saved, library, catalog]);
  const fresh = [...found.keys()].filter((id) => !saved.purchases.has(id)).length;
  const others = [...saved.purchases.keys()].filter((id) => !found.has(id)).length;
  return (
    <section className="status-panel" aria-label="Add purchases">
      <p role="status">
        <strong>{plural(found.size, "purchase")} found.</strong> Nothing is saved yet.
      </p>
      <dl>
        <dt>Also a video in your library</dt>
        <dd>{plural(here, "movie")}</dd>
        <dt>Only on YouTube</dt>
        <dd>{plural(added, "movie")}</dd>
        <dt>To check</dt>
        <dd>{plural(check, "purchase")}</dd>
        <dt>New since the last list</dt>
        <dd>{plural(fresh, "purchase")}</dd>
      </dl>
      <p className="hint">YouTube lists rented movies on the same page, so those are included.</p>
      {!isComplete && (
        <p className="remark">
          YouTube did not put all of your purchases on this page, so some are missing here.
        </p>
      )}
      {notLookedUp && (
        <p className="remark">
          {plural(notLookedUp.count, "purchase")} could not be looked up in TMDB.{" "}
          {notLookedUp.reason} Paste the page again later to try again.
        </p>
      )}
      {others > 0 && isComplete && (
        <label className="check">
          <input
            type="checkbox"
            checked={removesOthers}
            onChange={({ target }) => setRemovesOthers(target.checked)}
          />
          Remove {plural(others, "saved purchase")} that {others === 1 ? "is" : "are"} not on this
          page
        </label>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="buttons">
        <button className="primary" disabled={isSaving} onClick={() => save(removesOthers)}>
          {isSaving ? "Saving…" : "Save"}
        </button>
        <button disabled={isSaving} onClick={cancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/** One purchase, for a person to say which movie it is. */
export function PurchasePage({ route }: { route: Route }) {
  const { collection, purchases } = useDiscs();
  const id = route.id ?? "";
  const purchase = collection?.purchases.get(id);
  const group = purchases?.find(({ discs }) => discs.some((each) => each.id === id));
  if (!collection || !purchases) return null;
  if (!purchase || !group)
    return (
      <section className="empty">
        <h1>No purchase here</h1>
        <p>
          <a href={href("purchases")}>Go to YouTube purchases</a>
        </p>
      </section>
    );
  return (
    <>
      <h1 dir="auto">{purchase.title}</h1>
      <Facts
        facts={[
          purchase.year,
          purchase.minutes && formatDuration(purchase.minutes * 60),
          purchase.edition,
          "Purchased on YouTube",
        ]}
      />
      {group.item && (
        <p>
          <a href={itemHref(group.item)}>Open its page</a>
        </p>
      )}
      <WhatIsOnIt
        words={{
          page: "purchase",
          noun: "purchase",
          question: "Which movie is it?",
          choose: "Choose the movie, or several for a bundle",
          doubts: DOUBTS,
        }}
        id={id}
        disc={purchase}
        answer={collection.answers.get(id) ?? null}
        doubt={group.doubt}
      />
      <p>
        <a href={href("purchases")}>All YouTube purchases</a>
      </p>
    </>
  );
}

/** On the page of a title. Nothing when it was not bought. */
export function PurchasedCopies({ item, isEdited }: { item: Item; isEdited: boolean }) {
  const { purchases } = useDiscs();
  const { act, watching } = useCommands();
  const group = purchases?.find(({ key }) => key === item.key);
  if (!group || !item.purchased) return null;
  const videos = item.purchased.videos.map(({ id }) => id);
  const inOrder = group.discs.toSorted(
    (a, b) => videos.indexOf(videoOfPurchase(a.id)) - videos.indexOf(videoOfPurchase(b.id)),
  );
  return (
    <section className="file-list">
      <h2>Purchased on YouTube</h2>
      <ul>
        {inOrder.map((purchase) => (
          <li key={purchase.id}>
            <span className="file-name" dir="auto">
              {purchase.title}
            </span>
            <Facts
              facts={[purchase.edition, purchase.minutes && formatDuration(purchase.minutes * 60)]}
            />
            <span className="file-actions">
              <button
                aria-label={`Play ${purchase.title} on YouTube`}
                title="Play on YouTube"
                disabled={!watching.ready}
                onClick={() => act.playPurchase(item.target, videoOfPurchase(purchase.id))}
              >
                <Icon path={ICONS.play} />
              </button>
            </span>
            {isEdited && (
              <p className="path">
                <a href={href("purchase", purchase.id)}>Wrong title?</a>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
