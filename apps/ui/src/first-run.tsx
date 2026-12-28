/** Leads through setting up a new library, on Home, until the first titles are there. */
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useEditing, whenEditing } from "./editing.ts";
import { services } from "./firebase.ts";
import {
  IdentificationProblem,
  TmdbKey,
  turnIdentification,
} from "./identify/identification-page.tsx";
import { useRunnerState } from "./identify/identifier.ts";
import { AddFolder } from "./library-folders.tsx";
import { useWholeLibrary } from "./library-index.ts";
import { useLocalSettings } from "./local-settings.ts";
import { openLink } from "./platform.ts";
import { href } from "./route.ts";
import { ScanControls, isWorking } from "./scan-controls.tsx";
import { useScanStatus } from "./scanner.ts";
import { useSharedSettings } from "./shared-settings.ts";
import { formatNumber, plural } from "./text.ts";

interface Step {
  name: string;
  isDone: boolean;
  content: ReactNode;
}

const KEY = "vlm.firstRunSkipped";
const listeners = new Set<() => void>();

/** Leaves the guide before the videos are identified. Each device remembers that. */
function skip(): void {
  localStorage.setItem(KEY, "yes");
  for (const listener of listeners) listener();
}

export const useSkipped = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => localStorage.getItem(KEY) !== null,
  );

export function FirstRun() {
  const { files } = useWholeLibrary();
  const { rootLocations, identification } = useLocalSettings();
  const editing = useEditing();
  const isScanning = isWorking(useScanStatus());
  const uid = services?.auth.currentUser?.uid ?? null;
  const store = useMemo(() => (services && uid ? { db: services.db, uid } : null), [uid]);
  const settings = useSharedSettings(store);

  const steps: Step[] = [
    {
      name: "Turn on editing",
      // It goes off after a while without use. What was started goes on without it.
      isDone: editing || identification.on,
      content: (
        <>
          <p>
            {settings?.editingPin
              ? "Setting up changes the library, so it needs your PIN."
              : "Choose a PIN first. Only people who know it can change the library. Everyone else can look around and watch."}
          </p>
          <button className="primary" disabled={!settings} onClick={() => whenEditing(() => {})}>
            {settings?.editingPin ? "Turn on editing…" : "Choose a PIN…"}
          </button>
        </>
      ),
    },
    {
      name: "Choose your folders",
      isDone: Object.keys(rootLocations).length > 0,
      content: (
        <>
          <p>
            Choose a folder that holds videos. You can add more after it. The app adds one small
            hidden file to each folder so that your other PCs recognize it, and never changes your
            videos.
          </p>
          <AddFolder isMain />
        </>
      ),
    },
    {
      name: "Scan them",
      isDone: files.size > 0,
      content: (
        <>
          <p>
            {files.size > 0
              ? `${plural(files.size, "video")} so far. You can go on with the next step meanwhile.`
              : "The app looks for the videos in your folders. A large library takes a while."}
          </p>
          <ScanControls />
          {files.size === 0 && !isScanning && <AddFolder />}
        </>
      ),
    },
    {
      name: "Add a TMDB key",
      isDone: Boolean(settings?.tmdbKey),
      content: (
        <>
          <p>
            Posters and details of movies come from The Movie Database (TMDB). It needs a free key
            of your own. Read its terms, create the key, and paste it here.
          </p>
          <TmdbKey store={store} saved={false} />
        </>
      ),
    },
    {
      name: "Let Claude identify your videos",
      isDone: false,
      content: <Identify isOn={identification.on} />,
    },
  ];
  const current = steps.findIndex(({ isDone }) => !isDone);

  return (
    <section className="empty first-run">
      <h2>{files.size === 0 ? "Your library is empty" : "Your library is almost ready"}</h2>
      <p>These steps fill it. You do them once.</p>
      <ol>
        {steps.map(({ name, isDone, content }, index) => (
          <li
            key={name}
            className={isDone ? "done" : undefined}
            aria-current={index === current ? "step" : undefined}
          >
            <span
              className="step-number"
              role="img"
              aria-label={isDone ? "Done" : `Step ${index + 1}`}
            >
              {isDone ? "✓" : index + 1}
            </span>
            <h3>{name}</h3>
            {(index === current || (name === "Scan them" && isScanning && index < current)) && (
              <div>{content}</div>
            )}
          </li>
        ))}
      </ol>
      {files.size > 0 && (
        <p className="hint">
          <button className="link" onClick={skip}>
            Skip the rest
          </button>{" "}
          Your videos are then shown under Other, by their file names. The page Identification has
          what is left.
        </p>
      )}
    </section>
  );
}

function Identify({ isOn }: { isOn: boolean }) {
  const { working, done, total, problem, retryAt, waitsForScan } = useRunnerState();
  if (isOn && (!problem || retryAt !== null))
    return (
      <>
        <p role="status">
          {waitsForScan
            ? "This starts by itself after the scan."
            : working === "identifying"
              ? `Claude is working: ${formatNumber(done)} of ${formatNumber(total)}`
              : "Claude is working."}{" "}
          The first titles appear on this page soon after.
        </p>
        <IdentificationProblem />
        <p>
          Meanwhile, you can choose your media player in <a href={href("settings")}>Settings</a>.
        </p>
      </>
    );
  return (
    <>
      <p>
        Claude reads the names of your files and folders, never the videos themselves. For that,
        install Claude Code on this PC, open it once and sign in. It uses your own Claude plan.
        Without a plan, use an API key, which you enter on the page{" "}
        <a href={href("identification")}>Identification</a>.
      </p>
      <IdentificationProblem />
      <div className="buttons">
        <button onClick={() => void openLink("https://code.claude.com/docs/en/setup")}>
          Get Claude Code
        </button>
        <button className="primary" onClick={() => turnIdentification(true)}>
          {problem ? "Try again" : "Start"}
        </button>
      </div>
    </>
  );
}
