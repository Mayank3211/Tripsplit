import type { Paise, SettlementPlan, Transfer } from './types';

/**
 * Debt simplification.
 *
 * Exact minimum for up to 15 non-zero balances:
 *   minimum transfers = n − (maximum number of disjoint zero-sum groups)
 * computed with a subset DP in O(3^(n-1)).
 *
 * Above the cap, on a 250 ms time budget overrun, or if bigint values cannot
 * be represented losslessly as doubles, we fall back to deterministic greedy
 * matching (≤ n−1 transfers) and say so via `algorithm` / `optimal`.
 */

export const EXACT_MAX_MEMBERS = 15;
export const EXACT_TIME_BUDGET_MS = 250;

export interface BalanceInput {
  memberId: string;
  netPaise: Paise;
}

export function simplifyDebts(balances: BalanceInput[]): SettlementPlan {
  const nonZero = balances
    .filter((b) => b.netPaise !== 0n)
    .sort((a, b) => a.memberId.localeCompare(b.memberId));

  if (nonZero.length === 0) {
    return { transfers: [], algorithm: 'exact', optimal: true, nonZeroMembers: 0 };
  }

  const sum = nonZero.reduce((acc, b) => acc + b.netPaise, 0n);
  if (sum !== 0n) {
    throw new Error(`Balances must sum to zero, got ${sum}`);
  }

  if (nonZero.length > EXACT_MAX_MEMBERS) {
    return greedyPlan(nonZero, 'size');
  }

  const absSum = nonZero.reduce(
    (acc, b) => acc + (b.netPaise < 0n ? -b.netPaise : b.netPaise),
    0n,
  );
  if (absSum > BigInt(Number.MAX_SAFE_INTEGER)) {
    return greedyPlan(nonZero, 'precision-guard');
  }

  return exactPlan(nonZero);
}

function exactPlan(nonZero: BalanceInput[]): SettlementPlan {
  const started = performance.now();
  const n = nonZero.length;
  const size = 1 << n;

  // Subset sums fit exactly in doubles because Σ|balance| ≤ 2^53 − 1.
  const sums = new Float64Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    const index = 31 - Math.clz32(low);
    sums[mask] = sums[mask ^ low] + Number(nonZero[index].netPaise);
  }

  const best = new Int16Array(size).fill(-1);
  const choice = new Int32Array(size);
  best[0] = 0;

  for (let mask = 1; mask < size; mask++) {
    if (sums[mask] !== 0) continue;

    if (performance.now() - started > EXACT_TIME_BUDGET_MS) {
      return greedyPlan(nonZero, 'time-budget');
    }

    const low = mask & -mask;
    let bestVal = -1;
    let bestSub = 0;

    for (let sub = mask; sub > 0; sub = (sub - 1) & mask) {
      if ((sub & low) === 0) continue;
      if (sums[sub] !== 0) continue;

      const rest = mask ^ sub;
      const candidate = 1 + (rest === 0 ? 0 : best[rest]);
      if (candidate > bestVal) {
        bestVal = candidate;
        bestSub = sub;
      }
    }

    best[mask] = bestVal;
    choice[mask] = bestSub;
  }

  // Reconstruct the zero-sum partition.
  const groups: number[][] = [];
  let mask = size - 1;
  while (mask !== 0) {
    const sub = choice[mask];
    const group: number[] = [];
    for (let i = 0; i < n; i++) {
      if (sub & (1 << i)) group.push(i);
    }
    groups.push(group);
    mask ^= sub;
  }

  const transfers: Transfer[] = [];
  for (const group of groups) {
    const entries = group.map((i) => nonZero[i]);
    transfers.push(...matchGreedy(entries));
  }

  return {
    transfers,
    algorithm: 'exact',
    optimal: true,
    nonZeroMembers: n,
  };
}

function greedyPlan(
  nonZero: BalanceInput[],
  reason: SettlementPlan['reason'],
): SettlementPlan {
  return {
    transfers: matchGreedy(nonZero),
    algorithm: 'greedy',
    optimal: false,
    nonZeroMembers: nonZero.length,
    reason,
  };
}

/** Deterministic largest-debtor / largest-creditor matching. */
export function matchGreedy(entries: BalanceInput[]): Transfer[] {
  const debtors = entries
    .filter((e) => e.netPaise < 0n)
    .map((e) => ({ id: e.memberId, remaining: -e.netPaise }))
    .sort((a, b) =>
      a.remaining === b.remaining
        ? a.id.localeCompare(b.id)
        : a.remaining > b.remaining
          ? -1
          : 1,
    );

  const creditors = entries
    .filter((e) => e.netPaise > 0n)
    .map((e) => ({ id: e.memberId, remaining: e.netPaise }))
    .sort((a, b) =>
      a.remaining === b.remaining
        ? a.id.localeCompare(b.id)
        : a.remaining > b.remaining
          ? -1
          : 1,
    );

  const transfers: Transfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = debtor.remaining < creditor.remaining ? debtor.remaining : creditor.remaining;

    if (amount > 0n) {
      transfers.push({
        fromMemberId: debtor.id,
        toMemberId: creditor.id,
        amountPaise: amount,
      });
    }

    debtor.remaining -= amount;
    creditor.remaining -= amount;

    if (debtor.remaining === 0n) i++;
    if (creditor.remaining === 0n) j++;
  }

  return transfers;
}
