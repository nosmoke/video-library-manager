import { localSettingsSchema, type LocalSettings } from "@vlm/core";
import { useSyncExternalStore } from "react";
import { deviceId } from "./device.ts";
import { withFullScreen } from "./players.ts";

/** Settings of this PC only; they are never uploaded. */
const KEY = "vlm.localSettings";
const listeners = new Set<() => void>();
let current: LocalSettings | undefined;

function read(): LocalSettings {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    saved = {};
  }
  const id = { deviceId: deviceId() };
  const parsed = localSettingsSchema.safeParse({ ...(saved as object), ...id });
  if (!parsed.success)
    console.warn("The settings of this PC were damaged and start again", parsed.error);
  const settings = parsed.success ? parsed.data : localSettingsSchema.parse(id);
  return { ...settings, player: withFullScreen(settings.player) };
}

export function getLocalSettings(): LocalSettings {
  return (current ??= read());
}

/** Changes only what is given, so features do not overwrite each other's settings. */
export function updateLocalSettings(
  change: Partial<LocalSettings> | ((now: LocalSettings) => Partial<LocalSettings>),
): LocalSettings {
  const now = read();
  const next = { ...now, ...(typeof change === "function" ? change(now) : change) };
  current = localSettingsSchema.parse(next);
  localStorage.setItem(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
  return current;
}

/** This PC no longer knows where the library folder is. */
export function forgetLocation(rootId: string): void {
  updateLocalSettings(({ rootLocations }) => {
    const { [rootId]: _, ...others } = rootLocations;
    return { rootLocations: others };
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocalSettings(): LocalSettings {
  return useSyncExternalStore(subscribe, getLocalSettings);
}
