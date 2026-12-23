import { useLibrary } from "./library-index.ts";

const PROBLEMS = {
  offline: "You are offline. This is the library as this device last saw it.",
  failed: "The library is not being updated. Reload the page or restart the app to try again.",
};

/** Says so when the library is loading or may be out of date. */
export function LibraryStatus() {
  const { ready, problem } = useLibrary();
  if (problem === "limit") return null; // LimitNotice says it on every page
  if (problem) {
    return (
      <p className="remark" role="status">
        {!ready && problem === "offline"
          ? "You are offline. Connect to the internet to load your library on this device."
          : PROBLEMS[problem]}
      </p>
    );
  }
  return ready ? null : <p role="status">Loading your library…</p>;
}
