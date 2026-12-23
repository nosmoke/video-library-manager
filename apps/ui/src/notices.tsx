/** Short messages about what just happened, some with a button such as Undo. */
import { useSyncExternalStore } from "react";

export interface Notice {
  text: string;
  isProblem?: boolean;
  actions?: { label: string; run: () => void }[];
  /** Stays until answered or closed. */
  stays?: boolean;
}

const SHOWN_MS = 7000;
let shown: (Notice & { id: number })[] = [];
let lastId = 0;
const listeners = new Set<() => void>();

function publish(next: typeof shown): void {
  shown = next;
  for (const listener of listeners) listener();
}

export function closeNotice(id: number): void {
  publish(shown.filter((notice) => notice.id !== id));
}

/** Shows a message, and returns its number for closeNotice. */
export function notify(notice: Notice): number {
  const id = ++lastId;
  // Only the newest passing message matters.
  publish([...shown.filter((other) => other.stays), { ...notice, id }]);
  if (!notice.stays) setTimeout(() => closeNotice(id), SHOWN_MS);
  return id;
}

/** Reports a change that the server refused, or that could not be sent. */
export function reportFailure(what: string): (error: unknown) => void {
  return (error) => {
    console.error(what, error);
    notify({ text: what, isProblem: true });
  };
}

export function Notices() {
  const notices = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => shown,
  );
  return (
    <div className="toasts" role="status">
      {notices.map(({ id, text, isProblem, actions = [] }) => (
        <div key={id} className={isProblem ? "toast problem" : "toast"}>
          <p dir="auto">{text}</p>
          {actions.map((action) => (
            <button
              key={action.label}
              onClick={() => {
                closeNotice(id);
                action.run();
              }}
            >
              {action.label}
            </button>
          ))}
          <button aria-label="Close" className="quiet" onClick={() => closeNotice(id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
