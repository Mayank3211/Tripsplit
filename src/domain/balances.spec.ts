import { describe, expect, it } from 'vitest';
import { computeBalances, totalSpend } from '@/domain/balances';
import { buildSummary } from '@/domain/analytics';
import type { Expense, Member, SettlementPayment } from '@/domain/types';

const members: Member[] = [
  { id: 'aman', displayName: 'Aman', memberType: 'user', role: 'admin', joinedAt: new Date('2026-12-01T00:00:00Z'), leftAt: null },
  { id: 'riya', displayName: 'Riya', memberType: 'user', role: 'member', joinedAt: new Date('2026-12-01T00:00:00Z'), leftAt: null },
  { id: 'karan', displayName: 'Karan', memberType: 'user', role: 'member', joinedAt: new Date('2026-12-01T00:00:00Z'), leftAt: null },
];

const expense = (over: Partial<Expense> & Pick<Expense, 'id' | 'amountPaise' | 'paidBy'>): Expense => ({
  title: over.id,
  category: 'food',
  expenseAt: new Date('2026-12-02T12:00:00Z'),
  splitType: 'equal',
  isFixed: false,
  notes: null,
  version: 1,
  shares: [],
  ...over,
});

describe('computeBalances', () => {
  it('does not count the payer’s own share as owed to themselves', () => {
    const expenses: Expense[] = [
      expense({
        id: 'e1',
        amountPaise: 30000n,
        paidBy: 'aman',
        shares: [
          { memberId: 'aman', sharePaise: 10000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'riya', sharePaise: 10000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'karan', sharePaise: 10000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
    ];
    const balances = computeBalances(members, expenses);
    expect(balances.find((b) => b.memberId === 'aman')).toMatchObject({
      paidPaise: 30000n,
      consumedPaise: 10000n,
      netPaise: 20000n,
    });
    expect(balances.reduce((s, b) => s + b.netPaise, 0n)).toBe(0n);
  });

  it('keeps the ledger balanced when the payer is not in the split', () => {
    const expenses: Expense[] = [
      expense({
        id: 'e2',
        amountPaise: 2000n,
        paidBy: 'aman',
        shares: [
          { memberId: 'riya', sharePaise: 1000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'karan', sharePaise: 1000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
    ];
    const balances = computeBalances(members, expenses);
    expect(balances.reduce((s, b) => s + b.netPaise, 0n)).toBe(0n);
    expect(balances.find((b) => b.memberId === 'aman')?.netPaise).toBe(2000n);
  });

  it('applies settlement payments as transfers, never as spend', () => {
    const expenses: Expense[] = [
      expense({
        id: 'e3',
        amountPaise: 2000n,
        paidBy: 'aman',
        shares: [
          { memberId: 'riya', sharePaise: 1000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'karan', sharePaise: 1000n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
    ];
    const payments: SettlementPayment[] = [
      { id: 'p1', fromMember: 'riya', toMember: 'aman', amountPaise: 1000n, paidAt: new Date() },
    ];
    const balances = computeBalances(members, expenses, payments);
    expect(balances.find((b) => b.memberId === 'riya')?.netPaise).toBe(0n);
    expect(balances.find((b) => b.memberId === 'aman')?.netPaise).toBe(1000n);
    expect(totalSpend(expenses)).toBe(2000n);
  });
});

describe('buildSummary', () => {
  it('buckets days by trip-local date, not UTC', () => {
    // 20:00 UTC on 7 Dec is 01:30 IST on 8 Dec.
    const expenses: Expense[] = [
      expense({
        id: 'late-night',
        amountPaise: 100n,
        paidBy: 'aman',
        expenseAt: new Date('2026-12-07T20:00:00Z'),
        shares: [
          { memberId: 'aman', sharePaise: 100n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
    ];
    const ist = buildSummary({ members, expenses, timezone: 'Asia/Kolkata' });
    expect(ist.days[0].localDate).toBe('2026-12-08');

    const utc = buildSummary({ members, expenses, timezone: 'UTC' });
    expect(utc.days[0].localDate).toBe('2026-12-07');
  });

  it('aggregates categories and a settlement plan', () => {
    const expenses: Expense[] = [
      expense({
        id: 'a',
        amountPaise: 1000n,
        category: 'food',
        paidBy: 'aman',
        shares: [
          { memberId: 'riya', sharePaise: 500n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'karan', sharePaise: 500n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
      expense({
        id: 'b',
        amountPaise: 3000n,
        category: 'stay',
        paidBy: 'riya',
        shares: [
          { memberId: 'aman', sharePaise: 1500n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
          { memberId: 'karan', sharePaise: 1500n, inclusionReason: 'auto', memberJoinedAt: null, memberLeftAt: null },
        ],
      }),
    ];
    const summary = buildSummary({ members, expenses, timezone: 'Asia/Kolkata' });
    expect(summary.totalPaise).toBe(4000n);
    expect(summary.categories[0].category).toBe('stay');
    expect(summary.categories.reduce((s, c) => s + c.totalPaise, 0n)).toBe(4000n);
    expect(summary.settlement.optimal).toBe(true);
    expect(summary.settlement.transfers.length).toBeLessThanOrEqual(2);
  });
});
