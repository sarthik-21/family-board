// Local-date helpers so "today" and daily resets follow Melbourne time, not UTC.

/** YYYY-MM-DD in the given IANA time zone */
export function localDate(tz: string, d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 0 = Sunday .. 6 = Saturday in the given time zone */
export function localWeekday(tz: string, d: Date = new Date()): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d);
  return WEEKDAYS.indexOf(name);
}

/** Human-readable date/time in the given time zone */
export function formatLocal(tz: string, iso: string, allDay = false): string {
  const opts: Intl.DateTimeFormatOptions = allDay
    ? { timeZone: tz, weekday: "long", day: "numeric", month: "long" }
    : { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" };
  return new Intl.DateTimeFormat("en-AU", opts).format(new Date(iso));
}
