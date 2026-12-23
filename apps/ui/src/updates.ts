/** Finds out whether a newer version of the running app has been published. */
import { isNewerVersion } from "@vlm/core";
import { useSyncExternalStore } from "react";
import { appVersion, can, native } from "./platform.ts";

export type UpdateState =
  | { status: "unknown" | "checking" | "current" | "failed" }
  | { status: "available" | "installing"; version: string }
  | { status: "install-failed"; version: string; reason: string };

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let state: UpdateState = { status: "unknown" };
let checkedAt = 0;
const listeners = new Set<() => void>();

function set(next: UpdateState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

/** The build puts version.json next to the website; see vite.config.ts. */
async function publishedWebsite(): Promise<string | null> {
  const response = await fetch("/version.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`The website answered ${response.status}`);
  const { version } = (await response.json()) as { version?: unknown };
  if (typeof version !== "string") throw new Error("The website sent no version");
  return isNewerVersion(version, appVersion) ? version : null;
}

export async function checkForUpdate(): Promise<void> {
  if (state.status === "checking" || state.status === "installing") return;
  checkedAt = Date.now();
  set({ status: "checking" });
  try {
    const version = await (can("install-updates") ? native.checkForUpdate() : publishedWebsite());
    set(version ? { status: "available", version } : { status: "current" });
  } catch {
    set({ status: "failed" });
  }
}

/** Closes the app and opens the new version. A website only needs to load again. */
export async function getUpdate(): Promise<void> {
  if (state.status !== "available" && state.status !== "install-failed") return;
  const { version } = state;
  if (!can("install-updates")) return location.reload();
  set({ status: "installing", version });
  try {
    await native.installUpdate();
  } catch (error) {
    set({ status: "install-failed", version, reason: String(error) });
  }
}

/** Checks now, and again when the person comes back to an app left open for hours. */
export function watchForUpdates(): void {
  const check = () => {
    const known = "version" in state;
    if (!known && document.visibilityState === "visible" && Date.now() - checkedAt > CHECK_EVERY_MS)
      void checkForUpdate();
  };
  check();
  document.addEventListener("visibilitychange", check);
  setInterval(check, CHECK_EVERY_MS / 6);
}

export const useUpdate = (): UpdateState =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );
