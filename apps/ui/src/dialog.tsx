import { useEffect, useRef, type ReactNode } from "react";
import { focus } from "./arrows.ts";

/** A panel over the page. Esc and a click outside close it, and focus returns to where it was. */
export function Dialog({
  label,
  className,
  onClose,
  children,
}: {
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // The browser has focused the first button. The arrow keys should start at the current one.
    const now = element.querySelector<HTMLElement>("[aria-current]");
    if (now) focus(now);
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={label}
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
