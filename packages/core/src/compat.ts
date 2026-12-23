import { FORMAT_VERSION } from "./format.ts";

export type Compatibility = "ok" | "new-database" | "update-app" | "upgrade-database";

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
