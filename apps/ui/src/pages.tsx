import { useEffect, useState } from "react";
import { LibraryFolders } from "./library-folders.tsx";
import type { Account } from "./navigation.tsx";
import { appVersion, native, platform } from "./platform.ts";
import { ShortcutSettings } from "./shortcut-list.tsx";
import { releaseNotes, type Component } from "./release-notes.ts";
import { PlayerSettings, WatchedSetting } from "./watching-settings.tsx";

export function SettingsPage({ account }: { account: Account }) {
  return (
    <>
      <h1>Settings</h1>
      <h2>Account</h2>
      <p>
        Signed in as <span className="selectable">{account.email}</span>
      </p>
      <button onClick={account.signOut}>Sign out</button>
      <WatchedSetting />
      <ShortcutSettings />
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
      <PlayerSettings />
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
