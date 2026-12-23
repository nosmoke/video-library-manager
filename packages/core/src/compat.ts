import { FORMAT_VERSION } from "./format.ts";

export type Compatibility = "ok" | "new-database" | "update-app" | "upgrade-database";

/** Compares versions such as 0.10.0 and 0.9.1 by their numbers. */
export function isNewerVersion(version: string, than: string): boolean {
  const [a, b] = [version, than].map((text) => text.split(".").map(Number)) as [number[], number[]];
  const difference = a.map((part, index) => part - (b[index] ?? 0)).find((part) => part !== 0);
  return difference !== undefined && difference > 0;
}

/**
 * Compares the database with this app. An app older than the database must not
 * touch it, because it could damage records it does not understand.
 */
export function checkCompatibility(
  databaseVersion: number | null,
  appVersion: number = FORMAT_VERSION,
): Compatibility {
  if (databaseVersion === null) return "new-database";
  if (databaseVersion > appVersion) return "update-app";
  if (databaseVersion < appVersion) return "upgrade-database";
  return "ok";
}
