/** Numbers and times as people read them. */
export const number = (value: number): string => value.toLocaleString("en");

export const countOf = (count: number, noun: string, plural = `${noun}s`): string =>
  `${number(count)} ${count === 1 ? noun : plural}`;

/** "1 h 42 min", and "4:05" for something short. */
export function duration(seconds: number): string {
  if (seconds < 600) {
    const whole = Math.round(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  }
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return [hours > 0 && `${hours} h`, minutes % 60 > 0 && `${minutes % 60} min`]
    .filter(Boolean)
    .join(" ");
}

const days = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** A calendar day such as "2024-03-01", the same in every time zone. */
export const calendarDay = (day: string): string => days.format(new Date(`${day}T00:00:00Z`));
