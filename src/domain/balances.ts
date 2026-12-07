import type { Balance, Expense, Member, Paise, SettlementPayment } from './types';

/**
 * Live balances.
 *
 *   net = paid − consumed + paidToOthers − receivedFromOthers
 *
 * Settlement payments are transfers, NOT spend: they never affect trip totals.
 * The invariant `Σ net = 0` always holds.
 */
export function computeBalances(
  members: Member[],
  expenses: Expense[],
  payments: SettlementPayment[] = [],
): Balance[] {
  const paid = new Map<string, Paise>();
  const consumed = new Map<string, Paise>();

  for (const member of members) {
    paid.set(member.id, 0n);
    consumed.set(member.id, 0n);
  }

  for (const expense of expenses) {
    paid.set(expense.paidBy, (paid.get(expense.paidBy) ?? 0n) + expense.amountPaise);
    for (const share of expense.shares) {
      consumed.set(share.memberId, (consumed.get(share.memberId) ?? 0n) + share.sharePaise);
    }
  }

  for (const payment of payments) {
    // Paying someone back reduces what you owe / increases what you are owed.
    paid.set(payment.fromMember, (paid.get(payment.fromMember) ?? 0n) + payment.amountPaise);
    paid.set(payment.toMember, (paid.get(payment.toMember) ?? 0n) - payment.amountPaise);
  }

  return members
    .map((member) => {
      const paidPaise = paid.get(member.id) ?? 0n;
      const consumedPaise = consumed.get(member.id) ?? 0n;
      return {
        memberId: member.id,
        paidPaise,
        consumedPaise,
        netPaise: paidPaise - consumedPaise,
      };
    })
    .sort((a, b) => a.memberId.localeCompare(b.memberId));
}

/** Total spend — settlement payments deliberately excluded. */
export function totalSpend(expenses: Expense[]): Paise {
  return expenses.reduce((sum, e) => sum + e.amountPaise, 0n);
}
