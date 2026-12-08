import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, ReceiptText } from 'lucide-react';
import { Card } from '@/components/ui';
import { TripMap } from '@/components/trip-map';
import { formatInTimeZone } from 'date-fns-tz';
import { formatPaise } from '@/domain/money';
import { totalSpend } from '@/domain/balances';
import { loadTripForRequest } from '@/server/data';
import { getSession } from '@/server/session';
import { getWeatherForStops } from '@/server/weather';
import { RouteBoard } from './route-board';

export const dynamic = 'force-dynamic';

export default async function RoutePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const { trip } = await loadTripForRequest(id, session.userId);
  if (!trip) notFound();

  const timezone = trip.trip.timezone;
  const localDate = (iso: string | null, fallback: string) =>
    iso ? formatInTimeZone(new Date(iso), timezone, 'yyyy-MM-dd') : fallback;

  const weather = trip.viewer
    ? await getWeatherForStops(
        trip.stops.map((stop) => {
          const startDate = localDate(stop.arrival_at, trip.trip.start_date);
          return {
            id: stop.id,
            lat: stop.lat,
            lng: stop.lng,
            startDate,
            endDate: localDate(stop.departure_at ?? stop.arrival_at, startDate),
          };
        }),
      )
    : {};

  const spend = totalSpend(trip.expenses);
  const mine = trip.balances.find((b) => b.memberId === trip.viewer?.id);
  const net = mine?.netPaise ?? 0n;

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <div className="grid grid-cols-2 divide-x divide-white/10 sm:grid-cols-3">
          <div className="p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">Total spent</p>
            <p className="mt-1 text-xl font-semibold tracking-tight text-white">
              {formatPaise(spend, trip.trip.currency)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {trip.expenses.length} expense{trip.expenses.length === 1 ? '' : 's'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">Your balance</p>
            <p
              className={
                net === 0n
                  ? 'mt-1 text-xl font-semibold tracking-tight text-slate-200'
                  : net > 0n
                    ? 'mt-1 text-xl font-semibold tracking-tight text-emerald-300'
                    : 'mt-1 text-xl font-semibold tracking-tight text-rose-300'
              }
            >
              {net === 0n ? 'Settled' : `${net > 0n ? '+' : '-'}${formatPaise(net < 0n ? -net : net, trip.trip.currency)}`}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {net > 0n ? 'you are owed' : net < 0n ? 'you owe' : 'nothing to settle'}
            </p>
          </div>
          <div className="col-span-2 border-t border-white/10 p-4 sm:col-span-1 sm:border-t-0">
            <p className="text-xs uppercase tracking-wide text-slate-500">To settle up</p>
            <p className="mt-1 text-xl font-semibold tracking-tight text-white">
              {trip.transfers.length}
            </p>
            <Link
              href={`/trips/${trip.trip.id}/balances`}
              className="mt-0.5 inline-flex items-center gap-1 text-xs text-emerald-300 hover:underline"
            >
              view plan <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </Card>

      <TripMap
        timezone={trip.trip.timezone}
        stops={trip.stops.map((stop) => ({
          id: stop.id,
          name: stop.name,
          position: stop.position,
          lat: stop.lat,
          lng: stop.lng,
          arrivalAt: stop.arrival_at,
          departureAt: stop.departure_at,
          notes: stop.notes,
          mode: stop.mode_from_prev,
        }))}
      />

      <RouteBoard
        tripId={trip.trip.id}
        stops={trip.stops}
        timezone={trip.trip.timezone}
        canEdit={Boolean(trip.viewer) && !trip.viewer?.leftAt}
        closed={trip.trip.status === 'closed'}
        weather={weather}
      />

      <Link
        href={`/trips/${trip.trip.id}/expenses`}
        className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-slate-300 transition hover:bg-white/[0.07]"
      >
        <span className="flex items-center gap-2">
          <ReceiptText className="h-4 w-4 text-emerald-300" />
          Add or review expenses
        </span>
        <ArrowRight className="h-4 w-4 text-slate-500" />
      </Link>
    </div>
  );
}
