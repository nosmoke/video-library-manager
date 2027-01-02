/** What covers the whole window for a while, and that Back closes too. */
import { useCallback, useLayoutEffect, useRef } from "react";

/** For a dialog that was opened with `openLayer`. `close` takes that step back. */
export function useLayer(onClosed: () => void) {
  const dialog = useRef<HTMLDialogElement>(null);
  const isClosing = useRef(false);
  const close = useCallback(() => {
    if (isClosing.current) return;
    isClosing.current = true;
    window.history.back();
  }, []);

  // Before the panel is gone from the page, or closing it would not bring the focus back.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.focus();
    window.addEventListener("popstate", onClosed);
    return () => {
      window.removeEventListener("popstate", onClosed);
      element.close();
    };
  }, [onClosed]);
  return { dialog, close };
}
