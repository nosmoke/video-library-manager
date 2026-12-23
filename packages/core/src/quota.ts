/** Firebase counts its daily limits in Pacific days. */
const pacificDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Pacific calendar day, as YYYY-MM-DD. Used in usage record IDs. */
export function pacificDay(at: Date): string {
  return pacificDate.format(at);
}
