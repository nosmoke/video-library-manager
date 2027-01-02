/**
 * What the running app can do. The interface asks for a capability and never
 * for the platform, and leaves out anything that is missing.
 */
export const CAPABILITIES = [
  "scan",
  "identify",
  "play",
  /** Opens the folder of a video in Windows. */
  "show-in-folder",
  "local-settings",
  /** Reads the collection of DVD Profiler on this PC. */
  "dvd-profiler",
  "install-updates",
  /** Album covers stay on this PC after they were shown once. */
  "keep-covers",
  /** It has a window of its own, with a title bar. */
  "window",
  /** Presses the key for full screen after opening a video on YouTube. */
  "youtube-full-screen",
  /** Covers its window when nobody uses the PC. */
  "screen-saver",
] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type Platform = "windows" | "web";

const BY_PLATFORM: Record<Platform, ReadonlySet<Capability>> = {
  windows: new Set(CAPABILITIES),
  web: new Set(),
};

export function can(platform: Platform, capability: Capability): boolean {
  return BY_PLATFORM[platform].has(capability);
}
