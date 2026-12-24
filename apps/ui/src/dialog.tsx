import { useEffect, useRef, type ReactNode } from "react";
import { focus } from "./arrows.ts";

/** A panel over the page. Esc and a click outside close it, and focus returns to where it was. */
export function Dialog({
  label,
  className,
  arrows,
  onClose,
  children,
}: {
  label: string;
  className: string;
  /** The arrow keys move between its buttons and links, from the current one if there is one. */
  arrows?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // The browser has focused the first button.
    const now = element.querySelector<HTMLElement>("[data-arrows] [aria-current]");
    if (now) focus(now);
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={label}
      data-arrows={arrows || undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="dialog-content">{children}</div>
    </dialog>
  );
}
