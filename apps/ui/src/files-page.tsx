import { describeShortTracks, discKind, namedPath, type FileEntry } from "@vlm/core";
import { useDeferredValue, useMemo, useState } from "react";
import { useLibrary } from "./library-index.ts";
import { useRoots } from "./roots.ts";
import { href, replace, type Route } from "./route.ts";
import { formatDuration, formatMoment, formatNumber, plural } from "./text.ts";

const ROWS = 200;
const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Every word must be somewhere in the path, in any order. */
export function filterFiles(
  files: readonly [string, FileEntry][],
  { text, rootId, missing }: { text: string; rootId: string; missing: boolean },
): [string, FileEntry][] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter(([, file]) => {
    if (rootId && file.rootId !== rootId) return false;
    if (missing && !file.missing) return false;
    const path = file.path.toLowerCase();
    return words.every((word) => path.includes(word));
  });
}

/** All video files, as they are on disk. */
export function FilesPage({ route }: { route: Route }) {
  const { files, ready } = useLibrary();
  const roots = useRoots();
  const [rows, setRows] = useState(ROWS);
  const text = useDeferredValue(route.query.get("q") ?? "");
  const rootId = route.query.get("folder") ?? "";
  const missing = route.query.has("missing");

  const sorted = useMemo(
    () => [...files].toSorted(([, a], [, b]) => byPath.compare(a.path, b.path)),
    [files],
  );
  const found = useMemo(
    () => filterFiles(sorted, { text, rootId, missing }),
    [sorted, text, rootId, missing],
  );
  const change = (key: string, value: string) => {
    const query = new URLSearchParams(route.query);
    if (value) query.set(key, value);
    else query.delete(key);
    setRows(ROWS);
    replace(href("files", null, query));
  };
  const lastScan = Math.max(0, ...[...roots.values()].map((root) => root.lastScanAt ?? 0));

  return (
    <>
      <h1>Files</h1>
      <p>
        {lastScan > 0
          ? `Last scanned ${formatMoment(new Date(lastScan))}.`
          : ready && "The library has not been completely scanned yet."}
      </p>
      <form className="filters" role="search" onSubmit={(event) => event.preventDefault()}>
        <input
          type="search"
          aria-label="Search files"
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
      <p role="status">{plural(found.length, "file")}</p>
      {found.length > 0 && (
        <table className="files">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Length</th>
              <th scope="col">Quality</th>
            </tr>
          </thead>
          <tbody>
            {found.slice(0, rows).map(([id, file]) => (
              <FileRow key={id} file={file} root={roots.get(file.rootId)?.name} />
            ))}
          </tbody>
        </table>
      )}
      {found.length > rows && (
        <button onClick={() => setRows(rows + ROWS)}>
          Show more ({formatNumber(found.length - rows)} left)
        </button>
      )}
    </>
  );
}

function TrackList({ file }: { file: FileEntry }) {
  const parts = describeShortTracks(file);
  return parts.length > 0 && <span className="folder">{parts.join(" · ")}</span>;
}

function FileRow({ file, root }: { file: FileEntry; root: string | undefined }) {
  const disc = discKind(file.path);
  // A disc is known by the folder that it is in.
  const path = namedPath(file.path) || root || file.path;
  const at = path.lastIndexOf("/");
  const folder = [
    namedPath(file.path) && root,
    ...path.slice(0, Math.max(0, at)).split("/"),
  ].filter(Boolean);
  return (
    <tr className={file.missing ? "missing" : undefined}>
      <td>
        <bdi>{path.slice(at + 1)}</bdi>
        {disc && <span className="tag">{disc}</span>}
        {file.missing && <span className="tag">Missing</span>}
        {/* Each name is isolated, so that Hebrew and English ones keep their order. */}
        <span className="folder">
          {folder.map((part, index) => (
            <span key={index}>
              {index > 0 && " / "}
              <bdi>{part}</bdi>
            </span>
          ))}
        </span>
        <TrackList file={file} />
      </td>
      <td>{file.durationSeconds === null ? "" : formatDuration(file.durationSeconds)}</td>
      <td>{file.height === null ? "" : `${file.height}p`}</td>
    </tr>
  );
}
