import { useRef, useState } from "react";
import { services } from "./firebase.ts";
import {
  acceptFolder,
  finderParts,
  lookForFolders,
  missingFolders,
  recognizeFolder,
  stopLooking,
  useFinderStatus,
  type FinderStatus,
} from "./folder-finder.ts";
import { useWholeLibrary } from "./library-index.ts";
import { LinkDialog, LinkSeveralDialog } from "./link-dialog.tsx";
import { getLocalSettings, updateLocalSettings, useLocalSettings } from "./local-settings.ts";
import { native } from "./platform.ts";
import {
  addFolder,
  deleteFolder,
  folderName,
  forgetFolder,
  setRemoving as markRemoving,
  useRoots,
} from "./roots.ts";
import { ScanControls, isWorking } from "./scan-controls.tsx";
import { scanner, useScanStatus, type ScanProblem } from "./scanner.ts";
import { formatMoment, plural } from "./text.ts";

const PROBLEMS_SHOWN = 100;
const REFRESH_CHOICES = [
  [1, "Every hour"],
  [6, "Every 6 hours"],
  [24, "Every day"],
  [0, "Never"],
] as const;

/** Choosing and scanning the folders of this PC. */
export function LibraryFolders() {
  const { rootLocations, refreshHours } = useLocalSettings();
  const roots = useRoots();
  const { files } = useWholeLibrary();
  const status = useScanStatus();
  const finder = useFinderStatus();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [linkingAll, setLinkingAll] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = services?.auth.currentUser?.uid;
  if (!services || !uid) return null;
  const { db } = services;

  const counts = new Map<string, number>();
  for (const { rootId } of files.values()) counts.set(rootId, (counts.get(rootId) ?? 0) + 1);
  const nameOf = (id: string) => roots.get(id)?.name ?? folderName(rootLocations[id] ?? "Unknown");
  const elsewhere = [...roots].flatMap(([id, { removing: isLeaving }]) =>
    rootLocations[id] === undefined && !isLeaving ? [id] : [],
  );
  const parts = finderParts(db, uid, roots, files);

  const remove = async (id: string) => {
    setError(null);
    try {
      // First, so that another PC does not add them again meanwhile.
      markRemoving(db, uid, id, true);
      if (await scanner.removeFiles(id)) deleteFolder(db, uid, id);
      else if (scanner.get().state === "idle") markRemoving(db, uid, id, false); // stopped
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };
  const problems = status.state === "idle" ? (status.result?.problems ?? []) : [];

  return (
    <>
      <h2>Library folders</h2>
      {Object.keys(rootLocations).length === 0 && (
        <p>
          Choose the folders that hold your videos. The app only reads them, and adds one small
          hidden file to each so that your other PCs recognize it. Your videos are never changed.
        </p>
      )}
      <ul className="folders">
        {Object.entries(rootLocations).map(([id, location]) => (
          <li key={id}>
            <div>
              <h3>
                <bdi>{nameOf(id)}</bdi>
              </h3>
              <p className="selectable">
                <bdi>{location}</bdi>
              </p>
              <p>
                {plural(counts.get(id) ?? 0, "video")}
                {" · "}
                {roots.get(id)?.removing
                  ? "partly taken out of the library; remove it again to finish"
                  : roots.get(id)?.lastScanAt
                    ? `scanned ${formatMoment(new Date(roots.get(id)!.lastScanAt!))}`
                    : "not completely scanned yet"}
              </p>
            </div>
            <button
              disabled={isWorking(status)}
              aria-label={`Remove ${nameOf(id)}`}
              onClick={() => {
                setRemoving(id);
                dialog.current?.showModal();
              }}
            >
              Remove…
            </button>
          </li>
        ))}
      </ul>
      <AddFolder />
      {error && <p role="alert">{error}</p>}
      {finder.used.map(({ rootId, location }) => (
        <p key={rootId} role="status">
          Found “<bdi>{nameOf(rootId)}</bdi>” on this PC at <bdi>{location}</bdi>.
        </p>
      ))}
      {finder.offered.map((folder) => (
        <p key={folder.location} role="status">
          <bdi>{folder.location}</bdi> {folder.isMarked ? "is" : "looks like"} your library folder “
          <bdi>{nameOf(folder.rootId)}</bdi>”.{" "}
          <button disabled={isWorking(status)} onClick={() => acceptFolder(folder)}>
            Use it on this PC
          </button>
        </p>
      ))}
      {elsewhere.length > 0 && (
        <>
          <h3>On your other PCs</h3>
          <p>Link a folder to its place on this PC, to scan it and play its videos here.</p>
          {elsewhere.length > 1 && (
            <p>
              <button
                className="primary"
                disabled={isWorking(status)}
                onClick={() => setLinkingAll(true)}
              >
                Link all from one folder…
              </button>
            </p>
          )}
          <ul className="folders">
            {elsewhere.map((id) => (
              <li key={id}>
                <div>
                  <h4>
                    <bdi>{nameOf(id)}</bdi>
                  </h4>
                  <p>{plural(counts.get(id) ?? 0, "video")} · not linked on this PC</p>
                </div>
                <button
                  disabled={isWorking(status)}
                  aria-label={`Link ${nameOf(id)}`}
                  onClick={() => setLinking(id)}
                >
                  Link…
                </button>
              </li>
            ))}
          </ul>
          <Search finder={finder} onStart={() => void lookForFolders(parts, true)} />
        </>
      )}
      {linkingAll && (
        <LinkSeveralDialog
          rootIds={elsewhere}
          nameOf={nameOf}
          parts={parts}
          onClose={() => setLinkingAll(false)}
        />
      )}
      {linking && (
        <LinkDialog
          key={linking}
          rootId={linking}
          name={nameOf(linking)}
          parts={parts}
          onClose={() => setLinking(null)}
        />
      )}
      {Object.keys(rootLocations).length > 0 && (
        <p>
          <label>
            Scan by itself while the app is open:{" "}
            <select
              value={refreshHours}
              onChange={(event) =>
                updateLocalSettings({ refreshHours: Number(event.target.value) })
              }
            >
              {REFRESH_CHOICES.map(([hours, label]) => (
                <option key={hours} value={hours}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </p>
      )}
      <ScanControls />
      {problems.length > 0 && <Problems problems={problems} nameOf={nameOf} />}

      <dialog ref={dialog} className="question" aria-labelledby="remove-title">
        <h2 id="remove-title">
          Remove “<bdi>{removing && nameOf(removing)}</bdi>”?
        </h2>
        <p>Nothing on your disk changes in either case.</p>
        <form method="dialog">
          <button autoFocus>Cancel</button>
          <button onClick={() => removing && forgetFolder(removing)}>
            Only stop scanning it on this PC
          </button>
          <button className="danger" onClick={() => removing && void remove(removing)}>
            Take its {plural((removing && counts.get(removing)) || 0, "video")} out of the library
          </button>
        </form>
      </dialog>
    </>
  );
}

/** The button to choose a folder of this PC. */
export function AddFolder({ isMain = false }: { isMain?: boolean }) {
  const roots = useRoots();
  const { files } = useWholeLibrary();
  const status = useScanStatus();
  const [error, setError] = useState<string | null>(null);
  const uid = services?.auth.currentUser?.uid;
  if (!services || !uid) return null;
  const { db } = services;
  const add = async () => {
    setError(null);
    try {
      const location = await native.pickFolder();
      if (!location) return;
      const parts = finderParts(db, uid, roots, files);
      await addFolder(db, uid, location, roots, native, async (place) =>
        recognizeFolder(
          place,
          await missingFolders(parts, getLocalSettings().rootLocations),
          parts,
        ),
      );
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };
  return (
    <>
      <button
        className={isMain ? "primary" : undefined}
        onClick={() => void add()}
        disabled={isWorking(status)}
      >
        Add a folder…
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

/** Looks for the folders of other PCs on this one, and says how far that is. */
function Search({ finder, onStart }: { finder: FinderStatus; onStart: () => void }) {
  const { state, looking, unanswered, used, offered } = finder;
  return (
    <>
      <p>
        {state === "looking" ? (
          <button onClick={stopLooking}>Stop looking</button>
        ) : (
          <button onClick={onStart}>Look for them on this PC</button>
        )}
      </p>
      {state === "looking" && (
        <p role="status">
          Looking
          {looking.length > 0 && (
            <>
              {" "}
              in <bdi>{looking.join(", ")}</bdi>
            </>
          )}
          … This can take a minute or two. You can link a folder yourself meanwhile.
        </p>
      )}
      {state === "done" && used.length + offered.length === 0 && (
        <p role="status">None were found. Link them yourself above.</p>
      )}
      {state !== "looking" && unanswered.length > 0 && (
        <p>
          No answer from <bdi>{unanswered.join(", ")}</bdi>.
        </p>
      )}
      {state === "failed" && <p role="alert">The search did not work.</p>}
    </>
  );
}

function Problems({
  problems,
  nameOf,
}: {
  problems: ScanProblem[];
  nameOf: (id: string) => string;
}) {
  const wholeFolders = problems.filter(({ path }) => path === null);
  const files = problems.filter(({ path }) => path !== null);
  return (
    <>
      {wholeFolders.map(({ rootId, reason }) => (
        <p key={rootId} role="alert">
          “<bdi>{nameOf(rootId)}</bdi>” was not scanned, and nothing about it was changed. {reason}
        </p>
      ))}
      {files.length > 0 && (
        <details>
          <summary>{plural(files.length, "item")} could not be read</summary>
          <p>They are tried again in the next scan.</p>
          <ul>
            {files.slice(0, PROBLEMS_SHOWN).map(({ rootId, path, reason }) => (
              <li key={`${rootId}/${path}`}>
                <bdi>{path}</bdi>: {reason}
              </li>
            ))}
            {files.length > PROBLEMS_SHOWN && <li>and {files.length - PROBLEMS_SHOWN} more</li>}
          </ul>
        </details>
      )}
    </>
  );
}
