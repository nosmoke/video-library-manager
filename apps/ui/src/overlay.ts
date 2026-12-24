/** Which panel is open over the page. Only one can be. */
import { useSyncExternalStore } from "react";

type Overlay = "menu" | "commands" | "shortcuts" | "filters" | "profiles" | "rate" | null;

let current: Overlay = null;
const listeners = new Set<() => void>();

export function showOverlay(overlay: Overlay): void {
  current = overlay;
  listeners.forEach((listener) => listener());
}

export const useOverlay = (): Overlay =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );
