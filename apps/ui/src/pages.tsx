import { useEffect, useState } from "react";
import { LibraryFolders } from "./library-folders.tsx";
import { useLibrary } from "./library-index.ts";
import type { Account } from "./navigation.tsx";
import { appVersion, can, native, platform } from "./platform.ts";
import { releaseNotes, type Component } from "./release-notes.ts";

export function HomePage() {
  const { ready, problem, titles, files } = useLibrary();
  if (!ready) {
    return (
      <>
        <h1>Home</h1>
        <p role="status">{problem ? LIBRARY_PROBLEMS[problem] : "Loading your library…"}</p>
      </>
    );
  }
  return (
    <>
      <h1>Home</h1>
      {files.size === 0 ? (
        <section className="empty">
          <h2>Your library is empty</h2>
          {can("scan") ? (
            <p>
              Choose the folders that hold your videos on the page <a href="#/this-pc">This PC</a>,
              and scan them.
            </p>
          ) : (
            <p>
              Open the Windows app on the PC that holds your videos, choose their folders and scan
              them. They then appear here.
            </p>
          )}
        </section>
      ) : (
        <p>
          <a href="#/files">{files.size} videos</a> and {titles.size} titles
        </p>
      )}
    </>
  );
}

export const LIBRARY_PROBLEMS = {
  offline: "You are offline. Connect to the internet to load your library on this device.",
  limit: "Today’s free Firebase limit is used up. The library loads again after it resets.",
  failed: "The library could not be loaded. Restart the app or reload the page to try again.",
};

export function SettingsPage({ account }: { account: Account }) {
  return (
    <>
      <h1>Settings</h1>
      <h2>Account</h2>
      <p>
        Signed in as <span className="selectable">{account.email}</span>
      </p>
      <button onClick={account.signOut}>Sign out</button>
    </>
  );
}

export function ThisPcPage() {
  const [name, setName] = useState("");
  useEffect(() => {
    native
      .computerName()
      .then(setName)
      .catch(() => setName("Unknown"));
  }, []);
  return (
    <>
      <h1>This PC</h1>
      <dl>
        <dt>Computer</dt>
        <dd data-testid="computer-name">{name}</dd>
      </dl>
      <LibraryFolders />
    </>
  );
}

const COMPONENT_NAMES: Record<Component, string> = {
  windows: "Windows app",
  web: "Website",
  database: "Database",
};

export function AboutPage({ databaseVersion }: { databaseVersion: number | null }) {
  const components: Component[] = [platform, "database"];
  return (
    <>
      <h1>About</h1>
      <dl>
        <dt>{COMPONENT_NAMES[platform]}</dt>
        <dd data-testid="app-version">{appVersion}</dd>
        <dt>Database</dt>
        <dd data-testid="database-version">{databaseVersion ?? "Not connected"}</dd>
      </dl>
      <h2>Credits</h2>
      <p>Made by Guy Harel-Eilam and Claude.</p>
      <p className="tmdb">
        <img src="/tmdb.svg" alt="The Movie Database (TMDB)" width="56" height="56" />
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </p>
      <h2>Release notes</h2>
      {components.map((component) => (
        <section key={component}>
          <h3>{COMPONENT_NAMES[component]}</h3>
          {releaseNotes(component).map((note) => (
            <article key={note.version} className="note">
              <h4>{note.version}</h4>
              {note.lines.map((line, index) => (
                <p key={index} className={line.bullet ? "bullet" : undefined}>
                  {line.text}
                </p>
              ))}
            </article>
          ))}
        </section>
      ))}
    </>
  );
}
