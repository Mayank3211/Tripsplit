import { percentOf } from './money';

/**
 * Poll presentation logic. Pure: the database owns authorization, closure
 * races and one-vote-per-member; this owns tallying and percentages.
 */

export interface PollOptionTally {
  id: string;
  label: string;
  position: number;
  voteCount: number;
}

export interface OptionResult {
  id: string;
  label: string;
  voteCount: number;
  /** One decimal, integer math, e.g. "33.3". */
  percent: string;
  leading: boolean;
}

export function tallyOptions(options: PollOptionTally[]): {
  results: OptionResult[];
  totalVotes: number;
  leaders: string[];
} {
  const ordered = [...options].sort((a, b) => a.position - b.position);
  const totalVotes = ordered.reduce((sum, option) => sum + option.voteCount, 0);
  const max = ordered.reduce((m, option) => Math.max(m, option.voteCount), 0);

  const results = ordered.map((option) => ({
    id: option.id,
    label: option.label,
    voteCount: option.voteCount,
    percent:
      totalVotes === 0
        ? '0.0'
        : percentOf(BigInt(option.voteCount), BigInt(totalVotes)),
    leading: max > 0 && option.voteCount === max,
  }));

  return {
    results,
    totalVotes,
    leaders: max > 0 ? results.filter((r) => r.leading).map((r) => r.id) : [],
  };
}

export interface Participation {
  voted: number;
  eligible: number;
  /** Integer 0–100, floored, capped at 100. */
  percent: number;
}

/**
 * `eligible` is the number of active user members. Votes from members who have
 * since left still count in the tally, so the percentage is capped at 100.
 */
export function participation(voted: number, eligible: number): Participation {
  if (eligible <= 0) return { voted, eligible: 0, percent: 0 };
  const percent = Math.min(100, Math.floor((voted * 100) / eligible));
  return { voted, eligible, percent };
}
