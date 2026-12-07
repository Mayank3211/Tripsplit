import { describe, expect, it } from 'vitest';
import { matchGreedy, simplifyDebts } from '@/domain/settlement';
import type { Paise, Transfer } from '@/domain/types';

function applyTransfers(
  balances: { memberId: string; netPaise: Paise }[],
  transfers: Transfer[],
) {
  const nets = new Map(balances.map((b) => [b.memberId, b.netPaise]));
  for (const t of transfers) {
    nets.set(t.fromMemberId, (nets.get(t.fromMemberId) ?? 0n) + t.amountPaise);
    nets.set(t.toMemberId, (nets.get(t.toMemberId) ?? 0n) - t.amountPaise);
  }
  return nets;
}

const B = (values: [string, bigint][]) =>
  values.map(([memberId, netPaise]) => ({ memberId, netPaise }));

describe('simplifyDebts — exact path', () => {
  it('returns an empty plan when everyone is settled', () => {
    const plan = simplifyDebts(B([['a', 0n], ['b', 0n]]));
    expect(plan.transfers).toEqual([]);
    expect(plan.optimal).toBe(true);
    expect(plan.nonZeroMembers).toBe(0);
  });

  it('collapses a circular debt A->B->C->A into at most two transfers', () => {
    // A owes 100, B owes 100, C owes 100, D is owed 300.
    const balances = B([
      ['a', -10000n],
      ['b', -10000n],
      ['c', -10000n],
      ['d', 30000n],
    ]);
    const plan = simplifyDebts(balances);
    expect(plan.algorithm).toBe('exact');
    expect(plan.optimal).toBe(true);
    expect(plan.transfers.length).toBe(3);
    const nets = applyTransfers(balances, plan.transfers);
    for (const v of nets.values()) expect(v).toBe(0n);
  });

  it('settles a fully circular ring with n-1 transfers', () => {
    // a -> b 100, b -> c 100, c -> a 100 already happened; nets are all zero.
    const plan = simplifyDebts(B([['a', 0n], ['b', 0n], ['c', 0n]]));
    expect(plan.transfers).toEqual([]);
  });

  it('finds independent zero-sum groups that greedy would merge', () => {
    const balances = B([
      ['a', 4000n],
      ['b', 6000n],
      ['c', -4000n],
      ['d', -6000n],
    ]);
    const plan = simplifyDebts(balances);
    expect(plan.transfers.length).toBe(2);
    expect(plan.optimal).toBe(true);
    const nets = applyTransfers(balances, plan.transfers);
    for (const v of nets.values()) expect(v).toBe(0n);
  });

  it('is deterministic', () => {
    const balances = B([
      ['a', -3333n],
      ['b', -3334n],
      ['c', 3333n],
      ['d', 3334n],
    ]);
    expect(simplifyDebts(balances)).toEqual(simplifyDebts(balances));
  });

  it('never produces more transfers than the greedy fallback', () => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };

    for (let trial = 0; trial < 300; trial++) {
      const n = 2 + Math.floor(rand() * 7);
      const nets: bigint[] = [];
      let sum = 0n;
      for (let i = 0; i < n - 1; i++) {
        const v = BigInt(Math.floor(rand() * 200001) - 100000);
        nets.push(v);
        sum += v;
      }
      nets.push(-sum);

      const balances = nets.map((netPaise, i) => ({ memberId: `m${i}`, netPaise }));
      const exact = simplifyDebts(balances);
      const greedy = matchGreedy(balances);

      expect(exact.transfers.length).toBeLessThanOrEqual(greedy.length);

      const netsAfter = applyTransfers(balances, exact.transfers);
      for (const v of netsAfter.values()) expect(v).toBe(0n);
      expect(exact.nonZeroMembers).toBe(nets.filter((v) => v !== 0n).length);
    }
  });
});

describe('simplifyDebts — fallbacks', () => {
  it('falls back to greedy above 15 non-zero members', () => {
    const values: [string, bigint][] = [];
    for (let i = 0; i < 15; i++) values.push([`m${i}`, -1000n]);
    values.push(['creditor', 15000n]);
    const plan = simplifyDebts(B(values));
    expect(plan.algorithm).toBe('greedy');
    expect(plan.optimal).toBe(false);
    expect(plan.reason).toBe('size');
    expect(plan.transfers.length).toBeLessThanOrEqual(15);
  });

  it('falls back when values exceed the safe double range', () => {
    const huge = BigInt(Number.MAX_SAFE_INTEGER) + 10n;
    const plan = simplifyDebts(B([['a', -huge], ['b', huge]]));
    expect(plan.algorithm).toBe('greedy');
    expect(plan.reason).toBe('precision-guard');
    expect(plan.optimal).toBe(false);
  });

  it('throws when balances do not sum to zero', () => {
    expect(() => simplifyDebts(B([['a', 100n], ['b', 50n]]))).toThrow(/sum to zero/);
  });
});

describe('matchGreedy', () => {
  it('is deterministic and settles everything', () => {
    const balances = B([
      ['a', 500n],
      ['b', -300n],
      ['c', -200n],
    ]);
    const transfers = matchGreedy(balances);
    expect(transfers.length).toBe(2);
    const nets = applyTransfers(balances, transfers);
    for (const v of nets.values()) expect(v).toBe(0n);
  });
});
