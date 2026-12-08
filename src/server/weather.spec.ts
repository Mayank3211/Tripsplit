import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWeatherForStops, type WeatherStopInput } from '@/server/weather';

const payload = (dates: string[]) => ({
  daily: {
    time: dates,
    weather_code: dates.map(() => 61),
    temperature_2m_max: dates.map(() => 24),
    temperature_2m_min: dates.map(() => 12),
    precipitation_probability_max: dates.map(() => 80),
    wind_speed_10m_max: dates.map(() => 18),
  },
});

const response = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

const stop = (over: Partial<WeatherStopInput> = {}): WeatherStopInput => ({
  id: 's1',
  lat: 26.9124,
  lng: 75.7873,
  startDate: '2026-12-07',
  endDate: '2026-12-09',
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getWeatherForStops', () => {
  it('fetches once per unique coordinate and resolves each stop', async () => {
    const fetchMock = vi.fn(async () => response(payload(['2026-12-07', '2026-12-08', '2026-12-09'])));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWeatherForStops([
      stop({ id: 'a' }),
      stop({ id: 'b' }), // same coordinates
      stop({ id: 'c', lat: 27.1767, lng: 78.0081 }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.a.status).toBe('ok');
    expect(result.a.days).toHaveLength(3);
    expect(result.b.days).toEqual(result.a.days);
    expect(result.c.status).toBe('ok');
  });

  it('does not call the API for stops without coordinates', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWeatherForStops([stop({ id: 'a', lat: null, lng: null })]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.a.status).toBe('no-coordinates');
    expect(result.a.message).toBeTruthy();
  });

  it('maps 429 to rate-limited', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({}, 429)));
    const result = await getWeatherForStops([stop()]);
    expect(result.s1.status).toBe('rate-limited');
    expect(result.s1.days).toEqual([]);
  });

  it('maps a server error to unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({}, 500)));
    expect((await getWeatherForStops([stop()])).s1.status).toBe('unavailable');
  });

  it('maps invalid JSON to malformed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }) as unknown as Response),
    );
    expect((await getWeatherForStops([stop()])).s1.status).toBe('malformed');
  });

  it('maps an abort/timeout to timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        throw error;
      }),
    );
    expect((await getWeatherForStops([stop()])).s1.status).toBe('timeout');
  });

  it('maps a network failure to unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNRESET'); }));
    expect((await getWeatherForStops([stop()])).s1.status).toBe('unavailable');
  });

  it('does not call the API for dates beyond the forecast horizon', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWeatherForStops([
      stop({ startDate: '2030-01-01', endDate: '2030-01-03' }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.s1.status).toBe('beyond-horizon');
  });

  it('reports beyond-horizon when the API returns no day for the window', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(payload(['2026-12-01']))));
    const result = await getWeatherForStops([stop()]);
    expect(result.s1.status).toBe('beyond-horizon');
  });
});
