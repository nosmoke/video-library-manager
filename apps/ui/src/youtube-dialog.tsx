/** Chooses the playlist or channel of a web series by hand. */
import {
  createYoutube,
  isChannel,
  isExtra,
  readYoutubeAddress,
  videoFinder,
  type CatalogFile,
  type Item,
  type YoutubeChoice,
} from "@vlm/core";
import { useState, type FormEvent } from "react";
import { Dialog } from "./dialog.tsx";
import { services } from "./firebase.ts";
import { saveYoutube } from "./identify/save.ts";
import { useLibrary } from "./library-index.ts";
import { notify, reportFailure } from "./notices.tsx";
import { plural } from "./text.ts";
import { useWatching } from "./watching.ts";

interface Props {
  item: Item;
  files: CatalogFile[];
}

export function YoutubeButton(props: Props) {
  const [isOpen, setOpen] = useState(false);
  const chosen = useLibrary().titles.get(props.item.target.id)?.youtube;
  // A series that was moved to television can still have a list to remove.
  if (!props.item.isWeb && !(typeof chosen === "string" && chosen)) return null;
  return (
    <>
      <button onClick={() => setOpen(true)}>YouTube…</button>
      {isOpen && (
        <YoutubeDialog {...props} chosen={chosen ?? null} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function YoutubeDialog({
  item,
  files,
  chosen,
  onClose,
}: Props & { chosen: string | number | null; onClose: () => void }) {
  const { uid } = useLibrary();
  const key = useWatching()?.shared?.youtubeKey ?? null;
  const [text, setText] = useState(item.name);
  const [results, setResults] = useState<YoutubeChoice[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const store = services && uid ? { db: services.db, uid } : null;
  const titleId = item.target.id;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  const take = async (wanted: { id: string } | { handle: string }) => {
    const content = await createYoutube(key!).load(wanted);
    if (!content || content.videos.length === 0) {
      setError("YouTube has no public videos there.");
      return;
    }
    await saveYoutube(store!, titleId, { content }, "user");
    const find = videoFinder([item.name, ...item.otherNames], content.videos);
    const videos = files.filter((file) => !isExtra(file.role));
    const found = videos.filter(({ path }) => find(path)).length;
    onClose();
    notify({ text: `Found ${found} of your ${plural(videos.length, "video")} in ${content.name}` });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = text.trim();
    if (!typed || !key || !store) return;
    void run(async () => {
      const address = readYoutubeAddress(typed);
      if (address) return take(address);
      setPicked(null);
      setResults(await createYoutube(key).search(typed));
    });
  };

  const remove = () => {
    onClose();
    if (!store) return;
    saveYoutube(store, titleId, { content: null, videos: 0 }, "user").catch(
      reportFailure("This change could not be saved. Try again in a moment."),
    );
  };

  return (
    <Dialog label="YouTube" className="profiles" onClose={onClose}>
      <h2>YouTube</h2>
      <p>
        The page of <bdi>{item.name}</bdi> can show the title and date of every video in one
        playlist or channel.
      </p>
      {key ? (
        <form onSubmit={submit}>
          <label className="field">
            Name, or the address of a playlist or channel
            <input
              type="text"
              dir="auto"
              maxLength={300}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <button disabled={busy || !text.trim()}>{busy ? "Loading…" : "Search"}</button>
        </form>
      ) : (
        <p className="hint">
          First add a YouTube key on the Identification page of the Windows app.
        </p>
      )}
      {results?.length === 0 && <p role="status">YouTube found nothing with this name.</p>}
      {results && results.length > 0 && (
        <fieldset className="choices">
          <legend>Results from YouTube</legend>
          {results.map(({ id, name, channel }) => (
            <label key={id}>
              <input
                type="radio"
                name="youtube-list"
                checked={picked === id}
                onChange={() => setPicked(id)}
              />
              <span>
                <bdi>{name}</bdi>{" "}
                <small>
                  {isChannel(id) ? (
                    "Channel"
                  ) : (
                    <>
                      Playlist by <bdi>{channel}</bdi>
                    </>
                  )}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {chosen !== "" && (
          <button type="button" onClick={remove}>
            Don’t use YouTube
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={!picked || busy}
          onClick={() => void run(() => take({ id: picked! }))}
        >
          Save
        </button>
      </div>
    </Dialog>
  );
}
