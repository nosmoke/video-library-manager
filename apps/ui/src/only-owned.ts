/** Whether series pages show only the episodes that are here. Each device remembers its choice. */
import { useSyncExternalStore } from "react";

const KEY = "vlm.onlyOwned";
const listeners = new Set<() => void>();
const get = () => localStorage.getItem(KEY) === "yes";

export function toggleOnlyOwned(): void {
  if (get()) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, "yes");
  for (const listener of listeners) listener();
}

export const useOnlyOwned = (): boolean =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, get);
