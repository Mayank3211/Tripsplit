import { describe, expect, it } from 'vitest';
import { allocateEqual, resolveShares, validateExact } from '@/domain/split';
import type { Member } from '@/domain/types';

const member = (id: string, over: Partial<Member> = {}): Member => ({
  id,
  displayName: id,
  memberType: 'user',
  role: 'member',
  joinedAt: new Date('2026-12-01T00:00:00Z'),
  leftAt: null,
  ...over,
});

describe('allocateEqual', () => {
  it('splits 100/3 into 34/33/33', () => {
    const r = allocateEqual(100n, ['a', 'b', 'c']);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.map((s) => s.sharePaise)).toEqual([34n, 33n, 33n]);
      expect(r.value.reduce((s, x) => s + x.sharePaise, 0n)).toBe(100n);
    }
  });

  it('is deterministic for the same input', () => {
    const a = allocateEqual(99999n, ['a', 'b', 'c']);
    const b = allocateEqual(99999n, ['a', 'b', 'c']);
    expect(a).toEqual(b);
  });

  it('always sums exactly, even for awkward amounts and sizes', () => {
    for (let n = 1; n <= 9; n++) {
      for (let amount = 1n; amount <= 40n; amount++) {
        const ids = Array.from({ length: n }, (_, i) => `m${i}`);
        const r = allocateEqual(amount, ids);
        expect(r.ok).toBe(true);
        if (r.ok) {
          expect(r.value.reduce((s, x) => s + x.sharePaise, 0n)).toBe(amount);
        }
      }
    }
  });

  it('rejects empty participation and non-positive amounts', () => {
    expect(allocateEqual(100n, []).ok).toBe(false);
    expect(allocateEqual(0n, ['a']).ok).toBe(false);
  });
});

describe('validateExact', () => {
  it('accepts exact shares that sum to the total', () => {
    const r = validateExact(99999n, [
      { memberId: 'a', sharePaise: 33333n },
      { memberId: 'b', sharePaise: 33333n },
      { memberId: 'c', sharePaise: 33333n },
    ]);
    expect(r.ok).toBe(true);
  });

  it('rejects a mismatch and reports the difference', () => {
    const r = validateExact(1000n, [{ memberId: 'a', sharePaise: 999n }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('SPLIT_MISMATCH');
      expect(r.message).toContain('1 paise');
    }
  });

  it('rejects duplicates and negatives', () => {
    expect(
      validateExact(200n, [
        { memberId: 'a', sharePaise: 100n },
        { memberId: 'a', sharePaise: 100n },
      ]).ok,
    ).toBe(false);
    expect(
      validateExact(100n, [
        { memberId: 'a', sharePaise: 200n },
        { memberId: 'b', sharePaise: -100n },
      ]).ok,
    ).toBe(false);
  });
});

describe('resolveShares', () => {
  const at = new Date('2026-12-03T12:00:00+05:30');

  it('marks the payer-in-split normally and keeps the total exact', () => {
    const members = [member('a'), member('b'), member('c')];
    const r = resolveShares({
      amountPaise: 240000n,
      members,
      expenseAt: at,
      splitType: 'equal',
      participants: members.map((m) => ({ memberId: m.id, requested: 'auto' as const })),
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.hasOverride).toBe(false);
      expect(r.value.shares.every((s) => s.inclusionReason === 'auto')).toBe(true);
      expect(r.value.shares.reduce((s, x) => s + x.sharePaise, 0n)).toBe(240000n);
    }
  });

  it('excludes a late joiner from an early expense unless overridden', () => {
    const late = member('late', { joinedAt: new Date('2026-12-03T15:00:00+05:30') });
    const early = member('early');
    const members = [early, late];

    const auto = resolveShares({
      amountPaise: 1000n,
      members,
      expenseAt: at,
      splitType: 'equal',
      participants: [
        { memberId: 'early', requested: 'auto' },
        { memberId: 'late', requested: 'auto' },
      ],
    });
    expect(auto.ok).toBe(true);
    if (auto.ok) {
      expect(auto.value.shares.map((s) => s.memberId)).toEqual(['early']);
      expect(auto.value.hasOverride).toBe(false);
    }

    const overridden = resolveShares({
      amountPaise: 1000n,
      members,
      expenseAt: at,
      splitType: 'equal',
      participants: [
        { memberId: 'early', requested: 'auto' },
        { memberId: 'late', requested: 'override' },
      ],
    });
    expect(overridden.ok).toBe(true);
    if (overridden.ok) {
      expect(overridden.value.shares).toHaveLength(2);
      expect(overridden.value.hasOverride).toBe(true);
      const lateShare = overridden.value.shares.find((s) => s.memberId === 'late');
      expect(lateShare?.inclusionReason).toBe('override');
    }
  });

  it('never auto-includes a placeholder and snapshots null join time', () => {
    const place = member('p', { memberType: 'placeholder', joinedAt: null });
    const r = resolveShares({
      amountPaise: 900n,
      members: [member('a'), place],
      expenseAt: at,
      splitType: 'equal',
      participants: [
        { memberId: 'a', requested: 'auto' },
        { memberId: 'p', requested: 'assigned_placeholder' },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const share = r.value.shares.find((s) => s.memberId === 'p');
      expect(share?.inclusionReason).toBe('assigned_placeholder');
      expect(share?.memberJoinedAt).toBeNull();
      expect(r.value.hasOverride).toBe(true);
    }
  });

  it('rejects an exact split that does not balance', () => {
    const r = resolveShares({
      amountPaise: 1000n,
      members: [member('a'), member('b')],
      expenseAt: at,
      splitType: 'exact',
      participants: [
        { memberId: 'a', requested: 'auto', amountPaise: 600n },
        { memberId: 'b', requested: 'auto', amountPaise: 399n },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('SPLIT_MISMATCH');
  });

  it('keeps bigint precision for very large amounts', () => {
    const huge = 9007199254740993n; // 2^53 + 1
    const r = resolveShares({
      amountPaise: huge,
      members: [member('a'), member('b')],
      expenseAt: at,
      splitType: 'exact',
      participants: [
        { memberId: 'a', requested: 'auto', amountPaise: 4503599627370497n },
        { memberId: 'b', requested: 'auto', amountPaise: 4503599627370496n },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.shares.reduce((s, x) => s + x.sharePaise, 0n)).toBe(huge);
    }
  });
});
