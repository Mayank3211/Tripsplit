import type { InclusionReason, Member } from './types';

/**
 * Participation is decided on INSTANTS, using the half-open window
 * [joined_at, left_at).
 *
 *   joined 15:00, expense 11:00 same day  -> excluded
 *   joined 15:00, expense 15:00          -> included
 *   left   17:00, expense 17:00          -> excluded
 *
 * Placeholders are never automatically eligible; they only participate when
 * an admin explicitly assigns them.
 */

export function isWithinWindow(member: Member, at: Date): boolean {
  if (member.memberType === 'placeholder') return false;
  if (!member.joinedAt) return false;
  if (at.getTime() < member.joinedAt.getTime()) return false;
  if (member.leftAt && at.getTime() >= member.leftAt.getTime()) return false;
  return true;
}

/** Members automatically included in an expense at `at`. */
export function autoEligible(members: Member[], at: Date): Member[] {
  return members
    .filter((m) => isWithinWindow(m, at))
    .sort(compareForSplit);
}

/**
 * Deterministic ordering for remainder distribution:
 * earliest joiner first, then member id.
 */
export function compareForSplit(a: Member, b: Member): number {
  const aj = a.joinedAt?.getTime() ?? 0;
  const bj = b.joinedAt?.getTime() ?? 0;
  if (aj !== bj) return aj - bj;
  return a.id.localeCompare(b.id);
}

export interface InclusionDecision {
  included: boolean;
  reason: InclusionReason;
  /** Why the member is outside their window, for UI/audit copy. */
  outsideWindow: boolean;
}

/**
 * Resolve how a member should participate in an expense.
 *
 * `requested` is what the UI asked for:
 *   'auto'                 -> only if inside the window
 *   'override'             -> admin explicitly included a user outside it
 *   'assigned_placeholder' -> admin explicitly assigned a placeholder
 */
export function resolveInclusion(
  member: Member,
  at: Date,
  requested: InclusionReason,
): InclusionDecision {
  const inWindow = isWithinWindow(member, at);

  if (member.memberType === 'placeholder') {
    return {
      included: requested === 'assigned_placeholder',
      reason: 'assigned_placeholder',
      outsideWindow: true,
    };
  }

  if (inWindow) {
    // A false override is normalised away — the audit trail must be honest.
    return { included: true, reason: 'auto', outsideWindow: false };
  }

  return {
    included: requested === 'override',
    reason: 'override',
    outsideWindow: true,
  };
}
