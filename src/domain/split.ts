import { compareForSplit, resolveInclusion } from './eligibility';
import { fail, ok } from './types';
import type {
  InclusionReason,
  Member,
  Paise,
  Result,
  Share,
  SplitType,
} from './types';

/**
 * Split engine. Pure, deterministic, bigint-only.
 *
 * The TypeScript layer decides *who* participates and how the remainder is
 * distributed; the database re-validates totals, membership and inclusion
 * reasons inside `save_expense`.
 */

export interface ParticipantSelection {
  memberId: string;
  /** Admin intent. 'auto' means "only if inside the window". */
  requested: InclusionReason;
  /** Required for exact splits. */
  amountPaise?: Paise;
}

export interface ResolvedSplit {
  shares: Share[];
  hasOverride: boolean;
  totalPaise: Paise;
}

/**
 * Equal split with deterministic remainder distribution:
 * base = amount / n, remainder paise go to the earliest joiners
 * (tie-break: member id). Always sums exactly to `amount`.
 */
export function allocateEqual(
  amountPaise: Paise,
  orderedMemberIds: string[],
): Result<{ memberId: string; sharePaise: Paise }[]> {
  if (amountPaise <= 0n) return fail('INVALID_AMOUNT', 'Amount must be positive.');
  if (orderedMemberIds.length === 0) {
    return fail('NO_PARTICIPANTS', 'Select at least one participant.');
  }

  const n = BigInt(orderedMemberIds.length);
  const base = amountPaise / n;
  const remainder = amountPaise % n;

  const shares = orderedMemberIds.map((memberId, index) => ({
    memberId,
    sharePaise: base + (BigInt(index) < remainder ? 1n : 0n),
  }));

  const sum = shares.reduce((acc, s) => acc + s.sharePaise, 0n);
  if (sum !== amountPaise) {
    return fail('SPLIT_MISMATCH', 'Equal split failed to balance.');
  }
  return ok(shares);
}

/** Exact split: amounts must sum to the expense total. */
export function validateExact(
  amountPaise: Paise,
  entries: { memberId: string; sharePaise: Paise }[],
): Result<{ memberId: string; sharePaise: Paise }[]> {
  if (amountPaise <= 0n) return fail('INVALID_AMOUNT', 'Amount must be positive.');
  if (entries.length === 0) {
    return fail('NO_PARTICIPANTS', 'Select at least one participant.');
  }
  if (entries.some((e) => e.sharePaise < 0n)) {
    return fail('INVALID_SHARE', 'Shares cannot be negative.');
  }
  const ids = new Set(entries.map((e) => e.memberId));
  if (ids.size !== entries.length) {
    return fail('DUPLICATE_SHARE', 'A member appears twice in the split.');
  }

  const sum = entries.reduce((acc, e) => acc + e.sharePaise, 0n);
  if (sum !== amountPaise) {
    const diff = amountPaise - sum;
    return fail(
      'SPLIT_MISMATCH',
      `Shares must add up exactly. Difference: ${diff} paise.`,
    );
  }
  return ok(entries);
}

/**
 * Resolve a full split: participation + amounts + audit snapshots.
 */
export function resolveShares(params: {
  amountPaise: Paise;
  members: Member[];
  expenseAt: Date;
  splitType: SplitType;
  participants: ParticipantSelection[];
}): Result<ResolvedSplit> {
  const { amountPaise, members, expenseAt, splitType, participants } = params;

  if (participants.length === 0) {
    return fail('NO_PARTICIPANTS', 'Select at least one participant.');
  }

  const byId = new Map(members.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const included: { member: Member; reason: InclusionReason }[] = [];

  for (const p of participants) {
    const member = byId.get(p.memberId);
    if (!member) {
      return fail('MEMBER_NOT_FOUND', 'A participant is not part of this trip.');
    }
    if (seen.has(p.memberId)) {
      return fail('DUPLICATE_SHARE', 'A member appears twice in the split.');
    }
    seen.add(p.memberId);

    const decision = resolveInclusion(member, expenseAt, p.requested);
    if (decision.included) {
      included.push({ member, reason: decision.reason });
    }
  }

  if (included.length === 0) {
    return fail(
      'NO_PARTICIPANTS',
      'Nobody is eligible for this expense. Add a participant explicitly.',
    );
  }

  included.sort((a, b) => compareForSplit(a.member, b.member));

  let amounts: { memberId: string; sharePaise: Paise }[];
  if (splitType === 'equal') {
    const allocated = allocateEqual(
      amountPaise,
      included.map((i) => i.member.id),
    );
    if (!allocated.ok) return allocated;
    amounts = allocated.value;
  } else {
    const entries = included.map((i) => {
      const selected = participants.find((p) => p.memberId === i.member.id);
      return {
        memberId: i.member.id,
        sharePaise: selected?.amountPaise ?? 0n,
      };
    });
    const validated = validateExact(amountPaise, entries);
    if (!validated.ok) return validated;
    amounts = validated.value;
  }

  const amountById = new Map(amounts.map((a) => [a.memberId, a.sharePaise]));

  const shares: Share[] = included.map(({ member, reason }) => ({
    memberId: member.id,
    sharePaise: amountById.get(member.id) ?? 0n,
    inclusionReason: reason,
    // Snapshots are written from the live member row. Placeholders have no
    // join instant and we never invent one.
    memberJoinedAt: member.memberType === 'placeholder' ? null : member.joinedAt,
    memberLeftAt: member.memberType === 'placeholder' ? null : member.leftAt,
  }));

  return ok({
    shares,
    hasOverride: shares.some((s) => s.inclusionReason !== 'auto'),
    totalPaise: amountPaise,
  });
}
