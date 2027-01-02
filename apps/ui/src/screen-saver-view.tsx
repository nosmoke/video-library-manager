/** The screen saver: wide pictures from the library, one after the other, with the time. */
import type { Item } from "@vlm/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { artSizes } from "./art.tsx";
import { Time } from "./clock.tsx";
import { useWholeLibrary } from "./library-index.ts";
import { updateLocalSettings, useLocalSettings } from "./local-settings.ts";
import {
  endScreenSaver,
  screenSaverItems,
  startScreenSaver,
  useScreenSaver,
  useScreenSaverStart,
} from "./screen-saver.ts";
import { useWatching } from "./watching.ts";

const SLIDE_MS = 15_000;
/** A table that is bumped into moves the mouse less than this, in pixels. */
const MOUSE_MOVE = 12;
/** The hand that pressed the button in the Settings is still moving. */
const SETTLE_MS = 800;

/** Once in the app, while a library is open. */
export function ScreenSaver() {
  useScreenSaverStart(useLocalSettings().screenSaverMinutes);
  return useScreenSaver() ? <Show /> : null;
}

interface Slide {
  id: number;
  /** Null for the time alone. */
  item: Item | null;
}

async function isLoaded(item: Item): Promise<boolean> {
  const image = new Image();
  Object.assign(image, artSizes(item.artPath!));
  return image.decode().then(
    () => true,
    () => false,
  );
}

function Show() {
  const library = useWholeLibrary();
  const { whole, profile, profiles, partners } = useWatching();
  // It stays the same when the profile is logged out meanwhile.
  const [items] = useState(() =>
    screenSaverItems(library, whole, profile ? [profile, ...partners] : profiles),
  );
  /** The last one covers the one before it, once it has faded in. */
  const [slides, setSlides] = useState<Slide[]>([{ id: 0, item: null }]);

  useEffect(() => {
    let isGone = false;
    let at = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = async () => {
      let found: Item | null = null;
      // Without a connection, the time alone goes on, and each turn tries one picture again.
      for (let tries = 0; !found && tries < Math.min(3, items.length); tries++) {
        const item = items[at++ % items.length]!;
        if (await isLoaded(item)) found = item;
        if (isGone) return;
      }
      setSlides((before) => [
        ...before.slice(-1),
        { id: (before.at(-1)?.id ?? 0) + 1, item: found },
      ]);
      timer = setTimeout(() => void next(), SLIDE_MS);
    };
    void next();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, [items]);

  // A dialog lies over everything else, also over other dialogs, and keeps the mouse from what is below.
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  // log-out.ts hears of keys, clicks and the wheel, which must do nothing else here.
  const [startedAt] = useState(() => Date.now());
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const moved = useEffectEvent(({ screenX: x, screenY: y }: PointerEvent) => {
    if (!mouse.current || Date.now() - startedAt < SETTLE_MS) mouse.current = { x, y };
    else if (Math.hypot(x - mouse.current.x, y - mouse.current.y) > MOUSE_MOVE) endScreenSaver();
  });
  useEffect(() => {
    const onMove = (event: PointerEvent) => moved(event);
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <dialog
      ref={dialog}
      className="screen-saver"
      aria-label="Screen saver"
      onCancel={(event) => {
        event.preventDefault();
        endScreenSaver();
      }}
    >
      {slides.map(({ id, item }) => (
        // In another corner each time, so that nothing burns into the screen.
        <div key={id} className={`slide corner-${id % 4}`}>
          {item && <img {...artSizes(item.artPath!)} alt="" />}
          <div className="caption">
            <Time className="time" />
            {item && (
              <p>
                <bdi>{item.name}</bdi>
                {item.year !== null && <span> {item.year}</span>}
              </p>
            )}
          </div>
        </div>
      ))}
    </dialog>
  );
}

const CHOICES: readonly (readonly [minutes: number, label: string])[] = [
  [1, "1 minute"],
  [5, "5 minutes"],
  [10, "10 minutes"],
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [180, "3 hours"],
  [0, "Never"],
];

/** For the Settings page. */
export function ScreenSaverSetting() {
  const { screenSaverMinutes } = useLocalSettings();
  return (
    <section>
      <h2>Screen saver</h2>
      <label className="field">
        Show pictures from the library when this PC has not been used for
        <select
          value={screenSaverMinutes}
          onChange={(event) =>
            updateLocalSettings({ screenSaverMinutes: Number(event.target.value) })
          }
        >
          {CHOICES.map(([minutes, label]) => (
            <option key={minutes} value={minutes}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p>
        It fills the window of the app, and does not start while a video is playing in any program.
        If Windows turns the screen off sooner, you will not see it. This applies to this PC only.
      </p>
      <button onClick={startScreenSaver}>Show it now</button>
    </section>
  );
}
