import { cache } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { paiseFromString } from '@/domain/money';
import type {
  Expense,
  Member,
  SettlementPayment,
  Share,
  Transfer,
} from '@/domain/types';
import { computeBalances } from '@/domain/balances';
import { simplifyDebts } from '@/domain/settlement';
import type {
  ExpenseRow,
  MemberRow,
  PaymentRow,
  ShareRow,
  StopRow,
  TripRow,
} from './types';

export interface TripBundle {
  trip: TripRow;
  members: Member[];
  memberRows: MemberRow[];
  stops: StopRow[];
  expenses: Expense[];
  payments: SettlementPayment[];
  viewer: Member | null;
  isAdmin: boolean;
  balances: ReturnType<typeof computeBalances>;
  plan: ReturnType<typeof simplifyDebts>;
  transfers: Transfer[];
}

function toMember(row: MemberRow): Member {
  return {
    id: row.id,
    displayName: row.display_name,
    memberType: row.member_type,
    role: row.role,
    joinedAt: row.joined_at ? new Date(row.joined_at) : null,
    leftAt: row.left_at ? new Date(row.left_at) : null,
  };
}

function toExpense(row: ExpenseRow, shares: ShareRow[]): Expense {
  return {
    id: row.id,
    title: row.title,
    amountPaise: paiseFromString(row.amount_paise_text),
    category: row.category,
    expenseAt: new Date(row.expense_at),
    paidBy: row.paid_by,
    splitType: row.split_type,
    isFixed: row.is_fixed,
    notes: row.notes,
    version: row.version,
    shares: shares.map(
      (s): Share => ({
        memberId: s.member_id,
        sharePaise: paiseFromString(s.share_paise_text),
        inclusionReason: s.inclusion_reason,
        memberJoinedAt: s.member_joined_at ? new Date(s.member_joined_at) : null,
        memberLeftAt: s.member_left_at ? new Date(s.member_left_at) : null,
      }),
    ),
  };
}

export async function loadTrip(
  supabase: SupabaseClient,
  tripId: string,
  userId: string | null,
): Promise<{ trip: TripBundle | null; error: string | null }> {
  const { data: trip, error: tripError } = await supabase
    .from('v_trip_overview')
    .select('*')
    .eq('id', tripId)
    .maybeSingle<TripRow>();

  if (tripError) return { trip: null, error: tripError.message };
  if (!trip) return { trip: null, error: 'NOT_FOUND' };

  const [membersResult, stopsResult, expensesResult, sharesResult, paymentsResult] =
    await Promise.all([
      supabase
        .from('trip_members')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: true }),
      supabase.from('stops').select('*').eq('trip_id', tripId).order('position', { ascending: true }),
      supabase
        .from('v_expenses')
        .select('*')
        .eq('trip_id', tripId)
        .order('expense_at', { ascending: false }),
      supabase.from('v_expense_shares').select('*').eq('trip_id', tripId),
      supabase
        .from('v_settlement_payments')
        .select('*')
        .eq('trip_id', tripId)
        .order('paid_at', { ascending: false }),
    ]);

  const firstError =
    membersResult.error ??
    stopsResult.error ??
    expensesResult.error ??
    sharesResult.error ??
    paymentsResult.error;
  if (firstError) return { trip: null, error: firstError.message };

  const memberRows = (membersResult.data ?? []) as MemberRow[];
  const members = memberRows.map(toMember);

  const sharesByExpense = new Map<string, ShareRow[]>();
  for (const share of (sharesResult.data ?? []) as ShareRow[]) {
    const list = sharesByExpense.get(share.expense_id) ?? [];
    list.push(share);
    sharesByExpense.set(share.expense_id, list);
  }

  const expenses = ((expensesResult.data ?? []) as ExpenseRow[]).map((row) =>
    toExpense(row, sharesByExpense.get(row.id) ?? []),
  );

  const payments = ((paymentsResult.data ?? []) as PaymentRow[]).map(
    (row): SettlementPayment => ({
      id: row.id,
      fromMember: row.from_member,
      toMember: row.to_member,
      amountPaise: paiseFromString(row.amount_paise_text),
      paidAt: new Date(row.paid_at),
    }),
  );

  const viewer = members.find((m) => memberRows.find((r) => r.id === m.id)?.user_id === userId) ?? null;
  const balances = computeBalances(members, expenses, payments);
  const plan = simplifyDebts(
    balances.map((b) => ({ memberId: b.memberId, netPaise: b.netPaise })),
  );

  return {
    trip: {
      trip,
      members,
      memberRows,
      stops: (stopsResult.data ?? []) as StopRow[],
      expenses,
      payments,
      viewer,
      isAdmin: viewer?.role === 'admin',
      balances,
      plan,
      transfers: plan.transfers,
    },
    error: null,
  };
}

export function memberName(members: Member[], id: string): string {
  return members.find((m) => m.id === id)?.displayName ?? 'Unknown';
}

/**
 * Request-scoped loader: the trip layout and the active tab both need the
 * same bundle, and React `cache` makes them share one set of queries.
 */
export const loadTripForRequest = cache(async (tripId: string, userId: string | null) => {
  const supabase = await createClient();
  return loadTrip(supabase, tripId, userId);
});
