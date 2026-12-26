/** The titles without a poster in any source, with all pictures that were found for each. */
import {
  CONCERT_LABEL,
  WEB_SERIES_LABEL,
  libraryPath,
  pictureOptionsSchema,
  type PictureOption,
  type TitleEntry,
} from "@vlm/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCatalog } from "../catalog.ts";
import { services } from "../firebase.ts";
import { useLibrary, type LibraryIndex } from "../library-index.ts";
import { Bytes, doc, getDoc } from "../metered.ts";
import { can, openLink } from "../platform.ts";
import { href } from "../route.ts";
import { formatDuration, formatNumber, plural } from "../text.ts";
import { KIND_NAMES } from "./correct-dialog.tsx";
import { identifier, useRunnerState } from "./identifier.ts";
import { findMoreInVideo } from "./pictures.ts";
import { asIdentifyError } from "./problem.ts";
import { wantPictures } from "./runner.ts";
import { choosePicture, keepPictures, type Store } from "./save.ts";

/** Each one is a record of up to 250 KB. */
const PAGE = 12;

type Option = PictureOption & { image: Bytes; address: string };
interface Found {
  options: Option[];
  chosen: number | null;
}

/** The titles whose pictures nobody has looked at, by name. */
export function posterItems(library: LibraryIndex): string[] {
  const shown = new Set<string>();
  for (const [id, { titleId, missing, hasThumbnail }] of library.files)
    if (titleId && !missing && hasThumbnail && !library.ignored.has(id)) shown.add(titleId);
  return [...library.titles]
    .filter(
      ([id, { picture, posterPath }]) =>
        picture?.state === "review" && !posterPath && shown.has(id),
    )
    .toSorted(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([id]) => id);
}

const storeNow = (): Store | null => {
  const uid = services?.auth.currentUser?.uid;
  return services && uid ? { db: services.db, uid } : null;
};

export function PosterReview() {
  const library = useLibrary();
  const waiting = useMemo(() => posterItems(library), [library]);
  // One that was decided stays until the page is left, so that a slip can be corrected at once.
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [listed, setListed] = useState<string[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const all = [...listed, ...waiting.filter((id) => !listed.includes(id))].filter(
    (id) => library.titles.has(id) && (decided.has(id) || waiting.includes(id)),
  );
  // Those on the page keep their places while others come and go.
  if (all.length !== listed.length || all.some((id, i) => id !== listed[i])) setListed(all);

  const visible = all.slice(0, shown);
  const open = visible.filter((id) => !decided.has(id));
  const decide = async (ids: string[], save: (store: Store) => Promise<void>) => {
    const store = storeNow();
    if (!store) return false;
    setError(null);
    setSaving(true);
    try {
      setDecided((before) => new Set([...before, ...ids]));
      await save(store);
      return true;
    } catch (failure) {
      setDecided((before) => new Set([...before].filter((id) => !ids.includes(id))));
      setError(asIdentifyError(failure).message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {all.length === 0 ? (
        <section className="empty">
          <h2>No posters to review</h2>
          <p>
            For a title that has no poster in TMDB or the other sources, the app looks on the web
            and in the video itself. What it finds appears here.
          </p>
        </section>
      ) : (
        <p>
          These titles have no poster in TMDB or the other sources. The app chose one of the
          pictures that it found. Keep it, or click a better one.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {can("identify") && <LookNow library={library} />}
      <ul className="poster-review">
        {visible.map((id) => (
          <PosterChoice
            key={id}
            titleId={id}
            title={library.titles.get(id)!}
            isDecided={decided.has(id)}
            isSaving={saving}
            decide={(save) => decide([id], save)}
          />
        ))}
      </ul>
      {open.length > 1 && (
        <p>
          <button
            className="primary"
            disabled={saving}
            onClick={() => void decide(open, (store) => keepPictures(store, open))}
          >
            Keep all {open.length} on this page
          </button>
        </p>
      )}
      {all.length > shown && (
        <button onClick={() => setShown(shown + PAGE)}>
          Show more ({formatNumber(all.length - shown)} left)
        </button>
      )}
    </>
  );
}

function PosterChoice({
  titleId,
  title,
  isDecided,
  isSaving,
  decide,
}: {
  titleId: string;
  title: TitleEntry;
  isDecided: boolean;
  isSaving: boolean;
  decide: (save: (store: Store) => Promise<void>) => Promise<boolean>;
}) {
  const { uid, files: entries } = useLibrary();
  const { filesOf } = useCatalog();
  const [found, setFound] = useState<Found | "failed" | null>(null);
  const [isLooking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Where in the video the first look for more pictures begins, and how many there were. */
  const [start] = useState(() => Math.random());
  const looks = useRef(0);
  useEffect(() => {
    if (!services || !uid) return;
    let addresses: string[] = [];
    let gone = false;
    getDoc(doc(services.db, libraryPath(uid, "pictures", titleId)))
      .then((snapshot) => {
        if (gone) return;
        const record = pictureOptionsSchema.safeParse(snapshot.data()).data;
        const images = (snapshot.get("options") ?? []) as { image: Bytes }[];
        const options = (record?.options ?? []).map((option, i): Option => {
          const { image } = images[i]!;
          const blob = new Blob([new Uint8Array(image.toUint8Array())], { type: "image/jpeg" });
          return { ...option, image, address: URL.createObjectURL(blob) };
        });
        addresses = options.map(({ address }) => address);
        setFound(record ? { options, chosen: record.chosen } : "failed");
      })
      .catch(() => !gone && setFound("failed"));
    return () => {
      gone = true;
      for (const address of addresses) URL.revokeObjectURL(address);
    };
  }, [uid, titleId]);

  const files = filesOf.get(titleId) ?? [];
  const own = files.filter((file) => file.hasThumbnail);
  const fileId = (own.find((file) => file.role === "main") ?? own[0] ?? files[0])?.id;
  const chosen = found && found !== "failed" ? found.chosen : null;

  const choose = async (position: number | null) => {
    if (!found || found === "failed" || !fileId) return;
    const picture = position === null ? null : found.options[position]!;
    if (await decide((store) => choosePicture(store, titleId, fileId, picture)))
      setFound((now) => (now && now !== "failed" ? { ...now, chosen: position } : now));
  };

  /** The new pictures are only on this page. One that is chosen is saved like any other. */
  const lookForMore = async () => {
    const file = fileId && entries.get(fileId);
    if (!found || found === "failed" || !file) return;
    setLooking(true);
    setProblem(null);
    try {
      const shown = found.options.flatMap(({ seconds }) => seconds ?? []);
      const more = await findMoreInVideo(file, title, shown, looks.current++, start);
      const options = more.map(({ from, page, seconds, width, height, jpegBase64 }): Option => ({
        from, page, seconds, width, height,
        image: Bytes.fromBase64String(jpegBase64),
        address: `data:image/jpeg;base64,${jpegBase64}`,
      })); // prettier-ignore
      // Another picture may have been chosen in the meantime.
      setFound((now) =>
        now && now !== "failed" ? { ...now, options: [...now.options, ...options] } : now,
      );
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLooking(false);
    }
  };

  const about = [
    title.isWeb ? WEB_SERIES_LABEL : title.isConcert ? CONCERT_LABEL : KIND_NAMES[title.kind],
    title.performer,
    title.year,
  ];
  return (
    <li className={isDecided ? "decided" : undefined}>
      <div className="poster-review-head">
        <div>
          <h2>
            <a href={href("title", titleId)}>
              <bdi>{title.name}</bdi>
            </a>
          </h2>
          <p>{about.filter(Boolean).join(" · ")}</p>
          {files[0] && (
            <p className="path">
              <bdi>{files[0].path}</bdi>
            </p>
          )}
        </div>
        <div className="buttons">
          {isDecided ? (
            <span role="status">Saved</span>
          ) : (
            <button
              className="primary"
              disabled={isSaving || !found}
              onClick={() => void decide((store) => keepPictures(store, [titleId]))}
            >
              Keep
            </button>
          )}
          <button
            disabled={isSaving || !found || found === "failed" || (isDecided && chosen === null)}
            onClick={() => void choose(null)}
          >
            No picture
          </button>
        </div>
      </div>
      {found === "failed" && <p role="alert">The pictures could not be loaded.</p>}
      {found === null && <p className="hint">Loading…</p>}
      {found && found !== "failed" && (
        <ul className="picture-options" aria-label={`Pictures for ${title.name}`}>
          {found.options.map((option, i) => (
            <li key={`${i}`}>
              <button
                className="picture-option"
                aria-pressed={i === chosen}
                aria-label={`${sourceText(option)}${option.page ? ` ${siteOf(option.page)}` : ""}`}
                disabled={isSaving}
                onClick={() => void choose(i)}
              >
                <img src={option.address} alt="" width={option.width} height={option.height} />
              </button>
              <span>
                {option.page ? (
                  <button className="link" onClick={() => void openLink(option.page!)}>
                    {siteOf(option.page)}
                  </button>
                ) : (
                  sourceText(option)
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {can("identify") && found && found !== "failed" && (
        <p className="more-pictures">
          <button disabled={isLooking} onClick={() => void lookForMore()}>
            {isLooking ? "Looking in the video…" : "More from the video"}
          </button>
          {problem && <span role="alert">{problem}</span>}
        </p>
      )}
    </li>
  );
}

function sourceText({ from, seconds }: PictureOption): string {
  if (from === "web") return "From the web:";
  const place = seconds === null ? "" : `, at ${formatDuration(seconds)}`;
  return from === "title" ? `Title in the video${place}` : `From the video${place}`;
}

const siteOf = (page: string) => URL.parse(page)?.hostname.replace(/^www\./, "") ?? page;

/** New videos are identified before posters are looked for, unless a person cannot wait. */
function LookNow({ library }: { library: LibraryIndex }) {
  const { working, done, total, picturesFirst, problem, waitsForScan } = useRunnerState();
  const left = useMemo(() => wantPictures(library).length, [library]);
  const isLooking = working === "picturing";
  if (!isLooking && !picturesFirst && left === 0) return null;
  return (
    <section className="try-again" aria-label="Looking for posters">
      <p role="status">
        {isLooking
          ? `Looking for posters: ${formatNumber(done)} of ${formatNumber(total)}`
          : picturesFirst && waitsForScan
            ? "This goes on after the library is scanned."
            : `${plural(left, "title")} without a poster ${left === 1 ? "was" : "were"} not looked up yet.`}
      </p>
      {picturesFirst && problem && (
        <p role="alert">
          {problem.message} <a href={href("identification")}>Look at Identification</a>
        </p>
      )}
      {picturesFirst ? (
        <button onClick={() => void identifier.findPictures(false)}>Stop looking</button>
      ) : (
        !isLooking && (
          <>
            <button onClick={() => void identifier.findPictures(true)}>Look for posters now</button>
            <p className="hint">
              Otherwise this comes after all videos are identified. Claude searches the web, which
              uses your Claude plan, and only the names and years of the titles are sent. The videos
              are looked at on this PC.
            </p>
          </>
        )
      )}
    </section>
  );
}
