import { useRef, useState } from "react";
import { services } from "./firebase.ts";
import { useWholeLibrary } from "./library-index.ts";
import { useLocalSettings } from "./local-settings.ts";
import { native } from "./platform.ts";
import { addFolder, deleteFolder, folderName, forgetFolder, useRoots } from "./roots.ts";
import { ScanControls, isWorking } from "./scan-controls.tsx";
import { scanner, useScanStatus, type ScanProblem } from "./scanner.ts";
import { formatMoment, plural } from "./text.ts";

const PROBLEMS_SHOWN = 100;

/** Choosing and scanning the folders of this PC. */
export function LibraryFolders() {
  const { rootLocations } = useLocalSettings();
  const roots = useRoots();
  const { files } = useWholeLibrary();
  const status = useScanStatus();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = services?.auth.currentUser?.uid;
  if (!services || !uid) return null;
  const { db } = services;

  const counts = new Map<string, number>();
  for (const { rootId } of files.values()) counts.set(rootId, (counts.get(rootId) ?? 0) + 1);
  const nameOf = (id: string) => roots.get(id)?.name ?? folderName(rootLocations[id] ?? "Unknown");
  const elsewhere = [...roots.keys()].filter((id) => rootLocations[id] === undefined);

  const add = async () => {
    setError(null);
    try {
      const location = await native.pickFolder();
      if (location) await addFolder(db, uid, location, roots, native);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };
  const remove = async (id: string) => {
    if (await scanner.removeFiles(id)) deleteFolder(db, uid, id);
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
                {roots.get(id)?.lastScanAt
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
      <button onClick={() => void add()} disabled={isWorking(status)}>
        Add a folder…
      </button>
      {error && <p role="alert">{error}</p>}
      {elsewhere.length > 0 && (
        <p>
          On your other PCs: <bdi>{elsewhere.map(nameOf).join(", ")}</bdi>. If this PC can reach one
          of them, add it here too.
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
