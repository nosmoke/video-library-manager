/** The time, for full screen, where the clock of the taskbar is covered. */
import { useEffect, useState } from "react";
import { useFullScreen } from "./full-screen.ts";
import { native } from "./platform.ts";
import { clockTime } from "./text.ts";

export function Clock() {
  return useFullScreen() ? <Time className="clock" /> : null;
}

export function Time({ className }: { className: string }) {
  const [now, setNow] = useState(() => new Date());
  const [has24Hours, setHas24Hours] = useState(true);
  useEffect(() => {
    // Every second, so that it is right at once after the PC slept or its clock was changed.
    const timer = setInterval(
      () => setNow((shown) => (sameMinute(shown, new Date()) ? shown : new Date())),
      1000,
    );
    native
      .has24HourClock()
      .then(setHas24Hours)
      .catch((error: unknown) => console.warn("Windows did not say how it shows the time", error));
    return () => clearInterval(timer);
  }, []);
  return <time className={className}>{clockTime(now, has24Hours)}</time>;
}

const sameMinute = (one: Date, other: Date): boolean =>
  one.toDateString() === other.toDateString() &&
  one.getHours() === other.getHours() &&
  one.getMinutes() === other.getMinutes();
