/**
 * Which profile is used here. It is asked at each start of the Windows app and each time the website
 * is opened, and nothing of the library is shown before. Loading the same page again is not a start,
 * so that a refresh, or the reload for a new version, does not ask in the middle of something.
 */
import { useSyncExternalStore } from "react";

interface Choice {
  uid: string;
  id: string;
}

/** For as long as this tab or the app is open. */
const KEY = "vlm.chosenProfile";
/** Stays on the device. It is only where the choice starts the next time. */
const lastKey = (uid: string) => `vlm.profile.${uid}`;

/** A tab that the browser brings back keeps its session storage, but is opened and not reloaded. */
function wasReloaded(): boolean {
  const [navigation] = performance.getEntriesByType("navigation");
  return (navigation as PerformanceNavigationTiming | undefined)?.type === "reload";
}

function read(): Choice | null {
  if (!wasReloaded()) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<Choice> | null;
    return typeof saved?.uid === "string" && typeof saved.id === "string"
      ? { uid: saved.uid, id: saved.id }
      : null;
  } catch {
    return null;
  }
}

let current: Choice | null | undefined;
const listeners = new Set<() => void>();
const get = (): Choice | null => (current === undefined ? (current = read()) : current);

function set(choice: Choice | null): void {
  current = choice;
  if (choice) sessionStorage.setItem(KEY, JSON.stringify(choice));
  else sessionStorage.removeItem(KEY);
  listeners.forEach((listener) => listener());
}

export function chooseProfile(uid: string, id: string): void {
  localStorage.setItem(lastKey(uid), id);
  set({ uid, id });
}

/** Asks again who is watching. */
export const leaveProfile = (): void => set(null);

export const lastProfile = (uid: string): string | null => localStorage.getItem(lastKey(uid));

/** The profile that was chosen since the start, or null while that is still to be asked. */
export function useChosenProfile(uid: string | null): string | null {
  const choice = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, get);
  return choice !== null && choice.uid === uid ? choice.id : null;
}
