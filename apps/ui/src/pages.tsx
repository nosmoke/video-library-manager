import { useEffect, useState } from "react";
import { PinSetting } from "./editing-parts.tsx";
import { FirstPageSetting } from "./first-page.tsx";
import { KnownLanguages } from "./known-languages.tsx";
import { LibraryFolders } from "./library-folders.tsx";
import { setMoveSound, useMoveSound } from "./move-sound.ts";
import { CategorySettings } from "./categories.tsx";
import type { Account } from "./navigation.tsx";
import { can, native } from "./platform.ts";
import { RatingCountry } from "./rating.tsx";
import { ScreenSaverSetting } from "./screen-saver-view.tsx";
import { ShortcutSettings } from "./shortcut-list.tsx";
import { StartSettings } from "./start-settings.tsx";
import { IdleSetting, PlayerSettings, WatchedSetting } from "./watching-settings.tsx";

export function SettingsPage({ account }: { account: Account }) {
  return (
    <>
      <h1>Settings</h1>
      <h2>Account</h2>
      <p>
        Signed in as <span className="selectable">{account.email}</span>
      </p>
      <button onClick={account.signOut}>Sign out</button>
      <IdleSetting />
      <CategorySettings />
      <FirstPageSetting />
      <PinSetting />
      {can("window") && <StartSettings />}
      {can("screen-saver") && <ScreenSaverSetting />}
      {can("play") && <PlayerSettings />}
      <WatchedSetting />
      <KnownLanguages />
      <RatingCountry />
      <SoundSetting />
      <ShortcutSettings />
    </>
  );
}

function SoundSetting() {
  const isOn = useMoveSound();
  return (
    <section>
      <h2>Sound</h2>
      <p>This applies to this device only.</p>
      <label className="check">
        <input
          type="checkbox"
          checked={isOn}
          onChange={(event) => setMoveSound(event.target.checked)}
        />
        Click softly when I move with the arrow keys
      </label>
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
    </>
  );
}
