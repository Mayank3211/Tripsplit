'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { formatDateTime } from '@/lib/format';
import type { MapBounds, MapStopInput } from '@/domain/route-map';

export interface MapStop extends MapStopInput {
  arrivalAt: string | null;
  departureAt: string | null;
  notes: string | null;
  mode: string | null;
}

const MODE_LABEL: Record<string, string> = {
  car: 'Car',
  bus: 'Bus',
  train: 'Train',
  flight: 'Flight',
  bike: 'Bike',
  walking: 'Walk',
};

function markerIcon(index: number, isEndpoint: boolean): L.DivIcon {
  // Inline styles: Tailwind cannot be relied on inside Leaflet-generated HTML.
  const background = isEndpoint ? '#10b981' : '#0f172a';
  const color = isEndpoint ? '#052e1b' : '#e2e8f0';
  const border = isEndpoint ? '#6ee7b7' : 'rgba(255,255,255,0.35)';
  return L.divIcon({
    className: '',
    html: `<span style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${background};color:${color};border:2px solid ${border};font:600 12px/1 ui-sans-serif,system-ui;box-shadow:0 2px 10px rgba(0,0,0,.45)">${index + 1}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -16],
  });
}

function FitBounds({ bounds }: { bounds: MapBounds | null }) {
  const map = useMap();

  useEffect(() => {
    if (!bounds) return;
    const corner: [[number, number], [number, number]] = [
      [bounds.minLat, bounds.minLng],
      [bounds.maxLat, bounds.maxLng],
    ];
    // A single point or a degenerate span needs a fixed zoom, otherwise
    // fitBounds zooms to the maximum.
    if (bounds.minLat === bounds.maxLat && bounds.minLng === bounds.maxLng) {
      map.setView(corner[0], 11);
    } else {
      map.fitBounds(corner, { padding: [36, 36], maxZoom: 13 });
    }
  }, [bounds, map]);

  return null;
}

export default function TripMapInner({
  stops,
  timezone,
}: {
  stops: MapStop[];
  timezone: string;
}) {
  const ordered = useMemo(() => [...stops].sort((a, b) => a.position - b.position), [stops]);
  const points = ordered.filter(
    (s): s is MapStop & { lat: number; lng: number } =>
      typeof s.lat === 'number' && typeof s.lng === 'number',
  );

  const bounds = useMemo<MapBounds | null>(() => {
    if (points.length === 0) return null;
    return {
      minLat: Math.min(...points.map((p) => p.lat)),
      maxLat: Math.max(...points.map((p) => p.lat)),
      minLng: Math.min(...points.map((p) => p.lng)),
      maxLng: Math.max(...points.map((p) => p.lng)),
    };
  }, [points]);

  const positions = points.map((p) => [p.lat, p.lng] as [number, number]);
  const center = bounds
    ? ([(bounds.minLat + bounds.maxLat) / 2, (bounds.minLng + bounds.maxLng) / 2] as [number, number])
    : ([20.59, 78.96] as [number, number]);

  return (
    <div className="h-[280px] w-full overflow-hidden rounded-2xl border border-white/10 sm:h-[360px]">
      <MapContainer
        center={center}
        zoom={5}
        scrollWheelZoom={false}
        className="h-full w-full"
        attributionControl
      >
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        />
        <FitBounds bounds={bounds} />

        {points.length > 1 ? (
          <Polyline
            positions={positions}
            pathOptions={{ color: '#34d399', weight: 3, opacity: 0.85, dashArray: '6 6' }}
          />
        ) : null}

        {points.map((stop, index) => (
          <Marker
            key={stop.id}
            position={[stop.lat, stop.lng]}
            icon={markerIcon(
              ordered.findIndex((s) => s.id === stop.id),
              index === 0 || index === points.length - 1,
            )}
          >
            <Popup>
              <div style={{ minWidth: 160, color: '#0f172a' }}>
                <strong>
                  {index + 1}. {stop.name}
                </strong>
                {stop.arrivalAt ? (
                  <div>Arrive {formatDateTime(stop.arrivalAt, timezone)}</div>
                ) : null}
                {stop.departureAt ? (
                  <div>Leave {formatDateTime(stop.departureAt, timezone)}</div>
                ) : null}
                {stop.mode ? <div>Leg: {MODE_LABEL[stop.mode] ?? stop.mode}</div> : null}
                {stop.notes ? <div style={{ marginTop: 4 }}>{stop.notes}</div> : null}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
