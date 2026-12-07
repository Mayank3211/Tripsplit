import { describe, expect, it } from 'vitest';
import { autoEligible, isWithinWindow, resolveInclusion } from '@/domain/eligibility';
import type { Member } from '@/domain/types';

const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  displayName: 'Aman',
  memberType: 'user',
  role: 'member',
  joinedAt: new Date('2026-12-07T15:00:00+05:30'),
  leftAt: null,
  ...over,
});

const placeholder = (over: Partial<Member> = {}): Member =>
  member({
    id: 'p1',
    displayName: 'Riya',
    memberType: 'placeholder',
    joinedAt: null,
    ...over,
  });

describe('eligibility windows are instants, not dates', () => {
  it('excludes an 11:00 expense for someone who joined at 15:00 the same day', () => {
    const m = member();
    const elevenAm = new Date('2026-12-07T11:00:00+05:30');
    expect(isWithinWindow(m, elevenAm)).toBe(false);
  });

  it('includes an expense at the exact join instant', () => {
    expect(isWithinWindow(member(), new Date('2026-12-07T15:00:00+05:30'))).toBe(true);
  });

  it('excludes an expense at the exact leave instant (half-open window)', () => {
    const m = member({ leftAt: new Date('2026-12-08T17:00:00+05:30') });
    expect(isWithinWindow(m, new Date('2026-12-08T17:00:00+05:30'))).toBe(false);
    expect(isWithinWindow(m, new Date('2026-12-08T16:59:59+05:30'))).toBe(true);
  });

  it('never auto-includes a placeholder', () => {
    expect(isWithinWindow(placeholder(), new Date('2026-12-09T10:00:00+05:30'))).toBe(false);
  });

  it('sorts eligible members deterministically by join instant then id', () => {
    const a = member({ id: 'b', joinedAt: new Date('2026-12-07T10:00:00Z') });
    const b = member({ id: 'a', joinedAt: new Date('2026-12-07T10:00:00Z') });
    const c = member({ id: 'c', joinedAt: new Date('2026-12-07T09:00:00Z') });
    const result = autoEligible([a, b, c], new Date('2026-12-08T00:00:00Z'));
    expect(result.map((m) => m.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('inclusion resolution', () => {
  it('normalises a false override to auto', () => {
    const d = resolveInclusion(member(), new Date('2026-12-08T00:00:00+05:30'), 'override');
    expect(d).toEqual({ included: true, reason: 'auto', outsideWindow: false });
  });

  it('requires an explicit override for a late joiner', () => {
    const early = new Date('2026-12-07T11:00:00+05:30');
    expect(resolveInclusion(member(), early, 'auto')).toEqual({
      included: false,
      reason: 'override',
      outsideWindow: true,
    });
    expect(resolveInclusion(member(), early, 'override').included).toBe(true);
  });

  it('only includes placeholders when explicitly assigned', () => {
    const at = new Date('2026-12-08T00:00:00+05:30');
    expect(resolveInclusion(placeholder(), at, 'auto').included).toBe(false);
    expect(resolveInclusion(placeholder(), at, 'assigned_placeholder').included).toBe(true);
    expect(resolveInclusion(placeholder(), at, 'assigned_placeholder').reason).toBe(
      'assigned_placeholder',
    );
  });
});
