import { isBackupStep, useBackupState } from "./backup.ts";
import { formatMoment, formatNumber, plural } from "./text.ts";
import { useRunnerState } from "./identify/identifier.ts";
import { useLibrary } from "./library-index.ts";
import { useLocalSettings } from "./local-settings.ts";
import { scanner, useScanStatus, type ScanResult, type ScanStatus } from "./scanner.ts";

export const isWorking = ({ state }: ScanStatus): boolean =>
  state === "listing" ||
  state === "reading" ||
  state === "saving" ||
  state === "tracks" ||
  state === "removing";

export function describeResult(result: ScanResult): string {
  const parts = [
    result.added && `${formatNumber(result.added)} new`,
    result.joined && `${formatNumber(result.joined)} files joined into discs`,
    result.moved && `${formatNumber(result.moved)} moved`,
    result.replaced && `${formatNumber(result.replaced)} replaced`,
    result.returned && `${formatNumber(result.returned)} found again`,
    result.missing && `${formatNumber(result.missing)} missing`,
    result.tracks && `${formatNumber(result.tracks)} with new audio or subtitle details`,
  ].filter(Boolean);
  return parts.length > 0 ? `Scan finished: ${parts.join(", ")}.` : "Scan finished: no changes.";
}

function describe(status: ScanStatus): string {
  const progress =
    "total" in status ? `${formatNumber(status.done)} of ${formatNumber(status.total)}` : "";
  switch (status.state) {
    case "listing":
      return "Looking for videos…";
    case "reading":
      return `Reading new and changed videos: ${progress}`;
    case "saving":
      return `Saving: ${progress}`;
    case "tracks":
      return `Reading audio tracks and subtitles: ${progress}`;
    case "removing":
      return `Removing from the library: ${progress}`;
    case "paused":
      return (
        `Paused to stay within ${status.isMonthly ? "this month’s free Firebase downloads" : "today’s free Firebase limit"}. ` +
        `${status.left === null ? "" : `${plural(status.left, "video is", "videos are")} left. `}` +
        `It continues by itself ${formatMoment(new Date(status.until))}, or when you next open the app.`
      );
    case "failed":
      return `Something went wrong: ${status.message}`;
    case "idle":
      return status.result ? describeResult(status.result) : "";
  }
}

/** Starts and stops a scan, and shows how far it is. */
export function ScanControls() {
  const status = useScanStatus();
  const { rootLocations } = useLocalSettings();
  const { ready } = useLibrary();
  const { waitsForScan } = useRunnerState();
  const { step } = useBackupState();
  if (Object.keys(rootLocations).length === 0 && !isWorking(status)) return null;
  const text = describe(status);
  return (
    <section className="scan" aria-label="Scan">
      {isWorking(status) ? (
        <button onClick={() => scanner.stop()}>Stop</button>
      ) : (
        <button
          className="primary"
          title="F5"
          disabled={!ready}
          onClick={() => void scanner.scan()}
        >
          Scan now
        </button>
      )}
      <div>
        {isWorking(status) && (
          <progress
            aria-label="Progress"
            {...("total" in status && { value: status.done, max: Math.max(1, status.total) })}
          />
        )}
        {/* Not announced for every number, which would never stop. */}
        <p role={isWorking(status) ? undefined : "status"}>{text}</p>
        {waitsForScan && !isBackupStep(step) && (
          <p className="hint">New videos are identified after the scan.</p>
        )}
        {"stalled" in status && status.stalled && (
          <p role="status">
            Firebase has not answered for a while. Check the internet connection. If it works, the
            daily limit may be used up, and saving goes on after the reset.
          </p>
        )}
      </div>
    </section>
  );
}
