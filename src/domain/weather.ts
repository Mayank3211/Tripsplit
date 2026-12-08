import { z } from 'zod';

/**
 * Weather domain. Pure: parses an Open-Meteo payload and decides per stop what
 * can honestly be shown. It never invents a forecast for a date the API did not
 * return.
 */

export type WeatherIcon =
  | 'sun'
  | 'cloud-sun'
  | 'cloud'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'storm';

export type WeatherAvailability =
  | 'ok'
  | 'no-coordinates'
  | 'beyond-horizon'
  | 'timeout'
  | 'rate-limited'
  | 'unavailable'
  | 'malformed';

export interface DailyForecast {
  /** Trip-local calendar date, yyyy-mm-dd. */
  date: string;
  weatherCode: number;
  tempMaxC: number | null;
  tempMinC: number | null;
  precipitationProbability: number | null;
  windSpeedKmh: number | null;
}

export interface WeatherResult {
  status: WeatherAvailability;
  days: DailyForecast[];
  message?: string;
}

export const WEATHER_MESSAGES: Record<WeatherAvailability, string> = {
  ok: '',
  'no-coordinates': 'Add coordinates to this stop to see its forecast.',
  'beyond-horizon': 'The forecast for these dates is not available yet.',
  timeout: 'The weather service took too long to respond.',
  'rate-limited': 'The weather service is busy. Try again in a minute.',
  unavailable: 'The weather service is unavailable right now.',
  malformed: 'The weather service returned an unexpected response.',
};

export function describeWeatherCode(code: number): { label: string; icon: WeatherIcon } {
  if (code === 0) return { label: 'Clear sky', icon: 'sun' };
  if (code === 1) return { label: 'Mainly clear', icon: 'sun' };
  if (code === 2) return { label: 'Partly cloudy', icon: 'cloud-sun' };
  if (code === 3) return { label: 'Overcast', icon: 'cloud' };
  if (code === 45 || code === 48) return { label: 'Fog', icon: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: 'drizzle' };
  if (code >= 61 && code <= 67) return { label: 'Rain', icon: 'rain' };
  if (code >= 71 && code <= 77) return { label: 'Snow', icon: 'snow' };
  if (code >= 80 && code <= 82) return { label: 'Rain showers', icon: 'rain' };
  if (code === 85 || code === 86) return { label: 'Snow showers', icon: 'snow' };
  if (code >= 95 && code <= 99) return { label: 'Thunderstorm', icon: 'storm' };
  return { label: 'Unknown conditions', icon: 'cloud' };
}

const dailySchema = z.object({
  time: z.array(z.string()),
  weather_code: z.array(z.number().nullable()).optional(),
  temperature_2m_max: z.array(z.number().nullable()).optional(),
  temperature_2m_min: z.array(z.number().nullable()).optional(),
  precipitation_probability_max: z.array(z.number().nullable()).optional(),
  wind_speed_10m_max: z.array(z.number().nullable()).optional(),
});

/** Missing or non-finite values are "unknown", never zero. */
function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const responseSchema = z.object({
  error: z.boolean().optional(),
  reason: z.string().optional(),
  daily: dailySchema.optional(),
});

export type ParseResult =
  | { ok: true; days: DailyForecast[] }
  | { ok: false; status: Exclude<WeatherAvailability, 'ok' | 'no-coordinates'>; message: string };

export function parseOpenMeteo(payload: unknown): ParseResult {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, status: 'malformed', message: WEATHER_MESSAGES.malformed };
  }

  if (parsed.data.error) {
    return {
      ok: false,
      status: 'unavailable',
      message: parsed.data.reason ?? WEATHER_MESSAGES.unavailable,
    };
  }

  const daily = parsed.data.daily;
  if (!daily || daily.time.length === 0) {
    return { ok: false, status: 'beyond-horizon', message: WEATHER_MESSAGES['beyond-horizon'] };
  }

  const days: DailyForecast[] = daily.time.map((date, index) => ({
    date,
    weatherCode: daily.weather_code?.[index] ?? 0,
    tempMaxC: optionalNumber(daily.temperature_2m_max?.[index]),
    tempMinC: optionalNumber(daily.temperature_2m_min?.[index]),
    precipitationProbability: optionalNumber(daily.precipitation_probability_max?.[index]),
    windSpeedKmh: optionalNumber(daily.wind_speed_10m_max?.[index]),
  }));

  return { ok: true, days };
}

/** Days inside [startDate, endDate] (inclusive, trip-local dates). */
export function forecastForWindow(
  days: DailyForecast[],
  startDate: string,
  endDate: string,
): DailyForecast[] {
  const from = startDate < endDate ? startDate : endDate;
  const to = startDate < endDate ? endDate : startDate;
  return days.filter((day) => day.date >= from && day.date <= to);
}

/**
 * What to show for one stop: forecast days inside its window, or an explicit
 * reason why there is none.
 */
export function weatherForStop(params: {
  days: DailyForecast[] | null;
  failure: Exclude<WeatherAvailability, 'ok'> | null;
  startDate: string;
  endDate: string;
}): WeatherResult {
  const { days, failure, startDate, endDate } = params;

  if (failure) {
    return {
      status: failure,
      days: [],
      message: WEATHER_MESSAGES[failure],
    };
  }

  const window = forecastForWindow(days ?? [], startDate, endDate);
  if (window.length === 0) {
    return {
      status: 'beyond-horizon',
      days: [],
      message: WEATHER_MESSAGES['beyond-horizon'],
    };
  }
  return { status: 'ok', days: window };
}
