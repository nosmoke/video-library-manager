/** When the app was last used: a key, a click, a touch, scrolling or another page. */

/** Kept when the page loads again, because a phone unloads a tab that it hid for a while. */
const KEY = "vlm.lastUse";
/** Scrolling reports many uses, and this close together one of them is enough to keep. */
const KEEP_MS = 1000;

let last = Number(sessionStorage.getItem(KEY)) || Date.now();
let kept = 0;

/** The app is in use now, also when nobody touches it because a video plays. */
export function markUse(): void {
  last = Date.now();
  if (Math.abs(last - kept) < KEEP_MS) return;
  kept = last;
  sessionStorage.setItem(KEY, String(last));
}

export const idleMs = (): number => Date.now() - last;

const USES = ["keydown", "pointerdown", "wheel", "touchmove", "hashchange"] as const;

/** Hears of each use before anything else does. Returns how to stop. */
export function onUse(used: (event: Event) => void): () => void {
  // Only for a key may the listener prevent what the browser does with it.
  const options = (event: string) => ({ capture: true, passive: event !== "keydown" });
  for (const event of USES) window.addEventListener(event, used, options(event));
  return () => {
    for (const event of USES) window.removeEventListener(event, used, { capture: true });
  };
}
