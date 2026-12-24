/** For the Settings page: how the app starts on this PC. */
import { useEffect, useState } from "react";
import { updateLocalSettings, useLocalSettings } from "./local-settings.ts";
import { reportFailure } from "./notices.tsx";
import { native } from "./platform.ts";

export function StartSettings() {
  const { startsFullScreen } = useLocalSettings();
  /** Windows keeps this one. Null until it has answered. */
  const [withWindows, setWithWindows] = useState<boolean | null>(null);
  useEffect(() => {
    // It can also be changed in Windows while this page is open.
    const read = () =>
      void native
        .startsWithWindows()
        .then(setWithWindows)
        .catch((error: unknown) => console.warn("Windows did not say how the app starts", error));
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);

  async function changeWithWindows(isOn: boolean) {
    await native.setStartsWithWindows(isOn);
    setWithWindows(isOn);
  }

  return (
    <section>
      <h2>Starting the app</h2>
      <p>This applies to this PC only.</p>
      <label className="check">
        <input
          type="checkbox"
          checked={startsFullScreen}
          onChange={(event) => updateLocalSettings({ startsFullScreen: event.target.checked })}
        />
        Start in full screen
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={withWindows ?? false}
          disabled={withWindows === null}
          onChange={(event) =>
            void changeWithWindows(event.target.checked).catch(
              reportFailure("Windows did not accept the change."),
            )
          }
        />
        Start when I sign in to Windows
      </label>
    </section>
  );
}
