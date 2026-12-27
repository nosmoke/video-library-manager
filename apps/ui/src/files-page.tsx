import {
  describeShortTracks,
  HDR_NAMES,
  discKind,
  isFileIn,
  namedPath,
  type FileEntry,
  type IgnoredFolder,
  type LibraryRoot,
} from "@vlm/core";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  filesInFolder,
  ignoreFolder,
  setIgnored,
  stopIgnoringFolder,
  useIgnoreChoice,
} from "./ignored.ts";
import { startGrouping } from "./correct-title.tsx";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { useRoots } from "./roots.ts";
import { href, replace, type Route } from "./route.ts";
import { formatDuration, formatMoment, formatNumber, plural } from "./text.ts";

const ROWS = 200;
const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Every word must be somewhere in the path, in any order. */
export function filterFiles(
  files: readonly [string, FileEntry][],
  {
    text,
    rootId,
    path = "",
    missing,
  }: { text: string; rootId: string; path?: string; missing: boolean },
): [string, FileEntry][] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter(([, file]) => {
    if (rootId && !isFileIn(file, { rootId, path })) return false;
    if (missing && !file.missing) return false;
    const filePath = file.path.toLowerCase();
    return words.every((word) => filePath.includes(word));
  });
}

type Roots = ReadonlyMap<string, LibraryRoot>;

const nameOfFolder = ({ rootId, path }: IgnoredFolder, roots: Roots): string =>
  path.slice(path.lastIndexOf("/") + 1) || (roots.get(rootId)?.name ?? "Library folder");

/** All video files, as they are on disk, except the ignored ones. */
export function FilesPage({ route }: { route: Route }) {
  const { ready } = useLibrary();
  const roots = useRoots();
  const lastScan = Math.max(0, ...[...roots.values()].map((root) => root.lastScanAt ?? 0));
  return (
    <>
      <h1>Files</h1>
      <p>
        {lastScan > 0
          ? `Last scanned ${formatMoment(new Date(lastScan))}.`
          : ready && "The library has not been completely scanned yet."}{" "}
        Tick the videos that you want to ignore, or open a folder by its name to ignore all of it.
      </p>
      <Files route={route} isIgnored={false} />
    </>
  );
}

/** Only the ignored files, to check them and to bring them back. */
export function IgnoredPage({ route }: { route: Route }) {
  const { ready, ignored, ignoredMarks } = useLibrary();
  const isEmpty = ignored.size === 0 && ignoredMarks.folders.length === 0;
  return (
    <>
      <h1>Ignored</h1>
      {ready && isEmpty ? (
        <section className="empty">
          <h2>Nothing is ignored</h2>
          <p>
            Ignore a video with X, or with the button on its page. In <a href="#/files">Files</a>,
            you can ignore many at once, or a whole folder. They stay on your disks, and you can
            bring them back here at any time.
          </p>
        </section>
      ) : (
        <>
          <p>
            These videos are left out of browsing, search, Review and identification. They stay on
            your disks, and keep their history and marks.
          </p>
          <IgnoredFolders />
          <Files route={route} isIgnored />
        </>
      )}
    </>
  );
}

function IgnoredFolders() {
  // Ignoring goes for every profile, but only what this one may see is listed.
  const whole = useWholeLibrary();
  const library = useLibrary();
  const roots = useRoots();
  const folders = useMemo(
    () =>
      library.ignoredMarks.folders
        .filter(({ rootId }) => roots.has(rootId))
        .map((folder) => ({ folder, count: filesInFolder(library, folder).length }))
        .filter(({ count }) => count > 0 || library === whole)
        .toSorted((a, b) => byPath.compare(a.folder.path, b.folder.path)),
    [library, whole, roots],
  );
  if (folders.length === 0) return null;
  return (
    <section>
      <h2>Folders</h2>
      <p>New videos in these are ignored too.</p>
      <ul className="rows ignored-folders">
        {folders.map(({ folder, count }) => {
          const name = nameOfFolder(folder, roots);
          return (
            <li key={`${folder.rootId}/${folder.path}`}>
              <FolderPath page="ignored" folder={folder} roots={roots} />
              <span className="quiet-text">{plural(count, "video")}</span>
              <button
                aria-label={`Stop ignoring the folder ${name}`}
                onClick={() => stopIgnoringFolder(whole, folder, name)}
              >
                Stop ignoring
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Files({ route, isIgnored }: { route: Route; isIgnored: boolean }) {
  // Ignoring goes for every profile, but only what this one may see is listed.
  const whole = useWholeLibrary();
  const library = useLibrary();
  const { files, ignored } = library;
  const roots = useRoots();
  const page = isIgnored ? "ignored" : "files";
  const [rows, setRows] = useState(ROWS);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const text = useDeferredValue(route.query.get("q") ?? "");
  const rootId = route.query.get("folder") ?? "";
  const path = route.query.get("in") ?? "";
  const missing = route.query.has("missing");

  const sorted = useMemo(
    () =>
      [...files]
        .filter(([id]) => ignored.has(id) === isIgnored)
        .toSorted(([, a], [, b]) => byPath.compare(a.path, b.path)),
    [files, ignored, isIgnored],
  );
  const found = useMemo(
    () => filterFiles(sorted, { text, rootId, path, missing }),
    [sorted, text, rootId, path, missing],
  );
  // Only what the filters show, so that nothing is changed unseen.
  const chosen = useMemo(
    () => found.filter(([id]) => picked.has(id)).map(([id]) => id),
    [found, picked],
  );
  const pick = (ids: string[], isPicked: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids)
        if (isPicked) next.add(id);
        else next.delete(id);
      return next;
    });
  const changeChosen = () => {
    setIgnored(whole, chosen, !isIgnored);
    setPicked(new Set());
  };
  useIgnoreChoice(chosen.length > 0 ? changeChosen : null);

  const change = (key: string, value: string) => {
    const query = new URLSearchParams(route.query);
    if (value) query.set(key, value);
    else query.delete(key);
    if (key === "folder") query.delete("in");
    setRows(ROWS);
    replace(href(page, null, query));
  };
  const folder = { rootId, path };

  return (
    <>
      <form className="filters" role="search" onSubmit={(event) => event.preventDefault()}>
        <input
          type="search"
          aria-label={isIgnored ? "Search ignored files" : "Search files"}
          placeholder="Name or folder"
          dir="auto"
          value={route.query.get("q") ?? ""}
          onChange={(event) => change("q", event.target.value)}
        />
        {roots.size > 1 && (
          <select
            aria-label="Library folder"
            value={rootId}
            onChange={(event) => change("folder", event.target.value)}
          >
            <option value="">All folders</option>
            {[...roots].map(([id, { name }]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        <label>
          <input
            type="checkbox"
            checked={missing}
            onChange={(event) => change("missing", event.target.checked ? "1" : "")}
          />
          Only missing
        </label>
      </form>
      {rootId && (
        <section className="open-folder" aria-label="Folder">
          <FolderPath page={page} folder={folder} roots={roots} />
          <button onClick={() => change("folder", "")}>Show all folders</button>
          {!isIgnored && (
            <button onClick={() => ignoreFolder(whole, folder, nameOfFolder(folder, roots))}>
              Ignore this folder
            </button>
          )}
        </section>
      )}
      <p role="status">{plural(found.length, "file")}</p>
      {found.length > 0 && (
        <table className="files">
          <thead>
            <tr>
              <th scope="col">
                <Pick
                  name={`Choose all ${plural(found.length, "file")}`}
                  isPicked={chosen.length === found.length}
                  isPartly={chosen.length > 0 && chosen.length < found.length}
                  onChange={(isPicked) =>
                    pick(
                      found.map(([id]) => id),
                      isPicked,
                    )
                  }
                />
              </th>
              <th scope="col">Name</th>
              <th scope="col">Length</th>
              <th scope="col">Quality</th>
            </tr>
          </thead>
          <tbody>
            {found.slice(0, rows).map(([id, file]) => (
              <FileRow
                key={id}
                id={id}
                file={file}
                page={page}
                roots={roots}
                isPicked={picked.has(id)}
                onPick={(isPicked) => pick([id], isPicked)}
              />
            ))}
          </tbody>
        </table>
      )}
      {found.length > rows && (
        <button onClick={() => setRows(rows + ROWS)}>
          Show more ({formatNumber(found.length - rows)} left)
        </button>
      )}
      {chosen.length > 0 && (
        <section className="choosing" aria-label="Chosen files">
          <p role="status">{plural(chosen.length, "file")} chosen</p>
          <button onClick={() => setPicked(new Set())}>Choose none</button>
          {!isIgnored && (
            <button onClick={() => startGrouping(chosen)}>Group into a series…</button>
          )}
          <button className="primary" onClick={changeChosen}>
            {isIgnored ? "Stop ignoring" : "Ignore"}
          </button>
        </section>
      )}
    </>
  );
}

function Pick({
  name,
  isPicked,
  isPartly = false,
  onChange,
}: {
  name: string;
  isPicked: boolean;
  isPartly?: boolean;
  onChange: (isPicked: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = isPartly;
  });
  return (
    <label className="choose">
      <input
        ref={box}
        type="checkbox"
        aria-label={name}
        checked={isPicked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function TrackList({ file }: { file: FileEntry }) {
  const parts = describeShortTracks(file);
  return parts.length > 0 && <span className="folder">{parts.join(" · ")}</span>;
}

/** Each part leads to the files in that folder. */
function FolderPath({
  page,
  folder: { rootId, path },
  roots,
}: {
  page: "files" | "ignored";
  folder: IgnoredFolder;
  roots: Roots;
}) {
  const parts = path === "" ? [] : path.split("/");
  const places = [
    { name: roots.get(rootId)?.name ?? "Library folder", inside: "" },
    ...parts.map((name, index) => ({ name, inside: parts.slice(0, index + 1).join("/") })),
  ];
  return (
    <span className="folder">
      {/* Each name is isolated, so that Hebrew and English ones keep their order. */}
      {places.map(({ name, inside }, index) => {
        const query = new URLSearchParams({ folder: rootId });
        if (inside) query.set("in", inside);
        return (
          <span key={index}>
            {index > 0 && " / "}
            <a href={href(page, null, query)}>
              <bdi>{name}</bdi>
            </a>
          </span>
        );
      })}
    </span>
  );
}

function FileRow({
  id,
  file,
  page,
  roots,
  isPicked,
  onPick,
}: {
  id: string;
  file: FileEntry;
  page: "files" | "ignored";
  roots: Roots;
  isPicked: boolean;
  onPick: (isPicked: boolean) => void;
}) {
  const disc = discKind(file.path);
  // A disc is known by the folder that it is in.
  const path = namedPath(file.path);
  const at = path.lastIndexOf("/");
  const name = path.slice(at + 1) || roots.get(file.rootId)?.name || file.path;
  const folder = { rootId: file.rootId, path: path.slice(0, Math.max(0, at)) };
  return (
    <tr className={file.missing ? "missing" : undefined} data-target={`file_${id}`}>
      <td>
        <Pick name={`Choose ${name}`} isPicked={isPicked} onChange={onPick} />
      </td>
      <td>
        {page === "ignored" ? (
          <a href={href("file", id)}>
            <bdi>{name}</bdi>
          </a>
        ) : (
          <bdi>{name}</bdi>
        )}
        {disc && <span className="tag">{disc}</span>}
        {file.missing && <span className="tag">Missing</span>}
        <FolderPath page={page} folder={folder} roots={roots} />
        <TrackList file={file} />
      </td>
      <td>{file.durationSeconds === null ? "" : formatDuration(file.durationSeconds)}</td>
      <td>
        {[file.height && `${file.height}p`, file.hdr && HDR_NAMES[file.hdr]]
          .filter(Boolean)
          .join(" ")}
      </td>
    </tr>
  );
}
