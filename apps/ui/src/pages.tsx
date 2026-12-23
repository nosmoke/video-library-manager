import { useEffect, useState } from "react";
import { appVersion, native, platform } from "./platform.ts";
import { releaseNotes, type Component } from "./release-notes.ts";

export function HomePage({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return (
    <>
      <header className="page-header">
        <h1>Home</h1>
        <button onClick={onSignOut} title={email ?? undefined}>
          Sign out
        </button>
      </header>
      <section className="empty">
        <h2>Your library is empty</h2>
        <p>
          You are signed in and connected. Choosing folders and scanning them arrives in version 0.2
          of the Windows app.
        </p>
      </section>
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
      <p>Library folders and your media player will be set up here from version 0.2.</p>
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
