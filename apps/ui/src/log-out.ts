/**
 * Leaving a profile, by hand or because nobody has used the app for a while. The next page asks who
 * is watching. The Google account stays signed in, and scans go on.
 */
import { useEffect, useEffectEvent } from "react";
import { stopEditing } from "./editing.ts";
import { idleMs, markUse, onUse } from "./idle.ts";
import { showOverlay } from "./overlay.ts";
import { isPlaying } from "./playback.ts";
import { leaveProfile } from "./profile-choice.ts";
import { href, replace } from "./route.ts";
import { endScreenSaver } from "./screen-saver.ts";

/** Whoever comes next starts at their own first page, and not where this profile was. */
export function leaveToChoice(): void {
  stopEditing();
  showOverlay(null);
  leaveProfile();
  replace(href("home"));
}

/** A timer for the whole time would stand still while the PC sleeps. */
const CHECK_MS = 60_000;

/** Logs out after this many minutes without use. Null or 0 never does. Used once. */
export function useIdleLogOut(minutes: number | null, logOut: () => void): void {
  /** Returns whether it is over. A video that plays is use, however long it is. */
  const check = useEffectEvent((): boolean => {
    if (isPlaying()) markUse();
    if (!minutes || idleMs() < minutes * 60_000) return false;
    logOut();
    return true;
  });
  const used = useEffectEvent((event: Event) => {
    // After sleep, the first key can come before the timer. It must not do anything in the old profile.
    const isOver = check();
    // Logging out changes the page, and the screen saver stays over it. What ends it does nothing else.
    const wasCovered = event.type !== "hashchange" && endScreenSaver();
    if (isOver || wasCovered) {
      event.stopImmediatePropagation();
      if (event.type === "keydown") event.preventDefault();
    }
    markUse();
  });

  useEffect(() => onUse((event) => used(event)), []);
  useEffect(() => {
    if (!minutes) return;
    // The page may have been loaded again after a long time.
    check();
    const timer = setInterval(() => check(), CHECK_MS);
    const onShown = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onShown);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [minutes]);
}
