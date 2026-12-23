import { shownKeys } from "./keys.ts";

/** A shortcut drawn as keys: Ctrl+K, or G then M. */
export const Keys = ({ keys }: { keys: string }) => (
  <span className="keys">
    {shownKeys(keys).map((press, index) => (
      <span key={index}>
        {index > 0 && " then "}
        {press.map((key) => (
          <kbd key={key}>{key}</kbd>
        ))}
      </span>
    ))}
  </span>
);
