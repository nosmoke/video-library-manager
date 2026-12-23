import { useEffect, useState } from "react";
import { LibraryFolders } from "./library-folders.tsx";
import type { Account } from "./navigation.tsx";
import { native } from "./platform.ts";
import { ShortcutSettings } from "./shortcut-list.tsx";

export function SettingsPage({ account }: { account: Account }) {
  return (
    <>
      <h1>Settings</h1>
      <h2>Account</h2>
      <p>
        Signed in as <span className="selectable">{account.email}</span>
      </p>
      <button onClick={account.signOut}>Sign out</button>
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
    </>
  );
}
