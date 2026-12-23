import { useEffect, useState } from "react";
import { LibraryFolders } from "./library-folders.tsx";
import type { Account } from "./navigation.tsx";
import { native } from "./platform.ts";
import { RatingCountry } from "./rating.tsx";
import { ShortcutSettings } from "./shortcut-list.tsx";
import { THEMES, setTheme, useTheme, type Theme } from "./theme.ts";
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
      <ThemeSettings />
      <WatchedSetting />
      <RatingCountry />
      <ShortcutSettings />
    </>
  );
}

function ThemeSettings() {
  const theme = useTheme();
  return (
    <section>
      <h2>Theme</h2>
      <p>Your choice applies to this device.</p>
      <div className="chips" role="group" aria-label="Theme" data-arrows>
        {(Object.keys(THEMES) as Theme[]).map((id) => (
          <button key={id} aria-pressed={id === theme} onClick={() => setTheme(id)}>
            {THEMES[id]}
          </button>
        ))}
      </div>
    </section>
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
