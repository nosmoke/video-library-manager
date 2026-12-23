import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { acceptFolder, type FinderParts } from "./folder-finder.ts";
import { findLink, findSeveral, type LinkAnswer, type SeveralLinks } from "./folder-link.ts";
import { useLocalSettings } from "./local-settings.ts";
import { native } from "./platform.ts";
import { plural } from "./text.ts";

/** What the dialogs for one and for several folders share: a typed place that is checked. */
function useCheckedPlace() {
  const dialog = useRef<HTMLDialogElement>(null);
  const isOpen = useRef(true);
  const [typed, setTyped] = useState("");
  const [isChecking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    isOpen.current = true;
    dialog.current?.showModal();
    // An answer that comes after the person has cancelled must not link anything.
    return () => void (isOpen.current = false);
  }, []);
  const change = (text: string) => {
    setTyped(text);
    setError(null);
  };
  const explain = (problem: unknown) => {
    if (isOpen.current) setError(problem instanceof Error ? problem.message : String(problem));
  };
  return {
    dialog,
    typed,
    change,
    isChecking,
    error,
    browse: async () => {
      try {
        const chosen = await native.pickFolder();
        if (chosen && isOpen.current) change(chosen);
      } catch (problem) {
        explain(problem);
      }
    },
    /** Hands the answer on, unless the dialog has been closed. */
    check: async <Answer,>(find: () => Promise<Answer>, use: (answer: Answer) => void) => {
      if (isChecking) return;
      setError(null);
      setChecking(true);
      try {
        const answer = await find();
        if (isOpen.current) use(answer);
      } catch (problem) {
        explain(problem);
      } finally {
        if (isOpen.current) setChecking(false);
      }
    },
  };
}
type CheckedPlace = ReturnType<typeof useCheckedPlace>;

function PlaceField({ place, example }: { place: CheckedPlace; example: string }) {
  return (
    <label className="field">
      Network share, drive or folder
      <input
        autoFocus
        type="text"
        dir="ltr"
        spellCheck={false}
        autoComplete="off"
        placeholder={example}
        value={place.typed}
        readOnly={place.isChecking}
        onChange={(event) => place.change(event.target.value)}
      />
    </label>
  );
}

function Buttons({ place, action }: { place: CheckedPlace; action: string }) {
  return (
    <>
      <button type="button" onClick={() => place.dialog.current?.close()}>
        Cancel
      </button>
      <button type="button" disabled={place.isChecking} onClick={() => void place.browse()}>
        Browse…
      </button>
      <button className="primary" disabled={place.isChecking || place.typed.trim() === ""}>
        {action}
      </button>
    </>
  );
}

type Unsure = Extract<LinkAnswer, { state: "unsure" }>;

/** Asks where a library folder of another PC is on this one. */
export function LinkDialog({
  rootId,
  name,
  parts,
  onClose,
}: {
  rootId: string;
  name: string;
  parts: FinderParts;
  onClose: () => void;
}) {
  const { rootLocations } = useLocalSettings();
  const place = useCheckedPlace();
  const { typed } = place;
  const [answer, setAnswer] = useState<{ typed: string; unsure: Unsure } | null>(null);
  // It says nothing about another path.
  const unsure = answer?.typed === typed && !place.isChecking ? answer.unsure : null;

  const link = (location: string) => {
    acceptFolder({ rootId, location });
    place.dialog.current?.close();
  };
  const check = (event: FormEvent) => {
    event.preventDefault();
    void place.check(
      () => findLink(rootId, typed, rootLocations, parts),
      (found) =>
        found.state === "found" ? link(found.location) : setAnswer({ typed, unsure: found }),
    );
  };

  return (
    <dialog ref={place.dialog} className="question" aria-labelledby="link-title" onClose={onClose}>
      <h2 id="link-title">
        Where is “<bdi>{name}</bdi>” on this PC?
      </h2>
      <form onSubmit={check}>
        <PlaceField place={place} example="\\PC\Movies" />
        <p>You can also type only the share that it is in. The app then looks for it there.</p>
        {place.isChecking && <p role="status">Looking for its videos there…</p>}
        {place.error && <p role="alert">{place.error}</p>}
        {unsure && (
          <p role="status">
            {unsure.of === 0
              ? "No videos of this folder are known yet, so the app cannot check that it is the right one. "
              : `Only ${unsure.here} of ${plural(unsure.of, "known video")} that were checked are in this folder. If you link it, the next scan marks the others as missing. `}
            <button type="button" onClick={() => link(unsure.location)}>
              Link it anyway
            </button>
          </p>
        )}
        <Buttons place={place} action="Link" />
      </form>
    </dialog>
  );
}

/** Asks for one folder that holds several library folders of other PCs, and links them all. */
export function LinkSeveralDialog({
  rootIds,
  nameOf,
  parts,
  onClose,
}: {
  rootIds: string[];
  nameOf: (rootId: string) => string;
  parts: FinderParts;
  onClose: () => void;
}) {
  const { rootLocations } = useLocalSettings();
  const place = useCheckedPlace();
  // The linked ones leave the list of the page behind it.
  const [wanted] = useState(rootIds);
  const [result, setResult] = useState<SeveralLinks | null>(null);
  const check = (event: FormEvent) => {
    event.preventDefault();
    void place.check(
      () => findSeveral(wanted, place.typed, rootLocations, parts),
      (links) => {
        for (const [rootId, location] of links.found) acceptFolder({ rootId, location });
        setResult(links);
      },
    );
  };

  return (
    <dialog ref={place.dialog} className="question" aria-labelledby="link-title" onClose={onClose}>
      <h2 id="link-title">Which folder holds them all?</h2>
      {result === null ? (
        <form onSubmit={check}>
          <PlaceField place={place} example="\\PC\Videos" />
          <p>
            The app looks in it for{" "}
            {wanted.map((id, index) => (
              <Fragment key={id}>
                {index > 0 && ", "}
                <bdi>{nameOf(id)}</bdi>
              </Fragment>
            ))}
            , and checks each by its videos.
          </p>
          {place.isChecking && <p role="status">Looking… This can take a minute.</p>}
          {place.error && <p role="alert">{place.error}</p>}
          <Buttons place={place} action="Link them" />
        </form>
      ) : (
        <form method="dialog">
          <p role="status">
            {result.found.size} of {plural(wanted.length, "folder")} linked.
          </p>
          <ul>
            {wanted.map((id) => {
              const places = result.missing.get(id) ?? [];
              return (
                <li key={id}>
                  <bdi>{nameOf(id)}</bdi>:{" "}
                  {result.found.has(id) ? (
                    <bdi>{result.found.get(id)}</bdi>
                  ) : places.length > 0 ? (
                    <>
                      in more than one place, <bdi>{places.join(", ")}</bdi>
                    </>
                  ) : (
                    "not found"
                  )}
                </li>
              );
            })}
          </ul>
          {result.missing.size > 0 && <p>Link the others one by one.</p>}
          <button className="primary" autoFocus>
            Close
          </button>
        </form>
      )}
    </dialog>
  );
}
