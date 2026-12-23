import { can } from "./platform.ts";
import { checkForUpdate, getUpdate, useUpdate, type UpdateState } from "./updates.ts";

const label = (version: string) =>
  can("install-updates") ? `Install ${version} and restart` : `Reload to get ${version}`;

/** Appears next to the versions on every page once there is something newer. */
export function UpdateButton() {
  const update = useUpdate();
  if (!("version" in update)) return null;
  return (
    <button
      className="primary"
      disabled={update.status === "installing"}
      onClick={() => void getUpdate()}
    >
      {update.status === "installing" ? "Downloading…" : label(update.version)}
    </button>
  );
}

function describe(update: UpdateState): string {
  switch (update.status) {
    case "unknown":
      return "";
    case "checking":
      return "Checking…";
    case "current":
      return "You have the newest version.";
    case "failed":
      return "Could not check. Try again when you are online.";
    case "available":
      return `Version ${update.version} is ready.`;
    case "installing":
      return `Downloading ${update.version}. The app will close and open again.`;
    case "install-failed":
      return `The update did not work: ${update.reason}.`;
  }
}

/** The part of About where the person can check at any time. */
export function UpdateCheck() {
  const update = useUpdate();
  return (
    <div className="about-update">
      {"version" in update ? (
        <UpdateButton />
      ) : (
        <button disabled={update.status === "checking"} onClick={() => void checkForUpdate()}>
          Check for updates
        </button>
      )}
      <p role="status">{describe(update)}</p>
    </div>
  );
}
