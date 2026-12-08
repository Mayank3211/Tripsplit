import { describe, expect, it } from 'vitest';
import {
  describeWeatherCode,
  forecastForWindow,
  parseOpenMeteo,
  weatherForStop,
} from '@/domain/weather';

const payload = {
  latitude: 26.9,
  longitude: 75.8,
  timezone: 'Asia/Kolkata',
  daily: {
    time: ['2026-12-07', '2026-12-08', '2026-12-09'],
    weather_code: [0, 61, 3],
    temperature_2m_max: [28.4, 24.1, 22.0],
    temperature_2m_min: [13.2, 12.0, 11.5],
    precipitation_probability_max: [0, 80, 20],
    wind_speed_10m_max: [8.1, 18.4, 12.0],
  },
};

describe('describeWeatherCode', () => {
  it('maps WMO groups', () => {
    expect(describeWeatherCode(0)).toEqual({ label: 'Clear sky', icon: 'sun' });
    expect(describeWeatherCode(2).icon).toBe('cloud-sun');
    expect(describeWeatherCode(45).icon).toBe('fog');
    expect(describeWeatherCode(53).icon).toBe('drizzle');
    expect(describeWeatherCode(65).icon).toBe('rain');
    expect(describeWeatherCode(73).icon).toBe('snow');
    expect(describeWeatherCode(81).icon).toBe('rain');
    expect(describeWeatherCode(96).icon).toBe('storm');
    expect(describeWeatherCode(1234).icon).toBe('cloud');
  });
});

describe('parseOpenMeteo', () => {
  it('parses a normal payload', () => {
    const result = parseOpenMeteo(payload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.days).toHaveLength(3);
      expect(result.days[1]).toEqual({
        date: '2026-12-08',
        weatherCode: 61,
        tempMaxC: 24.1,
        tempMinC: 12,
        precipitationProbability: 80,
        windSpeedKmh: 18.4,
      });
    }
  });

  it('treats missing fields as unknown, never as zero', () => {
    const result = parseOpenMeteo({
      daily: { time: ['2026-12-08'], weather_code: [2] },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.days[0].tempMaxC).toBeNull();
      expect(result.days[0].precipitationProbability).toBeNull();
      expect(result.days[0].windSpeedKmh).toBeNull();
    }
  });

  it('keeps negative temperatures', () => {
    const result = parseOpenMeteo({
      daily: { time: ['2026-12-08'], temperature_2m_max: [-2.5], temperature_2m_min: [-11] },
    });
    expect(result.ok && result.days[0].tempMaxC).toBe(-2.5);
    expect(result.ok && result.days[0].tempMinC).toBe(-11);
  });

  it('reports an API error payload', () => {
    const result = parseOpenMeteo({ error: true, reason: 'Latitude must be in range' });
    expect(result).toEqual({
      ok: false,
      status: 'unavailable',
      message: 'Latitude must be in range',
    });
  });

  it('reports a malformed payload', () => {
    expect(parseOpenMeteo('not json')).toMatchObject({ ok: false, status: 'malformed' });
    expect(parseOpenMeteo({ daily: { time: 'nope' } })).toMatchObject({
      ok: false,
      status: 'malformed',
    });
  });

  it('reports an empty horizon instead of fabricating days', () => {
    expect(parseOpenMeteo({ daily: { time: [] } })).toMatchObject({
      ok: false,
      status: 'beyond-horizon',
    });
    expect(parseOpenMeteo({})).toMatchObject({ ok: false, status: 'beyond-horizon' });
  });
});

describe('forecastForWindow', () => {
  it('keeps only days inside the window, inclusive', () => {
    const days = [
      { date: '2026-12-06', weatherCode: 0, tempMaxC: null, tempMinC: null, precipitationProbability: null, windSpeedKmh: null },
      { date: '2026-12-07', weatherCode: 0, tempMaxC: null, tempMinC: null, precipitationProbability: null, windSpeedKmh: null },
      { date: '2026-12-08', weatherCode: 0, tempMaxC: null, tempMinC: null, precipitationProbability: null, windSpeedKmh: null },
      { date: '2026-12-09', weatherCode: 0, tempMaxC: null, tempMinC: null, precipitationProbability: null, windSpeedKmh: null },
    ];
    expect(forecastForWindow(days, '2026-12-07', '2026-12-08').map((d) => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
    ]);
  });

  it('handles a reversed window', () => {
    expect(forecastForWindow([], '2026-12-09', '2026-12-07')).toEqual([]);
  });
});

describe('weatherForStop', () => {
  const days = [
    { date: '2026-12-07', weatherCode: 0, tempMaxC: 28, tempMinC: 13, precipitationProbability: 0, windSpeedKmh: 8 },
    { date: '2026-12-08', weatherCode: 61, tempMaxC: 24, tempMinC: 12, precipitationProbability: 80, windSpeedKmh: 18 },
  ];

  it('returns the days of the stop window', () => {
    const result = weatherForStop({
      days,
      failure: null,
      startDate: '2026-12-08',
      endDate: '2026-12-08',
    });
    expect(result.status).toBe('ok');
    expect(result.days).toHaveLength(1);
    expect(result.days[0].weatherCode).toBe(61);
  });

  it('says beyond-horizon when the API has no day for the window', () => {
    const result = weatherForStop({
      days,
      failure: null,
      startDate: '2026-12-20',
      endDate: '2026-12-21',
    });
    expect(result.status).toBe('beyond-horizon');
    expect(result.days).toEqual([]);
    expect(result.message).toBeTruthy();
  });

  it('passes failures through with a message', () => {
    for (const failure of ['timeout', 'rate-limited', 'unavailable', 'malformed', 'no-coordinates'] as const) {
      const result = weatherForStop({ days: null, failure, startDate: '2026-12-08', endDate: '2026-12-08' });
      expect(result.status).toBe(failure);
      expect(result.message).toBeTruthy();
    }
  });
});
