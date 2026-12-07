import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** All human-facing times render in the trip's timezone. */
export function formatDateTime(value: string | Date, timezone: string): string {
  return formatInTimeZone(value, timezone, 'd MMM yyyy, h:mm a');
}

export function formatDate(value: string | Date, timezone: string): string {
  return formatInTimeZone(value, timezone, 'd MMM yyyy');
}

export function formatTime(value: string | Date, timezone: string): string {
  return formatInTimeZone(value, timezone, 'h:mm a');
}

export function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatRelative(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

/**
 * Convert an instant to the value an <input type="datetime-local"> expects,
 * in the trip timezone.
 */
export function toZonedInputValue(value: string | Date, timezone: string): string {
  return formatInTimeZone(value, timezone, "yyyy-MM-dd'T'HH:mm");
}

/** Interpret a datetime-local value as trip-local time and return the instant. */
export function fromZonedInputValue(value: string, timezone: string): Date {
  return fromZonedTime(value, timezone);
}

export function todayInputValue(timezone: string): string {
  return formatInTimeZone(new Date(), timezone, "yyyy-MM-dd'T'HH:mm");
}

export function tzAbbreviation(timezone: string): string {
  return formatInTimeZone(new Date(), timezone, 'zzz');
}
