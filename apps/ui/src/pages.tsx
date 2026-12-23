import { useEffect, useState } from "react";
import { useLibrary } from "./library-index.ts";
import type { Account } from "./navigation.tsx";
import { native } from "./platform.ts";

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
          <p>
            You are signed in and connected. Choosing folders and scanning them arrives in version
            0.2 of the Windows app.
          </p>
        </section>
      ) : (
        <p>
          {files.size} videos and {titles.size} titles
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
      <p>Library folders and your media player will be set up here from version 0.2.</p>
    </>
  );
}
