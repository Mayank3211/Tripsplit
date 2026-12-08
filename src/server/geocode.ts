import { z } from 'zod';

/**
 * Free place lookup via Open-Meteo's geocoding API (no key).
 * Server-side only; results are cached for a day.
 */

const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const TIMEOUT_MS = 5000;

export type GeocodeStatus =
  | 'ok'
  | 'not-found'
  | 'timeout'
  | 'rate-limited'
  | 'unavailable'
  | 'malformed';

export interface GeocodeHit {
  lat: number;
  lng: number;
  /** Human readable "Jaipur, Rajasthan, India". */
  label: string;
}

export type GeocodeResult =
  | { status: 'ok'; hit: GeocodeHit }
  | { status: Exclude<GeocodeStatus, 'ok'> };

const responseSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        admin1: z.string().optional(),
      }),
    )
    .optional(),
});

export async function geocodePlace(name: string): Promise<GeocodeResult> {
  const query = name.trim();
  if (!query) return { status: 'not-found' };

  const url =
    `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;

  try {
    const response = await fetch(url, {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (response.status === 429) return { status: 'rate-limited' };
    if (!response.ok) return { status: 'unavailable' };

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { status: 'malformed' };
    }

    const parsed = responseSchema.safeParse(payload);
    if (!parsed.success) return { status: 'malformed' };

    const first = parsed.data.results?.[0];
    if (!first) return { status: 'not-found' };

    if (first.latitude < -90 || first.latitude > 90 || first.longitude < -180 || first.longitude > 180) {
      return { status: 'malformed' };
    }

    return {
      status: 'ok',
      hit: {
        lat: first.latitude,
        lng: first.longitude,
        label: [first.name, first.admin1, first.country].filter(Boolean).join(', '),
      },
    };
  } catch (error) {
    const name = (error as { name?: string })?.name;
    return { status: name === 'AbortError' || name === 'TimeoutError' ? 'timeout' : 'unavailable' };
  }
}
