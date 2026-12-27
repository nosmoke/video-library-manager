/** Lets a person choose another picture for a title without a poster, also after the review. */
import {
  libraryPath,
  maySearch,
  type CatalogFile,
  type FileEntry,
  type Item,
  type NewPicture,
  type TitleEntry,
} from "@vlm/core";
import { useEffect, useState } from "react";
import { Dialog } from "../dialog.tsx";
import { useLibrary } from "../library-index.ts";
import { doc, getDoc, type Bytes } from "../metered.ts";
import { can, native } from "../platform.ts";
import { useWatching } from "../watching.ts";
import { askPages } from "./ask-claude.ts";
import {
  MoreFromVideo,
  PictureOptions,
  pictureFileOf,
  storeNow,
  toOption,
  type Option,
} from "./picture-options.tsx";
import { findInVideo, findOnWeb } from "./pictures.ts";
import { asIdentifyError } from "./problem.ts";
import { choosePicture, type Store } from "./save.ts";

/** The videos and Claude are needed for it, so only the Windows app has it. */
export function PictureButton({ item, files }: { item: Item; files: readonly CatalogFile[] }) {
  const [isOpen, setOpen] = useState(false);
  const title = useLibrary().titles.get(item.target.id);
  const file = pictureFileOf(files);
  if (!can("identify") || item.posterPath || !title || !file) return null;
  return (
    <>
      <button onClick={() => setOpen(true)}>Change picture…</button>
      {isOpen && (
        <PictureDialog
          titleId={item.target.id}
          title={title}
          name={item.name}
          file={file}
          hasPicture={item.stillFrom !== null}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The picture that the title has now. */
async function currentPicture({ db, uid }: Store, fileId: string): Promise<Option | null> {
  const record = await getDoc(doc(db, libraryPath(uid, "thumbnails", fileId)));
  if (!record.exists()) return null;
  const { image, width, height } = record.data() as Record<"width" | "height", number> & {
    image: Bytes;
  };
  const address = `data:image/jpeg;base64,${image.toBase64()}`;
  return { from: "video", page: null, seconds: null, width, height, image, address, isCurrent: true }; // prettier-ignore
}

/** Null when Windows cannot reach the video now. */
const lookInVideo = (file: FileEntry, title: TitleEntry): Promise<NewPicture[] | null> =>
  findInVideo(file, title).catch(() => null);

const withMore = (now: Option[], more: readonly Option[]): Option[] => [
  ...now,
  ...more.filter(({ address }) => !now.some((one) => one.address === address)),
];

function PictureDialog({
  titleId,
  title: titleNow,
  name,
  file: fileNow,
  hasPicture,
  onClose,
}: {
  titleId: string;
  title: TitleEntry;
  name: string;
  file: CatalogFile;
  hasPicture: boolean;
  onClose: () => void;
}) {
  // The library changes when a picture is chosen, and the dialog goes on with the same video.
  const [{ title, file, hadPicture }] = useState({
    title: titleNow,
    file: fileNow,
    hadPicture: hasPicture,
  });
  const settings = useWatching()?.shared;
  const [options, setOptions] = useState<Option[]>([]);
  /** The address of the chosen one, because others are added before and after it. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [isLooking, setLooking] = useState(true);
  const [isSearching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const add = (more: readonly Option[]) => setOptions((now) => withMore(now, more));

  useEffect(() => {
    let isGone = false;
    const store = storeNow();
    const start = async () => {
      const current = hadPicture && store ? await currentPicture(store, file.id).catch(() => null) : null; // prettier-ignore
      if (isGone) return;
      if (current) {
        setOptions([current]);
        setChosen(current.address);
      }
      const found = await lookInVideo(file, title);
      if (isGone) return;
      if (found) setOptions((now) => withMore(now, found.map(toOption)));
      else setProblem("This PC cannot reach the video now.");
      setLooking(false);
    };
    void start();
    return () => {
      isGone = true;
    };
  }, [file, title, hadPicture]);

  const searchWeb = async () => {
    setSearching(true);
    setProblem(null);
    try {
      if (await native.hasClaudeApiKey())
        throw new Error("With an API key, each search would cost money. A Claude plan has it included."); // prettier-ignore
      const [pages = []] = await askPages([title]);
      const found = pages.length > 0 ? await findOnWeb(pages, title) : [];
      if (found.length === 0) setProblem("No pictures were found on the web.");
      add(found.map(toOption));
    } catch (failure) {
      setProblem(asIdentifyError(failure).message);
    } finally {
      setSearching(false);
    }
  };

  const choose = async (option: Option | null) => {
    const store = storeNow();
    if (!store) return;
    setSaving(true);
    setProblem(null);
    try {
      await choosePicture(store, titleId, file.id, option);
      setChosen(option?.address ?? null);
    } catch (failure) {
      setProblem(asIdentifyError(failure).message);
    } finally {
      setSaving(false);
    }
  };

  const position = options.findIndex(({ address }) => address === chosen);
  return (
    <Dialog label="Change picture" className="change-picture" onClose={onClose}>
      <h2>Change picture</h2>
      <p>
        No poster of <bdi>{name}</bdi> is in TMDB or the other sources. Click a picture to use it
        instead.
      </p>
      {options.length > 0 && (
        <PictureOptions
          name={name}
          options={options}
          chosen={position === -1 ? null : position}
          disabled={saving}
          onChoose={(i) => void choose(options[i]!)}
        />
      )}
      {isLooking && <p role="status">Looking in the video…</p>}
      {problem && <p role="alert">{problem}</p>}
      {!isLooking && (
        <div className="more-pictures">
          <MoreFromVideo file={file} title={title} options={options} onFound={add} />
          {settings && maySearch(title, settings.tmdbForClaude) && (
            <button disabled={isSearching} onClick={() => void searchWeb()}>
              {isSearching ? "Searching the web…" : "Search the web"}
            </button>
          )}
        </div>
      )}
      <div className="dialog-buttons">
        <button disabled={saving || position === -1} onClick={() => void choose(null)}>
          No picture
        </button>
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
