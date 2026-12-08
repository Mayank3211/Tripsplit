import { describe, expect, it } from 'vitest';
import { buildMapData, hasValidCoordinates, polylinePositions } from '@/domain/route-map';

const stop = (over: Partial<Parameters<typeof buildMapData>[0][number]> = {}) => ({
  id: 's1',
  name: 'Delhi',
  position: 0,
  lat: 28.6139,
  lng: 77.209,
  ...over,
});

describe('buildMapData', () => {
  it('keeps itinerary order regardless of input order', () => {
    const data = buildMapData([
      stop({ id: 'c', name: 'C', position: 2, lat: 26.9, lng: 75.8 }),
      stop({ id: 'a', name: 'A', position: 0 }),
      stop({ id: 'b', name: 'B', position: 1, lat: 27.1, lng: 76.2 }),
    ]);
    expect(data.points.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(polylinePositions(data.points)).toEqual([
      [28.6139, 77.209],
      [27.1, 76.2],
      [26.9, 75.8],
    ]);
  });

  it('reports stops without coordinates instead of dropping them silently', () => {
    const data = buildMapData([
      stop({ id: 'a', position: 0 }),
      stop({ id: 'b', position: 1, lat: null, lng: null }),
      stop({ id: 'c', position: 2, lat: null, lng: 77 }),
    ]);
    expect(data.points).toHaveLength(1);
    expect(data.missing.map((m) => m.id)).toEqual(['b', 'c']);
  });

  it('rejects out-of-range and non-finite coordinates', () => {
    expect(hasValidCoordinates({ lat: 91, lng: 0 })).toBe(false);
    expect(hasValidCoordinates({ lat: 0, lng: -181 })).toBe(false);
    expect(hasValidCoordinates({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(hasValidCoordinates({ lat: 0, lng: Infinity })).toBe(false);
    expect(hasValidCoordinates({ lat: -90, lng: 180 })).toBe(true);
  });

  it('flags stops that share coordinates (likely a copy-paste)', () => {
    const data = buildMapData([
      stop({ id: 'a', position: 0 }),
      stop({ id: 'b', position: 1 }),
      stop({ id: 'c', position: 2, lat: 26.9, lng: 75.8 }),
    ]);
    expect(data.duplicateGroups).toEqual([['a', 'b']]);
  });

  it('computes bounds and handles an empty route', () => {
    const data = buildMapData([
      stop({ id: 'a', position: 0, lat: 28, lng: 77 }),
      stop({ id: 'b', position: 1, lat: 26, lng: 75 }),
    ]);
    expect(data.bounds).toEqual({ minLat: 26, maxLat: 28, minLng: 75, maxLng: 77 });

    const empty = buildMapData([]);
    expect(empty).toEqual({ points: [], missing: [], duplicateGroups: [], bounds: null });
  });
});
