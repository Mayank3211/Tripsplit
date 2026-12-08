'use client';

import dynamic from 'next/dynamic';
import { MapPin, TriangleAlert } from 'lucide-react';
import { EmptyState, Skeleton } from '@/components/ui';
import { buildMapData, type MapStopInput } from '@/domain/route-map';
import type { MapStop } from './trip-map-inner';

/**
 * Leaflet touches `window`, so it is loaded client-side only. The wrapper
 * decides whether a map is worth loading at all: with no coordinates we show
 * an explanation instead of pulling ~150 kB of map code.
 */
const TripMapInner = dynamic(() => import('./trip-map-inner'), {
  ssr: false,
  loading: () => <Skeleton className="h-[280px] w-full sm:h-[360px]" />,
});

export function TripMap({
  stops,
  timezone,
}: {
  stops: MapStopInput[];
  timezone: string;
}) {
  const data = buildMapData(stops);

  if (data.points.length === 0) {
    return (
      <EmptyState
        icon={<MapPin className="h-7 w-7" />}
        title="No coordinates yet"
        description="Use “Locate stops” on the route below, or open a stop and add its latitude and longitude. Stops without coordinates stay in the itinerary list."
      />
    );
  }

  const mapStops: MapStop[] = [...stops]
    .sort((a, b) => a.position - b.position)
    .map((stop) => ({
      ...stop,
      arrivalAt: (stop as MapStop).arrivalAt ?? null,
      departureAt: (stop as MapStop).departureAt ?? null,
      notes: (stop as MapStop).notes ?? null,
      mode: (stop as MapStop).mode ?? null,
    }));

  return (
    <div className="space-y-2">
      <TripMapInner stops={mapStops} timezone={timezone} />

      {data.missing.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs leading-relaxed text-slate-400">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            {data.missing.length} stop{data.missing.length === 1 ? '' : 's'} without coordinates
            {' '}({data.missing.map((m) => m.name).join(', ')}) {data.missing.length === 1 ? 'is' : 'are'}{' '}
            not drawn. Add latitude and longitude from the stop editor.
          </span>
        </p>
      ) : null}

      {data.duplicateGroups.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-3 py-2 text-xs leading-relaxed text-amber-200/80">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {data.duplicateGroups.length} group
            {data.duplicateGroups.length === 1 ? '' : 's'} of stops share the same coordinates.
            That is fine for a single place, but double-check for a copy-paste mistake.
          </span>
        </p>
      ) : null}
    </div>
  );
}
