import { formatInTimeZone } from 'date-fns-tz';
import {
  parseOpenMeteo,
  weatherForStop,
  type DailyForecast,
  type WeatherAvailability,
  type WeatherResult,
} from '@/domain/weather';

/**
 * Server-side Open-Meteo client.
 *
 * - One request per unique coordinate (stops are deduped at 4 dp).
 * - Next's data cache holds each response for 30 minutes, so repeated renders
 *   never re-hit the API.
 * - Hard 5 s timeout; every failure becomes an explicit status, never fake data.
 * - No API key, nothing secret to expose.
 */

const REVALIDATE_SECONDS = 1800;
const TIMEOUT_MS = 5000;
const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';

export interface WeatherStopInput {
  id: string;
  lat: number | null;
  lng: number | null;
  /** Trip-local yyyy-mm-dd window for this stop. */
  startDate: string;
  endDate: string;
}

interface CoordinateOutcome {
  days: DailyForecast[] | null;
  failure: Exclude<WeatherAvailability, 'ok'> | null;
}

export function coordinateKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

function dateRange(start: string, end: string): { start: string; end: string } | null {
  if (start > end) return null;
  const today = formatInTimeZone(new Date(), 'UTC', 'yyyy-MM-dd');
  // Open-Meteo serves a limited forecast window. Only ask for what can exist;
  // dates beyond it are reported as beyond-horizon instead of being invented.
  const maxDate = addDays(today, 15);
  const minDate = addDays(today, -1);
  const from = start > minDate ? start : minDate;
  const to = end < maxDate ? end : maxDate;
  if (from > to) return null;
  return { start: from, end: to };
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const value = new Date(Date.UTC(y, m - 1, d));
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

async function fetchCoordinate(lat: number, lng: number, start: string, end: string): Promise<CoordinateOutcome> {
  const url = `${OPEN_METEO}?latitude=${lat}&longitude=${lng}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max` +
    `&timezone=auto&start_date=${start}&end_date=${end}`;

  try {
    const response = await fetch(url, {
      next: { revalidate: REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (response.status === 429) {
      return { days: null, failure: 'rate-limited' };
    }
    if (!response.ok) {
      return { days: null, failure: 'unavailable' };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { days: null, failure: 'malformed' };
    }

    const parsed = parseOpenMeteo(payload);
    if (!parsed.ok) {
      return { days: null, failure: parsed.status };
    }
    return { days: parsed.days, failure: null };
  } catch (error) {
    const name = (error as { name?: string })?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      return { days: null, failure: 'timeout' };
    }
    return { days: null, failure: 'unavailable' };
  }
}

/**
 * Fetch weather once per unique coordinate and resolve it for each stop.
 * Never throws: a stop always gets a status the UI can explain.
 */
export async function getWeatherForStops(
  stops: WeatherStopInput[],
): Promise<Record<string, WeatherResult>> {
  const byCoordinate = new Map<string, { lat: number; lng: number }>();
  const rangeStart = stops.reduce((min, s) => (s.startDate < min ? s.startDate : min), stops[0]?.startDate ?? '9999-12-31');
  const rangeEnd = stops.reduce((max, s) => (s.endDate > max ? s.endDate : max), stops[0]?.endDate ?? '0000-01-01');

  for (const stop of stops) {
    if (stop.lat == null || stop.lng == null) continue;
    byCoordinate.set(coordinateKey(stop.lat, stop.lng), { lat: stop.lat, lng: stop.lng });
  }

  const range = dateRange(rangeStart, rangeEnd);
  const outcomes = new Map<string, CoordinateOutcome>();

  await Promise.all(
    [...byCoordinate.entries()].map(async ([key, { lat, lng }]) => {
      if (!range) {
        outcomes.set(key, { days: null, failure: 'beyond-horizon' });
        return;
      }
      outcomes.set(key, await fetchCoordinate(lat, lng, range.start, range.end));
    }),
  );

  const result: Record<string, WeatherResult> = {};
  for (const stop of stops) {
    if (stop.lat == null || stop.lng == null) {
      result[stop.id] = weatherForStop({
        days: null,
        failure: 'no-coordinates',
        startDate: stop.startDate,
        endDate: stop.endDate,
      });
      continue;
    }

    const outcome = outcomes.get(coordinateKey(stop.lat, stop.lng)) ?? {
      days: null,
      failure: 'unavailable' as const,
    };
    result[stop.id] = weatherForStop({
      days: outcome.days,
      failure: outcome.failure,
      startDate: stop.startDate,
      endDate: stop.endDate,
    });
  }

  return result;
}
