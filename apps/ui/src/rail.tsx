/** Beside the wall of posters: letters, years or colors. Sliding over them flies through the wall. */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { GridLink } from "./grid.tsx";
import type { Jump } from "./jumps.ts";

/** How long the large letter stays after the last jump. */
const SHOWN = 700;

export function Rail({ jumps, link }: { jumps: Jump[]; link: GridLink }) {
  const rail = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [shown, setShown] = useState<Jump | null>(null);
  const [isSliding, setSliding] = useState(false);
  useEffect(() => {
    link.onTop(setTop);
    return () => link.onTop(null);
  }, [link]);
  useEffect(() => {
    if (!shown || isSliding) return;
    const timer = setTimeout(() => setShown(null), SHOWN);
    return () => clearTimeout(timer);
  }, [shown, isSliding]);

  const current = jumps.findLastIndex(({ index }) => index <= top);
  const jump = (to: Jump | undefined) => {
    if (!to) return;
    setShown({ ...to });
    link.show(to.index);
  };
  const jumpTo = ({ clientY }: PointerEvent) => {
    const buttons = [...rail.current!.children];
    const at = buttons.findIndex((button) => clientY < button.getBoundingClientRect().bottom);
    const to = jumps.at(at);
    if (to?.label !== shown?.label || !isSliding) jump(to);
  };
  const isColored = jumps.some(({ hue }) => hue !== undefined);
  const colorOf = ({ hue }: Jump): CSSProperties | undefined =>
    hue === undefined
      ? undefined
      : { background: hue === null ? "oklch(0.62 0 0)" : `oklch(0.64 0.17 ${hue})` };

  return (
    <>
      <div
        ref={rail}
        className={isColored ? "rail colored" : "rail"}
        role="group"
        aria-label="Jump to"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setSliding(true);
          jumpTo(event);
        }}
        onPointerMove={(event) => isSliding && jumpTo(event)}
        onPointerUp={() => setSliding(false)}
        onPointerCancel={() => setSliding(false)}
      >
        {jumps.map((each, i) => (
          <button
            key={each.label}
            tabIndex={-1}
            className={i === current ? "current" : undefined}
            style={colorOf(each)}
            aria-label={each.label}
            title={isColored ? each.label : undefined}
            // For a keyboard or a screen reader. A finger has jumped already.
            onClick={(event) => event.detail === 0 && jump(each)}
          >
            {!isColored && each.label}
          </button>
        ))}
      </div>
      {shown && (
        <b
          className={shown.label.length > 2 ? "bubble long" : "bubble"}
          style={colorOf(shown)}
          aria-hidden="true"
        >
          {shown.label}
        </b>
      )}
    </>
  );
}
