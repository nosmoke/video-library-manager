/** Corrects what videos are, from any page: one video, some of a title's, or all of them. */
import { shownName, type ItemTarget } from "@vlm/core";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useEditing } from "./editing.ts";
import { CorrectDialog } from "./identify/correct-dialog.tsx";
import { setIgnored, toggleIgnored, useIgnoreChoice, shownVideosOf } from "./ignored.ts";
import { useLibrary, useWholeLibrary, type LibraryIndex } from "./library-index.ts";
import { currentStep, go, goBack, href, replace, type Route } from "./route.ts";
import { formatNumber, plural } from "./text.ts";

/** In the address of a title's page while its videos can be chosen. */
const CHOOSING = "change";

interface Asked {
  fileIds: string[];
  asSeries?: boolean;
}
let asked: Asked | null = null;
const listeners = new Set<() => void>();
function ask(next: Asked | null): void {
  asked = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Opens the dialog for a single video. Of several, the title's page lets a person choose. */
export function startCorrecting(target: ItemTarget, library: LibraryIndex): void {
  const videos = shownVideosOf(target, library);
  if (videos.length === 1) ask({ fileIds: videos });
  else if (videos.length > 1)
    go(href("title", target.id, new URLSearchParams({ [CHOOSING]: "1" })));
}

/** Opens the dialog for putting these videos into one series. */
export const startGrouping = (fileIds: string[]): void => ask({ fileIds, asSeries: true });

/** The dialog, over any page. */
export function Correction({ route }: { route: Route }) {
  const now = useSyncExternalStore(subscribe, () => asked);
  const library = useLibrary();
  // Logging out leaves the page with the dialog open, which the next profile should not get.
  useEffect(() => () => ask(null), []);
  if (!now) return null;
  const { fileIds } = now;
  const saved = (titleId: string) => {
    if (now.asSeries) {
      go(href("title", titleId));
      return;
    }
    if (route.page !== "title" && route.page !== "file") return;
    const here: ItemTarget = { type: route.page, id: route.id ?? "" };
    const stay =
      here.id === titleId || shownVideosOf(here, library).some((id) => !fileIds.includes(id));
    if (!stay) replace(href("title", titleId));
    else if (route.query.has(CHOOSING)) stopChoosing(here.id);
  };
  return <CorrectDialog {...now} onSaved={saved} onClose={() => ask(null)} />;
}

function stopChoosing(titleId: string): void {
  if (currentStep().depth > 0) goBack();
  else replace(href("title", titleId));
}

interface Choosing {
  chosen: ReadonlySet<string>;
  set: (fileIds: string[], isChosen: boolean) => void;
}
const ChoosingContext = createContext<Choosing | null>(null);

/** Goes around the page of a title or file. */
export function CorrectionArea({
  target,
  route,
  children,
}: {
  target: ItemTarget;
  route: Route;
  children: ReactNode;
}) {
  const library = useLibrary();
  // Ignoring goes for every profile.
  const whole = useWholeLibrary();
  const isChoosing = useEditing() && target.type === "title" && route.query.has(CHOOSING);
  // What was taken out, so that all are chosen at first.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const videos = useMemo(
    () => (isChoosing ? shownVideosOf(target, library) : []),
    [isChoosing, target, library],
  );
  const chosen = useMemo(() => new Set(videos.filter((id) => !left.has(id))), [videos, left]);
  const choosing = useMemo(
    (): Choosing => ({
      chosen,
      set: (fileIds, isChosen) =>
        setLeft((before) => {
          const next = new Set(before);
          for (const id of fileIds)
            if (isChosen) next.delete(id);
            else next.add(id);
          return next;
        }),
    }),
    [chosen],
  );
  const [wasChoosing, setWasChoosing] = useState(isChoosing);
  if (wasChoosing !== isChoosing) {
    setWasChoosing(isChoosing);
    setLeft(new Set());
  }

  const ignoreChosen = () => {
    const title = library.titles.get(target.id);
    setIgnored(whole, chosen, true, title && shownName(title, library.languages));
    stopChoosing(target.id);
  };
  useIgnoreChoice(isChoosing && chosen.size > 0 ? ignoreChosen : null);

  return (
    <ChoosingContext value={isChoosing ? choosing : null}>
      {children}
      {isChoosing && (
        <section className="choosing" aria-label="Choose the videos to change">
          <p role="status">
            {formatNumber(chosen.size)} of {plural(videos.length, "video")} chosen
          </p>
          <button onClick={() => choosing.set(videos, chosen.size === 0)}>
            {chosen.size === 0 ? "Choose all" : "Choose none"}
          </button>
          <button onClick={() => stopChoosing(target.id)}>Cancel</button>
          <button disabled={chosen.size === 0} onClick={ignoreChosen}>
            Ignore
          </button>
          <button
            className="primary"
            disabled={chosen.size === 0}
            onClick={() => ask({ fileIds: [...chosen] })}
          >
            Change…
          </button>
        </section>
      )}
    </ChoosingContext>
  );
}

/** Corrects or ignores videos from a title's page. */
export function CorrectButtons({
  target,
  children,
  first,
}: {
  target: ItemTarget;
  /** More buttons for the same row, for a title that has videos. */
  children?: ReactNode;
  /** One that is there without videos too. */
  first?: ReactNode;
}) {
  const library = useLibrary();
  // Ignoring goes for every profile.
  const whole = useWholeLibrary();
  const isChoosing = use(ChoosingContext) !== null;
  const count = useMemo(() => shownVideosOf(target, library).length, [target, library]);
  if (isChoosing) return null;
  const correct = () => startCorrecting(target, library);
  return (
    <div className="correct-buttons">
      {first}
      {count > 0 && (
        <>
          <button onClick={correct}>Change what this is…</button>
          {children}
          {/* Of several videos, a person first chooses which. */}
          <button onClick={count > 1 ? correct : () => toggleIgnored(whole, target)}>
            {count > 1 ? "Ignore…" : "Ignore"}
          </button>
        </>
      )}
    </div>
  );
}

/** A box for one video, or for all of a season. Shown only while choosing. */
export function Choose({ files, name }: { files: { id: string }[]; name: string }) {
  const choosing = use(ChoosingContext);
  const box = useRef<HTMLInputElement>(null);
  const count = choosing ? files.filter(({ id }) => choosing.chosen.has(id)).length : 0;
  const isPartly = count > 0 && count < files.length;
  useEffect(() => {
    if (box.current) box.current.indeterminate = isPartly;
  });
  if (!choosing || files.length === 0) return null;
  return (
    <label className="choose">
      <input
        ref={box}
        type="checkbox"
        aria-label={`Choose ${name}`}
        checked={count === files.length}
        onChange={() =>
          choosing.set(
            files.map(({ id }) => id),
            count < files.length,
          )
        }
      />
    </label>
  );
}
