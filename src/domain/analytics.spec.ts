import { describe, expect, it } from 'vitest';
import { buildSummary } from '@/domain/analytics';
import type { Expense, Member, SettlementPayment } from '@/domain/types';

const members: Member[] = [
  {
    id: 'a',
    displayName: 'A',
    memberType: 'user',
    role: 'admin',
    joinedAt: new Date('2026-12-01T00:00:00Z'),
    leftAt: null,
  },
  {
    id: 'b',
    displayName: 'B',
    memberType: 'user',
    role: 'member',
    joinedAt: new Date('2026-12-01T00:00:00Z'),
    leftAt: null,
  },
];

const expenseAt = (iso: string, over: Partial<Expense> = {}): Expense => ({
  id: iso,
  title: iso,
  amountPaise: 1000n,
  category: 'food',
  expenseAt: new Date(iso),
  paidBy: 'a',
  splitType: 'equal',
  isFixed: false,
  notes: null,
  version: 1,
  shares: [
    {
      memberId: 'a',
      sharePaise: 500n,
      inclusionReason: 'auto',
      memberJoinedAt: null,
      memberLeftAt: null,
    },
    {
      memberId: 'b',
      sharePaise: 500n,
      inclusionReason: 'auto',
      memberJoinedAt: null,
      memberLeftAt: null,
    },
  ],
  ...over,
});

describe('trip-local day grouping', () => {
  it('groups in Asia/Kolkata', () => {
    const summary = buildSummary({
      members,
      expenses: [expenseAt('2026-12-07T20:00:00Z')], // 01:30 IST on the 8th
      timezone: 'Asia/Kolkata',
    });
    expect(summary.days).toEqual([{ localDate: '2026-12-08', totalPaise: 1000n, count: 1 }]);
  });

  it('groups in a non-IST zone (Europe/London, winter = UTC)', () => {
    const summary = buildSummary({
      members,
      expenses: [expenseAt('2026-12-07T20:00:00Z')],
      timezone: 'Europe/London',
    });
    expect(summary.days[0].localDate).toBe('2026-12-07');
  });

  it('groups in a negative-offset zone (America/New_York, winter = UTC-5)', () => {
    // 02:00 UTC on the 8th is 21:00 on the 7th in New York.
    const summary = buildSummary({
      members,
      expenses: [expenseAt('2026-12-08T02:00:00Z')],
      timezone: 'America/New_York',
    });
    expect(summary.days[0].localDate).toBe('2026-12-07');
  });

  it('splits an expense one second before and after local midnight into two days', () => {
    // IST midnight on 8 Dec 2026 = 18:29:59Z on the 7th... exact boundary:
    const before = expenseAt('2026-12-07T18:29:59Z'); // 23:59:59 IST on the 7th
    const after = expenseAt('2026-12-07T18:30:00Z'); // 00:00:00 IST on the 8th
    const summary = buildSummary({
      members,
      expenses: [before, after],
      timezone: 'Asia/Kolkata',
    });
    expect(summary.days.map((d) => d.localDate)).toEqual(['2026-12-07', '2026-12-08']);
    expect(summary.days.every((d) => d.totalPaise === 1000n)).toBe(true);
  });

  it('keeps UTC and trip-local dates distinct', () => {
    const expense = expenseAt('2026-12-07T20:00:00Z');
    const ist = buildSummary({ members, expenses: [expense], timezone: 'Asia/Kolkata' });
    const utc = buildSummary({ members, expenses: [expense], timezone: 'UTC' });
    expect(ist.days[0].localDate).not.toBe(utc.days[0].localDate);
  });
});

describe('analytics vs settlement payments', () => {
  const payments: SettlementPayment[] = [
    {
      id: 'p1',
      fromMember: 'b',
      toMember: 'a',
      amountPaise: 500n,
      paidAt: new Date('2026-12-08T00:00:00Z'),
    },
  ];

  it('never counts a settlement as spending', () => {
    const expenses = [expenseAt('2026-12-07T10:00:00Z')];
    const without = buildSummary({ members, expenses, timezone: 'Asia/Kolkata' });
    const withPayment = buildSummary({
      members,
      expenses,
      payments,
      timezone: 'Asia/Kolkata',
    });

    expect(withPayment.totalPaise).toBe(without.totalPaise);
    expect(withPayment.categories).toEqual(without.categories);
    expect(withPayment.days).toEqual(without.days);
  });

  it('applies settlements to balances only', () => {
    const expenses = [expenseAt('2026-12-07T10:00:00Z')];
    const before = buildSummary({ members, expenses, timezone: 'Asia/Kolkata' });
    const after = buildSummary({ members, expenses, payments, timezone: 'Asia/Kolkata' });

    const net = (s: typeof before, id: string) =>
      s.balances.find((b) => b.memberId === id)?.netPaise;
    expect(net(before, 'a')).toBe(500n);
    expect(net(before, 'b')).toBe(-500n);
    expect(net(after, 'a')).toBe(0n);
    expect(net(after, 'b')).toBe(0n);
  });
});

describe('empty trip', () => {
  it('returns well-formed empty analytics', () => {
    const summary = buildSummary({ members, expenses: [], timezone: 'Asia/Kolkata' });
    expect(summary.totalPaise).toBe(0n);
    expect(summary.expenseCount).toBe(0);
    expect(summary.categories).toEqual([]);
    expect(summary.days).toEqual([]);
    expect(summary.settlement.transfers).toEqual([]);
    expect(summary.balances.every((b) => b.netPaise === 0n)).toBe(true);
  });
});
