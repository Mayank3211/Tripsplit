import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CalendarDays } from 'lucide-react';
import { Badge } from '@/components/ui';
import { IdentitySwitcher } from '@/components/identity-switcher';
import { JoinCodeChip } from '@/components/join-code-chip';
import { TripTabs } from '@/components/trip-tabs';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { loadTrip } from '@/server/data';
import { getSession } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function TripLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSession();
  if (session.configured && !session.userId) {
    redirect(`/login?next=/trips/${id}`);
  }

  const supabase = await createClient();
  const { trip, error } = await loadTrip(supabase, id, session.userId);
  if (!trip) {
    if (error === 'NOT_FOUND') notFound();
    return (
      <div className="mx-auto max-w-md px-5 py-20 text-center">
        <p className="text-sm text-slate-400">You cannot open this trip.</p>
        <Link href="/trips" className="mt-3 inline-block text-emerald-300 hover:underline">
          Back to your trips
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-16 sm:px-8">
      <header className="pt-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/trips"
            className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" /> Trips
          </Link>
          <IdentitySwitcher currentUserId={session.userId} currentName={session.displayName} />
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold tracking-tight text-white sm:text-2xl">
                {trip.trip.name}
              </h1>
              {trip.trip.status === 'closed' ? (
                <Badge variant="danger">closed</Badge>
              ) : trip.viewer?.leftAt ? (
                <Badge variant="warning">you left</Badge>
              ) : null}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-400">
              <span className="flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5" />
                {formatDate(trip.trip.start_date, trip.trip.timezone)} –{' '}
                {formatDate(trip.trip.end_date, trip.trip.timezone)}
              </span>
              <span className="text-slate-600">·</span>
              <span>{trip.trip.timezone}</span>
              <span className="text-slate-600">·</span>
              <span>
                {trip.members.length} {trip.members.length === 1 ? 'member' : 'members'}
              </span>
            </p>
          </div>
          <JoinCodeChip
            code={trip.trip.join_code}
            tripId={trip.trip.id}
            isAdmin={Boolean(trip.isAdmin)}
          />
        </div>

        {trip.trip.status === 'closed' ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This trip is closed. Everything stays readable, but routes, expenses and members are
              read-only until an admin reopens it.
            </span>
          </div>
        ) : null}
      </header>

      <div className="mt-4">
        <TripTabs tripId={trip.trip.id} />
      </div>

      <main className="mt-5">{children}</main>
    </div>
  );
}
