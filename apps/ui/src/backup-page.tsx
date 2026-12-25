/** Saves the library in a file, and restores it from one. */
import { BACKGROUND_SHARE, DAILY_LIMITS } from "@vlm/core";
import { useRef, useState } from "react";
import {
  estimateReads,
  lastBackup,
  makeBackup,
  openBackup,
  restore,
  saveBackupFile,
  stopBackup,
  useBackupState,
  type RestorePreview,
} from "./backup.ts";
import { services } from "./firebase.ts";
import { useWholeLibrary } from "./library-index.ts";
import type { Store } from "./shared-settings.ts";
import { formatBytes, formatMoment, formatNumber, plural } from "./text.ts";
import { usageMeter, useUsage } from "./usage-meter.ts";

const A_DAY = {
  reads: DAILY_LIMITS.reads * BACKGROUND_SHARE,
  writes: DAILY_LIMITS.writes * BACKGROUND_SHARE,
};

export function BackupPage() {
  const library = useWholeLibrary();
  const state = useBackupState();
  const store = services && library.uid ? { db: services.db, uid: library.uid } : null;
  return (
    <>
      <h1>Backup</h1>
      <p>
        A backup is one file with your whole library: what each video is, your corrections,
        favorites, wishlist, watched marks, places where you stopped, history, profiles, discs and
        ignored videos. Keep it somewhere safe.
      </p>
      <section className="status-panel" aria-label="Backup and restore">
        <Panel state={state} store={store} />
      </section>
      <h2>What is not in it</h2>
      <ul>
        <li>The videos themselves.</li>
        <li>
          Your PIN, and your keys for TMDB, TheTVDB, YouTube and Claude. If you ever restore into an
          empty library, you enter the keys again.
        </li>
        <li>Still images and the lists from YouTube. The app gets them again by itself.</li>
        <li>What belongs to one PC, such as its media player and where its folders are.</li>
      </ul>
      <p className="hint">
        The file lists the names of your videos and what was watched, and is not encrypted.
      </p>
    </>
  );
}

function Panel({
  state,
  store,
}: {
  state: ReturnType<typeof useBackupState>;
  store: Store | null;
}) {
  if (state.step === "saving")
    return (
      <Progress
        text={`Reading your library: ${formatNumber(state.done)} of about ${formatNumber(state.total)} records`}
        {...state}
      >
        <button onClick={stopBackup}>Stop</button>
      </Progress>
    );
  if (state.step === "restoring")
    return (
      <Progress
        text={`Restoring: ${formatNumber(state.done)} of ${formatNumber(state.total)} changes`}
        {...state}
      >
        <button onClick={stopBackup}>Stop</button>
        <p className="hint">
          Keep the app open. What is restored already stays when you stop or close it. Choose the
          same file again later, and only the rest is done.
        </p>
      </Progress>
    );
  if (state.step === "reading")
    return (
      <>
        <p role="status">Comparing the backup with your library…</p>
        <Waiting until={state.waitsUntil} />
        <button onClick={stopBackup}>Cancel</button>
      </>
    );
  if (state.step === "ready")
    return (
      store && (
        <Preview preview={state.preview} store={store} key={state.preview.backup.createdAt} />
      )
    );
  return (
    <>
      {state.step === "saved" && (
        <>
          <p role="status">
            <strong>The backup is ready.</strong> It has {plural(state.videos, "video")} and takes{" "}
            {formatBytes(state.file.contents.size)}.
          </p>
          <Damaged count={state.damaged} />
          <p>
            <button onClick={() => store && void saveBackupFile(store.uid, state.file)}>
              Save the file again
            </button>
          </p>
        </>
      )}
      {state.step === "restored" && (
        <p role="status">
          <strong>Your library is restored.</strong>
        </p>
      )}
      {state.step === "failed" && (
        <>
          <p role="alert">{state.message}</p>
          {state.goOn && (
            <>
              <p>What is restored already stays.</p>
              <p>
                <button className="primary" onClick={state.goOn}>
                  Go on
                </button>
              </p>
            </>
          )}
        </>
      )}
      <Start store={store} />
    </>
  );
}

function Start({ store }: { store: Store | null }) {
  const library = useWholeLibrary();
  // Asks again whenever something is counted.
  useUsage();
  const picker = useRef<HTMLInputElement>(null);
  const room = usageMeter.room();
  const reads = estimateReads(library);
  // More than a day's share has to be spread over days anyway, so it may as well begin.
  const mustWait = reads > room.reads && reads <= A_DAY.reads;
  const last = store && lastBackup(store.uid);
  const isReady = store !== null && library.ready;
  return (
    <>
      <div className="buttons">
        <button
          className="primary"
          disabled={!isReady || mustWait}
          onClick={() => store && void makeBackup(store)}
        >
          Make a backup
        </button>
        <button disabled={!isReady} onClick={() => picker.current?.click()}>
          Restore from a file
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          aria-label="Backup file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // So that the same file can be chosen again.
            event.target.value = "";
            if (file && store) void openBackup(store, file);
          }}
        />
      </div>
      {isReady && (
        <p className="hint">
          A backup reads about {plural(reads, "record")}, of the {formatNumber(DAILY_LIMITS.reads)}{" "}
          that Firebase allows for free each day.{" "}
          {mustWait && `Too few are left today. Try again after ${formatMoment(room.resetsAt)}. `}
          {reads > A_DAY.reads &&
            "That is more than one day’s share, so it goes on the next day while the app stays open. "}
          Before restoring, you see what would change.
        </p>
      )}
      {last !== null && <p>Last backup from this device: {formatMoment(new Date(last))}.</p>}
    </>
  );
}

const Waiting = ({ until }: { until: number | null }) =>
  until !== null && (
    <p className="remark">
      Enough of today’s free Firebase limit is used, and the rest is kept for normal use. It goes on
      by itself after the reset, {formatMoment(new Date(until))}, while the app stays open.
    </p>
  );

const Damaged = ({ count }: { count: number }) =>
  count > 0 && (
    <p className="remark">
      {plural(count, "record")} could not be read and {count === 1 ? "is" : "are"} left out.
    </p>
  );

function Progress({
  text,
  done,
  total,
  waitsUntil,
  children,
}: {
  text: string;
  done: number;
  total: number;
  waitsUntil: number | null;
  children: React.ReactNode;
}) {
  return (
    <>
      <p role="status">{text}</p>
      <progress value={done} max={Math.max(1, total)} aria-label="Progress" />
      <Waiting until={waitsUntil} />
      {children}
    </>
  );
}

function Preview({ preview, store }: { preview: RestorePreview; store: Store }) {
  const [undo, setUndo] = useState(false);
  useUsage();
  const { backup, plans } = preview;
  const { plan, writes, deletes } = plans[undo ? "undo" : "keep"];
  const { counts } = plan;
  const marks = plan.items.length;
  const changes: [string, string, number][] = [
    ["Videos that get back what they were", "video", counts.changedFiles],
    ["Videos put back in the library", "video", counts.addedFiles],
    ["Titles put back", "title", counts.addedTitles],
    ["Titles that get back their details", "title", counts.changedTitles],
    ["Newer titles removed, because no video uses them", "title", plan.removedTitles.length],
    ["Favorites, wishlist and watched marks put back", "title", marks],
    ["Viewings put back in the history", "viewing", plan.history.length],
    ["Profiles", "profile", plan.profiles.size],
    ["Discs", "disc", new Set([...plan.discs.keys(), ...plan.answers.keys()]).size],
    ["Library folders put back", "folder", plan.roots.size],
    [
      "Ignored videos and folders",
      "mark",
      Object.keys(plan.ignored.files).length + (plan.ignored.folders ? 1 : 0),
    ],
    ["Settings", "setting", Object.keys(plan.settings).length],
  ];
  const shown = changes.filter(([, , count]) => count > 0);
  const room = usageMeter.room();
  const since = plans.keep.plan.counts.identifiedSince;
  const isMany = writes > Math.max(0, room.writes);
  const days = Math.ceil((writes - Math.max(0, room.writes)) / A_DAY.writes);
  return (
    <>
      <p role="status">
        <strong>Backup of {formatMoment(new Date(backup.createdAt))}</strong>, with{" "}
        {plural(backup.files.size, "video")} and {plural(backup.titles.size, "title")}. Nothing is
        changed yet.
      </p>
      <Damaged count={backup.damaged} />
      {shown.length > 0 ? (
        <>
          <p>Restoring it would change this:</p>
          <dl>
            {shown.map(([name, unit, count]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{plural(count, unit)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>Your library already has everything that is in this backup.</p>
      )}
      {since > 0 && (
        <label className="check">
          <input
            type="checkbox"
            checked={undo}
            onChange={(event) => setUndo(event.target.checked)}
          />
          <span>
            Also undo what was identified since the backup
            <small>
              {plural(since, "video")} {since === 1 ? "goes" : "go"} back to not identified.
              Identification then does {since === 1 ? "it" : "them"} again.
            </small>
          </span>
        </label>
      )}
      {shown.length > 0 && (
        <>
          <p>
            Corrections that you made since the backup, to videos and titles that are in it, are
            replaced. Videos, marks and viewings that were added since stay. Your video files are
            not touched.
          </p>
          <p className="hint">
            This takes about {plural(writes, "database write")}
            {deletes > 0 && ` and ${plural(deletes, "deletion")}`}. Today{" "}
            {formatNumber(Math.max(0, Math.floor(room.writes)))} writes are left for this.
            {isMany &&
              ` The rest goes on after the reset, ${formatMoment(room.resetsAt)}${
                days > 1 ? `, and takes ${plural(days, "more day")}` : ""
              }, while the app stays open.`}
          </p>
        </>
      )}
      <div className="buttons">
        {shown.length > 0 && (
          <button className="primary" onClick={() => void restore(store, preview, undo)}>
            Restore
          </button>
        )}
        <button onClick={stopBackup}>{shown.length > 0 ? "Cancel" : "Close"}</button>
      </div>
    </>
  );
}
