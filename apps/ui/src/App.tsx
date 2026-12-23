import type { ReactNode } from "react";
import { useActions, useShortcutKeys } from "./actions.ts";
import { useAutomaticScans } from "./automatic-scans.ts";
import { services } from "./firebase.ts";
import { useIdentifier } from "./identify/identifier.ts";
import { useFolderFinder } from "./folder-finder.ts";
import { LibraryContext, useLibraryIndex } from "./library-index.ts";
import { PAGES } from "./navigation.tsx";
import { platform } from "./platform.ts";
import { go, href, useRoute } from "./route.ts";
import { RootsContext, useLibraryRoots } from "./roots.ts";
import { scanner, useScanner } from "./scanner.ts";
import { useSession } from "./session.ts";
import { Shell, Versions } from "./shell.tsx";

export function App() {
  const { session, signIn, signOut, retry } = useSession();
  const route = useRoute();
  const page = PAGES.find(({ id }) => id === route.page) ?? PAGES[0]!;
  const databaseVersion = "databaseVersion" in session ? session.databaseVersion : null;
  const uid = session.state === "ready" ? session.user.uid : null;
  const db = services?.db ?? null;
  const library = useLibraryIndex(db, uid);
  const roots = useLibraryRoots(db, uid);
  useScanner(db, uid, library, roots);
  useFolderFinder(db, uid, library, roots);
  useAutomaticScans(roots);
  useIdentifier(library, uid);

  useShortcutKeys();
  useActions(
    PAGES.map(({ id, label, goKey }) => ({
      id: `go-${id}`,
      label: `Go to ${label}`,
      group: "Go to",
      keys: goKey ? [`g ${goKey}`] : [],
      run: () => go(href(id)),
    })),
  );

  useActions([
    {
      id: "rescan",
      label: "Scan library folders",
      group: "App",
      keys: ["f5"],
      needs: "scan",
      run: () => void scanner.scan(),
    },
  ]);

  if (session.state !== "ready" && page.id !== "about") {
    return (
      <Gate>
        {session.state === "loading" && <p role="status">Opening your library…</p>}
        {session.state === "not-configured" && (
          <Message title="Not connected yet">
            This build was made without Firebase settings, so it cannot open a library.
          </Message>
        )}
        {session.state === "signed-out" && (
          <>
            <p>Sign in with the Google account that owns this library.</p>
            <button className="primary" onClick={() => void signIn()}>
              {session.busy ? "Try again" : "Sign in with Google"}
            </button>
            {session.busy && <p role="status">Finish signing in in the window that opened.</p>}
            {session.error && <p role="alert">{session.error}</p>}
          </>
        )}
        {session.state === "not-allowed" && (
          <Message title="This account has no access">
            {session.user.email} cannot open this library. Sign in with the account that owns it.
            <button className="primary" onClick={() => void signOut()}>
              Use another account
            </button>
          </Message>
        )}
        {session.state === "update-app" && (
          <Message title="Update needed">
            Your library uses database format {session.databaseVersion}, which is newer than this
            version of the app.{" "}
            {platform === "web" ? (
              "Reload the page to get the latest version."
            ) : (
              <>
                Get the latest version from{" "}
                <span className="selectable">
                  github.com/nosmoke/video-library-manager/releases
                </span>
                .
              </>
            )}
          </Message>
        )}
        {session.state === "offline" && (
          <Message title="You are offline">
            Connect to the internet to open your library for the first time on this device.
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </Message>
        )}
        {session.state === "failed" && (
          <Message title="The library could not be opened">
            {session.message}
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </Message>
        )}
      </Gate>
    );
  }

  const account = {
    email: "user" in session ? session.user.email : null,
    signOut: () => void signOut(),
  };
  return (
    <LibraryContext value={library}>
      <RootsContext value={roots}>
        <Shell current={page.id} databaseVersion={databaseVersion}>
          {page.render({ route, account, databaseVersion })}
        </Shell>
      </RootsContext>
    </LibraryContext>
  );
}

function Gate({ children }: { children: ReactNode }) {
  return (
    <div className="gate">
      <main>
        <img src="/icon.svg" alt="" width="72" height="72" />
        <h1>Video Library Manager</h1>
        {children}
      </main>
      <Versions databaseVersion={null} link />
    </div>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="message">
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}
