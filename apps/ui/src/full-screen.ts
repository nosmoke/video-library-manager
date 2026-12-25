/** Full screen: the window covers the screen, without a title bar or the taskbar. */
import { useSyncExternalStore } from "react";
import { getLocalSettings } from "./local-settings.ts";
import { reportFailure } from "./notices.tsx";
import { can, native } from "./platform.ts";

/** How the window is now. This lasts until the app closes, also when the page is loaded again. */
const KEY = "vlm.fullScreen";
const listeners = new Set<() => void>();
let isFullScreen = false;

async function setFullScreen(isOn: boolean): Promise<void> {
  await native.setFullScreen(isOn);
  isFullScreen = isOn;
  sessionStorage.setItem(KEY, isOn ? "on" : "off");
  for (const listener of listeners) listener();
}

export function toggleFullScreen(): void {
  const isOn = !isFullScreen;
  setFullScreen(isOn).catch(
    reportFailure(`Full screen could not be turned ${isOn ? "on" : "off"}.`),
  );
}

/** The window opens in full screen (tauri.conf.json), and leaves it here if the person wants that. */
export function startFullScreen(): void {
  if (!can("window")) return;
  const now = sessionStorage.getItem(KEY);
  const isOn = now === null ? getLocalSettings().startsFullScreen : now === "on";
  // Until the window answers, the button already offers the way out.
  isFullScreen = isOn;
  setFullScreen(isOn).catch((error: unknown) => console.warn("The window kept its size", error));
}

export const useFullScreen = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isFullScreen,
  );
