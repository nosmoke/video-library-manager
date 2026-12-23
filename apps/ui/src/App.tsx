import type { Capability } from "@vlm/core";
import { useEffect, useState, type ReactNode } from "react";
import { appVersion, can, platform } from "./platform.ts";
import { AboutPage, HomePage, ThisPcPage } from "./pages.tsx";
import { useSession } from "./session.ts";

interface Page {
  id: string;
  label: string;
  icon: string;
  /** Pages that need an ability are left out where it is missing. */
  needs?: Capability;
}

const PAGES: Page[] = [
  { id: "home", label: "Home", icon: "M3 11 12 4l9 7v9h-6v-6H9v6H3z" },
  {
    id: "this-pc",
    label: "This PC",
    icon: "M3 5h18v11H3zM9 20h6M12 16v4",
    needs: "local-settings",
  },
  { id: "about", label: "About", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8v.01" },
];

const pageInAddress = () => window.location.hash.replace(/^#\/?/, "");

function usePage(): string {
  const [page, setPage] = useState(pageInAddress);
  useEffect(() => {
    const update = () => setPage(pageInAddress());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return page;
}

export function App() {
  const { session, signIn, signOut, retry } = useSession();
  const pages = PAGES.filter((page) => !page.needs || can(page.needs));
  const wanted = usePage();
  const current = pages.find((page) => page.id === wanted) ?? pages[0]!;
  const databaseVersion = "databaseVersion" in session ? session.databaseVersion : null;

  if (session.state !== "ready" && current.id !== "about") {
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

  return (
    <div className="shell">
      <nav aria-label="Main">
        <span className="brand">
          <img src="/icon.svg" alt="" width="28" height="28" />
          Video Library
        </span>
        {pages.map((page) => (
          <a
            key={page.id}
            href={`#/${page.id}`}
            aria-current={page.id === current.id ? "page" : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={page.icon} />
            </svg>
            {page.label}
          </a>
        ))}
      </nav>
      <main>
        {current.id === "about" ? (
          <AboutPage databaseVersion={databaseVersion} />
        ) : current.id === "this-pc" ? (
          <ThisPcPage />
        ) : (
          session.state === "ready" && (
            <HomePage email={session.user.email} onSignOut={() => void signOut()} />
          )
        )}
      </main>
      <Versions databaseVersion={databaseVersion} />
    </div>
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

function Versions({ databaseVersion, link }: { databaseVersion: number | null; link?: boolean }) {
  return (
    <footer>
      <span>
        {platform === "windows" ? "Windows app" : "Website"} {appVersion}
      </span>
      {databaseVersion !== null && <span>Database {databaseVersion}</span>}
      {link && <a href="#/about">About</a>}
    </footer>
  );
}
