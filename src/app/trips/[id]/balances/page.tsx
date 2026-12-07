import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loadTrip } from '@/server/data';
import { getSession } from '@/server/session';
import { BalancesView } from './balances-view';

export const dynamic = 'force-dynamic';

export default async function BalancesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const supabase = await createClient();
  const { trip } = await loadTrip(supabase, id, session.userId);
  if (!trip) notFound();

  const nameOf = (memberId: string) =>
    trip.members.find((m) => m.id === memberId)?.displayName ?? 'Unknown';

  return (
    <BalancesView
      tripId={trip.trip.id}
      currency={trip.trip.currency}
      timezone={trip.trip.timezone}
      closed={trip.trip.status === 'closed'}
      viewerId={trip.viewer?.id ?? null}
      balances={trip.balances.map((balance) => ({
        memberId: balance.memberId,
        name: nameOf(balance.memberId),
        paid: balance.paidPaise.toString(),
        consumed: balance.consumedPaise.toString(),
        net: balance.netPaise.toString(),
      }))}
      transfers={trip.plan.transfers}
      algorithm={trip.plan.algorithm}
      optimal={trip.plan.optimal}
      nonZeroMembers={trip.plan.nonZeroMembers}
      reason={trip.plan.reason}
      payments={trip.payments.map((payment) => ({
        id: payment.id,
        fromName: nameOf(payment.fromMember),
        toName: nameOf(payment.toMember),
        amount: payment.amountPaise.toString(),
        paidAt: payment.paidAt.toISOString(),
      }))}
      members={trip.members.map((member) => ({ id: member.id, name: member.displayName }))}
    />
  );
}
