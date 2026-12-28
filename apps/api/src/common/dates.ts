// startOfDay: drop the time, keeping the calendar date in UTC.
export function startOfDay(d: Date | string): Date {
  // Copy the input as a date.
  const x = new Date(d);
  // Build midnight UTC of that day.
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
}

// today: midnight UTC today.
export function today(): Date {
  // Current moment with the time removed.
  return startOfDay(new Date());
}

// addDays: the date n days after d.
export function addDays(d: Date, n: number): Date {
  // Copy, so the original is not changed.
  const x = new Date(d);
  // Move the day of the month; the date object rolls over months itself.
  x.setUTCDate(x.getUTCDate() + n);
  // Return the new date.
  return x;
}

// daysBetween: whole days from a to b.
export function daysBetween(a: Date, b: Date): number {
  // Difference in milliseconds divided by the milliseconds in a day.
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86_400_000);
}

// isoDate: the date as YYYY-MM-DD, or null.
export function isoDate(d: Date | null | undefined): string | null {
  // The first ten characters of the ISO text.
  return d ? new Date(d).toISOString().slice(0, 10) : null;
}

// parseDate: read a date from text, with a fallback.
export function parseDate(v: string | undefined | null, fallback?: Date): Date {
  // No text: use the fallback, or today.
  if (!v) return fallback ?? today();
  // Try to read it.
  const d = new Date(v);
  // Unreadable text: use the fallback, or today.
  if (Number.isNaN(d.getTime())) return fallback ?? today();
  // Return the date without its time.
  return startOfDay(d);
}

// fmtDate: a date as people read it, like 05 Mar 2026.
export function fmtDate(d: Date | null | undefined): string {
  // Show a dash when there is no date.
  if (!d) return '—';
  // Format in British style, in UTC.
  return new Date(d).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// monthKey: the year and month, like 2026-03.
export function monthKey(d: Date): string {
  // The first seven characters of the ISO text.
  return new Date(d).toISOString().slice(0, 7);
}
