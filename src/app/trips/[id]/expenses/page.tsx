import { notFound } from 'next/navigation';
import { getSession } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { loadTrip } from '@/server/data';
import { ExpensesView } from './expenses-view';

export const dynamic = 'force-dynamic';

export default async function ExpensesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const supabase = await createClient();
  const { trip } = await loadTrip(supabase, id, session.userId);
  if (!trip) notFound();

  const members = trip.members.map((member) => ({
    id: member.id,
    name: member.displayName,
    type: member.memberType,
    joinedAt: member.joinedAt?.toISOString() ?? null,
    leftAt: member.leftAt?.toISOString() ?? null,
  }));

  const expenses = trip.expenses.map((expense) => ({
    id: expense.id,
    title: expense.title,
    amount: expense.amountPaise.toString(),
    category: expense.category,
    expenseAt: expense.expenseAt.toISOString(),
    paidBy: expense.paidBy,
    splitType: expense.splitType,
    isFixed: expense.isFixed,
    notes: expense.notes,
    version: expense.version,
    shares: expense.shares.map((share) => ({
      memberId: share.memberId,
      amount: share.sharePaise.toString(),
      reason: share.inclusionReason,
    })),
  }));

  return (
    <ExpensesView
      tripId={trip.trip.id}
      expenses={expenses}
      members={members}
      timezone={trip.trip.timezone}
      currency={trip.trip.currency}
      isAdmin={Boolean(trip.isAdmin)}
      closed={trip.trip.status === 'closed'}
      viewerId={trip.viewer?.id ?? null}
    />
  );
}
