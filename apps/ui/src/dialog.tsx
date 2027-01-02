import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { focus } from "./arrows.ts";

/**
 * A panel over the page. Esc and a click outside close it, and focus returns to where it was.
 *
 * One that moves out of sight stays rendered with `isOpen` off: the page can be used at once, and
 * `onGone` says when the panel can no longer be seen. Its CSS has to keep it displayed until then.
 */
export function Dialog({
  label,
  className,
  style,
  onClose,
  isOpen = true,
  onGone,
  children,
}: {
  label: string;
  className: string;
  style?: CSSProperties;
  onClose: () => void;
  isOpen?: boolean;
  onGone?: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  useEffect(() => {
    if (!isOpen) return;
    const element = dialog.current!;
    element.showModal();
    // The browser has focused the first button. The arrow keys should start at the current one.
    const now = element.querySelector<HTMLElement>("[aria-current]");
    if (now) focus(now);
    return () => element.close();
  }, [isOpen]);
  useEffect(() => {
    if (isOpen) return;
    let isBack = false;
    const moves = dialog.current!.getAnimations({ subtree: true });
    void Promise.allSettled(moves.map(({ finished }) => finished)).then(() => {
      if (!isBack) gone.current?.();
    });
    return () => {
      isBack = true;
    };
  }, [isOpen]);
  return (
    <dialog
      ref={dialog}
      className={className}
      style={style}
      aria-label={label}
      inert={!isOpen}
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
