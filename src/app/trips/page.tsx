import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, CalendarDays, MapPin, Plus, Route, Users } from 'lucide-react';
import { Badge, Button, Card, EmptyState } from '@/components/ui';
import { IdentitySwitcher } from '@/components/identity-switcher';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { getSession } from '@/server/session';
import type { TripRow } from '@/server/types';
import { SeedDemoButton } from './seed-demo';

export const dynamic = 'force-dynamic';

export default async function TripsPage() {
  const session = await getSession();
  if (session.configured && !session.userId) {
    redirect('/login?next=/trips');
  }

  let trips: TripRow[] = [];
  let memberCounts = new Map<string, number>();

  if (session.configured) {
    const supabase = await createClient();
    const { data } = await supabase
      .from('v_trip_overview')
      .select('*')
      .order('updated_at', { ascending: false });
    trips = (data ?? []) as TripRow[];

    if (trips.length > 0) {
      const { data: members } = await supabase
        .from('trip_members')
        .select('trip_id')
        .in(
          'trip_id',
          trips.map((t) => t.id),
        );
      memberCounts = new Map();
      for (const row of (members ?? []) as { trip_id: string }[]) {
        memberCounts.set(row.trip_id, (memberCounts.get(row.trip_id) ?? 0) + 1);
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-6 sm:px-8">
      <header className="flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-emerald-950">
            ₹
          </span>
          <span className="text-lg font-semibold tracking-tight">TripSplit</span>
        </Link>
        <IdentitySwitcher
          currentUserId={session.userId}
          currentName={session.displayName}
          canSwitch={session.isAnonymous}
        />
      </header>

      <div className="mt-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your trips</h1>
          <p className="mt-1 text-sm text-slate-400">
            {trips.length === 0
              ? 'Start a trip or join one with a code.'
              : `${trips.length} trip${trips.length === 1 ? '' : 's'} you are part of.`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/join">Join</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/trips/new">
              <Plus className="h-4 w-4" /> New trip
            </Link>
          </Button>
        </div>
      </div>

      <div className="mt-6 space-y-3">
        {trips.map((trip) => (
          <Link key={trip.id} href={`/trips/${trip.id}`} className="block">
            <Card className="group p-5 transition hover:border-emerald-400/30 hover:bg-white/[0.06]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-white">{trip.name}</h2>
                    {trip.status === 'closed' ? (
                      <Badge variant="danger">closed</Badge>
                    ) : (
                      <Badge variant="muted">active</Badge>
                    )}
                  </div>
                  <p className="mt-1.5 flex items-center gap-1.5 text-sm text-slate-300">
                    <MapPin className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="truncate">
                      {trip.origin_name ?? '—'} <span className="text-slate-500">→</span>{' '}
                      {trip.destination_name ?? '—'}
                    </span>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {formatDate(trip.start_date, trip.timezone)} –{' '}
                      {formatDate(trip.end_date, trip.timezone)}
                    </span>
                    <span className="flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {memberCounts.get(trip.id) ?? 0}
                    </span>
                    <span className="flex items-center gap-1">
                      <Route className="h-3.5 w-3.5" />
                      {trip.stop_count} stops
                    </span>
                  </div>
                </div>
                <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-emerald-300" />
              </div>
            </Card>
          </Link>
        ))}

        {session.configured && trips.length === 0 ? (
          <EmptyState
            icon={<Route className="h-7 w-7" />}
            title="No trips yet"
            description="Create your first route, or seed the Rajasthan demo to see splitting, placeholders and settlements in action."
            action={
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Button asChild>
                  <Link href="/trips/new">Plan a trip</Link>
                </Button>
                <SeedDemoButton />
              </div>
            }
          />
        ) : null}
      </div>

      {trips.length > 0 ? (
        <div className="mt-6 flex items-center justify-between rounded-2xl border border-dashed border-white/10 px-4 py-3">
          <div>
            <p className="text-sm font-medium text-slate-200">Want the guided tour?</p>
            <p className="text-xs text-slate-500">Seed the Rajasthan demo — idempotent, built via real RPCs.</p>
          </div>
          <SeedDemoButton size="sm" label="Seed demo" />
        </div>
      ) : null}
    </div>
  );
}
