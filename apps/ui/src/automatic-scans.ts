/** Scans from time to time while the app is open. */
import { useEffect } from "react";
import { getLocalSettings } from "./local-settings.ts";
import { appVersion, can } from "./platform.ts";
import { NO_ROOTS, onScanFinished, scanner, type Roots } from "./scanner.ts";

const HOUR = 60 * 60_000;
const CHECK_EVERY = 15_000;
const VERSION_KEY = "vlm.scannedByVersion";

/**
 * True when a folder of this PC was not scanned for `hours`, by any PC. So with
 * several PCs open, the first one does the work for all. A folder that was
 * never completely scanned waits until the person starts that. After an update,
 * the first scan comes at once, because a new version may find more in the files.
 */
export function isScanDue(
  {
    hours,
    locations,
    isUpdated = false,
  }: { hours: number; locations: Record<string, string>; isUpdated?: boolean },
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
      ? (isUpdated && lastStartedAt === null) || isOld(root.lastScanAt)
      : false;
  });
}

let known = NO_ROOTS;

function isDueNow(): boolean {
  const { state } = scanner.get();
  if (state !== "idle" && state !== "failed") return false;
  const { refreshHours: hours, rootLocations: locations } = getLocalSettings();
  const isUpdated = localStorage.getItem(VERSION_KEY) !== appVersion;
  return isScanDue({ hours, locations, isUpdated }, known, scanner.lastStartedAt, Date.now());
}

/** Whether a scan runs or is about to, so that other work in the background waits for it. */
export const isScanNext = (): boolean => can("scan") && (scanner.goesFirst() || isDueNow());

/** Used once, by App. */
export function useAutomaticScans(roots: Roots): void {
  useEffect(() => {
    known = roots;
  }, [roots]);
  useEffect(() => {
    if (!can("scan")) return;
    // Checked often, because a long timer does not survive a sleeping PC.
    const timer = setInterval(() => {
      if (isDueNow()) void scanner.scan();
    }, CHECK_EVERY);
    const stop = onScanFinished(() => localStorage.setItem(VERSION_KEY, appVersion));
    return () => {
      clearInterval(timer);
      stop();
    };
  }, []);
}
