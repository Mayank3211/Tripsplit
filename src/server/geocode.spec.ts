import { afterEach, describe, expect, it, vi } from 'vitest';
import { geocodePlace } from '@/server/geocode';

const response = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

afterEach(() => vi.unstubAllGlobals());

describe('geocodePlace', () => {
  it('returns the first match with a readable label', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          results: [
            {
              name: 'Jaipur',
              latitude: 26.9124,
              longitude: 75.7873,
              admin1: 'Rajasthan',
              country: 'India',
            },
          ],
        }),
      ),
    );

    const result = await geocodePlace('  Jaipur ');
    expect(result).toEqual({
      status: 'ok',
      hit: { lat: 26.9124, lng: 75.7873, label: 'Jaipur, Rajasthan, India' },
    });
  });

  it('reports not-found for an empty result set or an empty query', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({})));
    expect(await geocodePlace('Atlantis')).toEqual({ status: 'not-found' });
    expect(await geocodePlace('   ')).toEqual({ status: 'not-found' });
  });

  it('maps 429 to rate-limited and other errors to unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({}, 429)));
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'rate-limited' });

    vi.stubGlobal('fetch', vi.fn(async () => response({}, 500)));
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'unavailable' });
  });

  it('maps invalid JSON and invalid shapes to malformed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new Error('x'); } }) as unknown as Response),
    );
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'malformed' });

    vi.stubGlobal('fetch', vi.fn(async () => response({ results: [{ name: 'X', latitude: 999, longitude: 0 }] })));
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'malformed' });
  });

  it('maps aborts to timeout and network errors to unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        throw error;
      }),
    );
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'timeout' });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNRESET'); }));
    expect(await geocodePlace('Jaipur')).toEqual({ status: 'unavailable' });
  });
});
