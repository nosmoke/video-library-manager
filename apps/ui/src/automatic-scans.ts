/** Scans from time to time while the app is open. */
import { useEffect } from "react";
import { getLocalSettings } from "./local-settings.ts";
import { can } from "./platform.ts";
import { NO_ROOTS, scanner, type Roots } from "./scanner.ts";

const HOUR = 60 * 60_000;

/**
 * True when a folder of this PC was not scanned for `hours`, by any PC. So with
 * several PCs open, the first one does the work for all. A folder that was
 * never completely scanned waits until the person starts that.
 */
export function isScanDue(
  { hours, locations }: { hours: number; locations: Record<string, string> },
  roots: Roots,
  lastStartedAt: number | null,
  now: number,
): boolean {
  if (hours === 0) return false;
  // In either direction, because the clock of another PC may be wrong.
  const isOld = (at: number) => Math.abs(now - at) >= hours * HOUR;
  if (lastStartedAt !== null && !isOld(lastStartedAt)) return false;
  return Object.keys(locations).some((rootId) => {
    const root = roots.get(rootId);
    return root !== undefined && !root.removing && root.lastScanAt !== null
      ? isOld(root.lastScanAt)
      : false;
  });
}

/** Used once, by App. */
export function useAutomaticScans(roots: Roots): void {
  useEffect(() => {
    if (!can("scan") || roots === NO_ROOTS) return;
    // Checked every minute, because a long timer does not survive a sleeping PC.
    const timer = setInterval(() => {
      const { state } = scanner.get();
      if (state !== "idle" && state !== "failed") return;
      const { refreshHours: hours, rootLocations: locations } = getLocalSettings();
      if (isScanDue({ hours, locations }, roots, scanner.lastStartedAt, Date.now()))
        void scanner.scan();
    }, 60_000);
    return () => clearInterval(timer);
  }, [roots]);
}
