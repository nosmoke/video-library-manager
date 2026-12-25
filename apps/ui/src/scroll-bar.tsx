/**
 * The scroll bar of a page. The browser's own begins beside the filters that stay at the top, and
 * takes a strip off the picture behind them. This one lies over the page, only where it scrolls.
 * Fingers and dialogs use the browser's own; see styles.css.
 */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

const SMALLEST = 56;

interface Track {
  main: HTMLElement;
  /** From the top of the page to the end of what covers it. */
  top: number;
  height: number;
  thumb: number;
  /** How far the page moves for each pixel of the thumb. */
  ratio: number;
}

/** Null when everything fits. */
function trackOf(main: HTMLElement): Track | null {
  const { clientHeight, scrollHeight } = main;
  const far = scrollHeight - clientHeight;
  if (far < 2 || getComputedStyle(main).overflowY === "hidden") return null;
  const start = main.getBoundingClientRect().top;
  const covers = [
    main.parentElement!.querySelector(":scope > .top-bar"),
    main.querySelector(".wall > .wall-bar"),
  ];
  const top = Math.max(0, ...covers.map((it) => (it?.getBoundingClientRect().bottom ?? 0) - start));
  const height = clientHeight - top;
  const thumb = Math.max(SMALLEST, (height * height) / (height + far));
  return height > thumb ? { main, top, height, thumb, ratio: far / (height - thumb) } : null;
}

export function ScrollBar({ of }: { of: RefObject<HTMLElement | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  /** Where the pointer holds the thumb, from its top. */
  const held = useRef(0);
  const [isHeld, setHeld] = useState(false);

  useEffect(() => {
    const main = of.current!;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const { style } = bar.current!;
      const track = trackOf(main);
      bar.current!.hidden = !track;
      if (!track) return;
      style.top = `${main.offsetTop + track.top}px`;
      style.height = `${track.height}px`;
      style.setProperty("--long", `${track.thumb}px`);
      // The place can be a fraction further than the whole numbers of the sizes say.
      const at = Math.min(main.scrollTop / track.ratio, track.height - track.thumb);
      style.setProperty("--at", `${at}px`);
    };
    const drawSoon = () => (frame ||= requestAnimationFrame(draw));
    const sizes = new ResizeObserver(drawSoon);
    const watch = () => {
      sizes.disconnect();
      for (const element of [main, ...main.children]) sizes.observe(element);
      drawSoon();
    };
    const parts = new MutationObserver(watch);
    parts.observe(main, { childList: true });
    watch();
    main.addEventListener("scroll", drawSoon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      parts.disconnect();
      main.removeEventListener("scroll", drawSoon);
    };
  }, [of]);

  const drag = ({ clientY }: PointerEvent) => {
    const track = trackOf(of.current!);
    if (!track) return;
    const at = clientY - bar.current!.getBoundingClientRect().top - held.current;
    track.main.scrollTop = at * track.ratio;
  };
  return (
    <div
      ref={bar}
      className={isHeld ? "scroll-bar held" : "scroll-bar"}
      hidden
      // The keys scroll the page itself, and a screen reader goes through its text.
      aria-hidden="true"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // The focus stays where it is.
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const thumb = event.currentTarget.firstElementChild!.getBoundingClientRect();
        const isOnThumb = event.clientY >= thumb.top && event.clientY < thumb.bottom;
        // Beside the thumb, the page goes to that place.
        held.current = isOnThumb ? event.clientY - thumb.top : thumb.height / 2;
        setHeld(true);
        if (!isOnThumb) drag(event);
      }}
      onPointerMove={(event) => isHeld && drag(event)}
      onLostPointerCapture={() => setHeld(false)}
      onWheel={({ deltaY }) => of.current!.scrollBy(0, deltaY)}
    >
      <span />
    </div>
  );
}
