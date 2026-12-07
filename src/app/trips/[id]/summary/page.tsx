import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { buildSummary } from '@/domain/analytics';
import { loadTrip } from '@/server/data';
import { getSession } from '@/server/session';
import { SummaryView } from './summary-view';

export const dynamic = 'force-dynamic';

export default async function SummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const supabase = await createClient();
  const { trip } = await loadTrip(supabase, id, session.userId);
  if (!trip) notFound();

  const summary = buildSummary({
    members: trip.members,
    expenses: trip.expenses,
    payments: trip.payments,
    timezone: trip.trip.timezone,
  });

  const nameOf = (memberId: string) =>
    trip.members.find((m) => m.id === memberId)?.displayName ?? 'Unknown';

  return (
    <SummaryView
      tripId={trip.trip.id}
      currency={trip.trip.currency}
      total={summary.totalPaise.toString()}
      expenseCount={summary.expenseCount}
      memberCount={trip.members.filter((m) => m.memberType === 'user').length}
      categories={summary.categories.map((c) => ({
        category: c.category,
        total: c.totalPaise.toString(),
        count: c.count,
      }))}
      days={summary.days.map((d) => ({
        localDate: d.localDate,
        total: d.totalPaise.toString(),
        count: d.count,
      }))}
      people={summary.balances.map((balance) => ({
        id: balance.memberId,
        name: nameOf(balance.memberId),
        paid: balance.paidPaise.toString(),
        consumed: balance.consumedPaise.toString(),
        net: balance.netPaise.toString(),
      }))}
      transfers={summary.settlement.transfers.length}
      algorithm={summary.settlement.algorithm}
    />
  );
}
