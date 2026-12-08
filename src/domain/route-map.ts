/**
 * Map projection of a trip route.
 *
 * Pure: no Leaflet, no React. The UI turns these points into markers and a
 * polyline; stops without usable coordinates are reported separately so the
 * map can explain the gap instead of silently dropping a stop.
 */

export interface MapStopInput {
  id: string;
  name: string;
  position: number;
  lat: number | null;
  lng: number | null;
}

export interface MapPoint {
  id: string;
  name: string;
  position: number;
  lat: number;
  lng: number;
}

export interface MapBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface MapData {
  /** Stops with coordinates, in itinerary order. */
  points: MapPoint[];
  /** Stops that cannot be drawn, in itinerary order. */
  missing: MapStopInput[];
  /** Groups of stop ids that share coordinates (likely a typo). */
  duplicateGroups: string[][];
  bounds: MapBounds | null;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function hasValidCoordinates(
  stop: Pick<MapStopInput, 'lat' | 'lng'>,
): stop is Pick<MapStopInput, 'lat' | 'lng'> & { lat: number; lng: number } {
  if (!isFiniteNumber(stop.lat) || !isFiniteNumber(stop.lng)) return false;
  return (
    stop.lat >= -90 && stop.lat <= 90 && stop.lng >= -180 && stop.lng <= 180
  );
}

/** 4 decimal places ≈ 11 m, enough to detect duplicates without noise. */
function coordinateKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export function buildMapData(stops: MapStopInput[]): MapData {
  const ordered = [...stops].sort((a, b) => a.position - b.position);

  const points: MapPoint[] = [];
  const missing: MapStopInput[] = [];
  const groups = new Map<string, string[]>();

  for (const stop of ordered) {
    if (!hasValidCoordinates(stop)) {
      missing.push(stop);
      continue;
    }
    points.push({
      id: stop.id,
      name: stop.name,
      position: stop.position,
      lat: stop.lat,
      lng: stop.lng,
    });
    const key = coordinateKey(stop.lat, stop.lng);
    groups.set(key, [...(groups.get(key) ?? []), stop.id]);
  }

  const duplicateGroups = [...groups.values()].filter((ids) => ids.length > 1);

  let bounds: MapBounds | null = null;
  for (const point of points) {
    bounds = bounds
      ? {
          minLat: Math.min(bounds.minLat, point.lat),
          maxLat: Math.max(bounds.maxLat, point.lat),
          minLng: Math.min(bounds.minLng, point.lng),
          maxLng: Math.max(bounds.maxLng, point.lng),
        }
      : { minLat: point.lat, maxLat: point.lat, minLng: point.lng, maxLng: point.lng };
  }

  return { points, missing, duplicateGroups, bounds };
}

/** Polyline positions in itinerary order (Leaflet wants [lat, lng]). */
export function polylinePositions(points: MapPoint[]): [number, number][] {
  return points.map((point) => [point.lat, point.lng]);
}
