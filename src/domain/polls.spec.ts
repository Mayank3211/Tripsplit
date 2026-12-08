import { describe, expect, it } from 'vitest';
import { participation, tallyOptions } from '@/domain/polls';

const option = (over: Partial<Parameters<typeof tallyOptions>[0][number]> = {}) => ({
  id: 'o1',
  label: 'Jaipur',
  position: 0,
  voteCount: 0,
  ...over,
});

describe('tallyOptions', () => {
  it('handles a poll with no votes', () => {
    const tally = tallyOptions([option({ id: 'a' }), option({ id: 'b', position: 1 })]);
    expect(tally.totalVotes).toBe(0);
    expect(tally.leaders).toEqual([]);
    expect(tally.results.every((r) => r.percent === '0.0' && !r.leading)).toBe(true);
  });

  it('computes one-decimal percentages with integer math', () => {
    const tally = tallyOptions([
      option({ id: 'a', voteCount: 1 }),
      option({ id: 'b', position: 1, voteCount: 1 }),
      option({ id: 'c', position: 2, voteCount: 1 }),
    ]);
    expect(tally.totalVotes).toBe(3);
    expect(tally.results.map((r) => r.percent)).toEqual(['33.3', '33.3', '33.3']);
  });

  it('marks every tied leader', () => {
    const tally = tallyOptions([
      option({ id: 'a', voteCount: 2 }),
      option({ id: 'b', position: 1, voteCount: 2 }),
      option({ id: 'c', position: 2, voteCount: 1 }),
    ]);
    expect(tally.leaders).toEqual(['a', 'b']);
    expect(tally.results[2].leading).toBe(false);
  });

  it('orders by position regardless of input order', () => {
    const tally = tallyOptions([
      option({ id: 'second', position: 1, voteCount: 3 }),
      option({ id: 'first', position: 0, voteCount: 1 }),
    ]);
    expect(tally.results.map((r) => r.id)).toEqual(['first', 'second']);
    expect(tally.results[0].percent).toBe('25.0');
    expect(tally.results[1].percent).toBe('75.0');
  });
});

describe('participation', () => {
  it('floors and caps at 100', () => {
    expect(participation(2, 3)).toEqual({ voted: 2, eligible: 3, percent: 66 });
    expect(participation(5, 5).percent).toBe(100);
    // a member who left can still have a vote
    expect(participation(6, 5).percent).toBe(100);
  });

  it('handles an empty trip', () => {
    expect(participation(0, 0)).toEqual({ voted: 0, eligible: 0, percent: 0 });
  });
});
