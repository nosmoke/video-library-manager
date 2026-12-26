/** How numbers and times are written in the interface, which is in English. */
const number = new Intl.NumberFormat("en");
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const time12 = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
/** The time as a clock shows it, such as 21:05 or 9:05 PM. */
export const clockTime = (at: Date, has24Hours: boolean): string =>
  (has24Hours ? time : time12).format(at);
const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export const formatNumber = (value: number): string => number.format(value);

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

/** Google counts database sizes in steps of 1024 and website traffic in steps of 1000. */
export function formatBytes(bytes: number, base: 1000 | 1024 = 1024): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const step =
    bytes < 1 ? 0 : Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(base) + 1e-9));
  return `${oneDecimal.format(bytes / base ** step)} ${units[step]}`;
}

/** "2:05:09" or "3:07". */
export function formatDuration(seconds: number): string {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const two = (value: number) => String(Math.floor(value)).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** The time alone when it is today, in the person's own time zone. */
export function formatMoment(at: Date, now = new Date()): string {
  return at.toDateString() === now.toDateString()
    ? `today at ${time.format(at)}`
    : dateTime.format(at);
}

/** "in 3 hours": rounded, for something far away. */
export function formatUntil(at: Date, now = new Date()): string {
  const minutes = Math.max(0, Math.round((at.getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `in ${plural(minutes, "minute")}`;
  if (minutes < 48 * 60) return `in ${plural(Math.round(minutes / 60), "hour")}`;
  return `in ${plural(Math.round(minutes / 1440), "day")}`;
}

const days = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

/** A calendar day such as "2024-03-01", the same in every time zone. */
export const formatDay = (day: string): string => days.format(new Date(`${day}T00:00:00Z`));

const shortDays = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "1 Mar", for a day that is near. */
export const formatShortDay = (day: string): string =>
  shortDays.format(new Date(`${day}T00:00:00Z`));

const months = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "1985", "April 1985" or "5 Apr 1985", from a date that is only partly known. */
export function formatPartialDay(date: string): string {
  if (date.length === 4) return date;
  return date.length === 7 ? months.format(new Date(`${date}-01T00:00:00Z`)) : formatDay(date);
}

const list = new Intl.ListFormat("en");
export const listNames = (names: readonly string[]): string => list.format(names);
