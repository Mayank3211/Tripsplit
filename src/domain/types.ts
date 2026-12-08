/**
 * Core domain types. Nothing in this folder may import from `server/`,
 * `features/` or React. Money is always `bigint` paise.
 */

export type Paise = bigint;
/** Money at a JSON / React boundary. */
export type PaiseString = string;

export type MemberType = 'user' | 'placeholder';
export type MemberRole = 'admin' | 'member';
export type SplitType = 'equal' | 'exact';
export type InclusionReason = 'auto' | 'override' | 'assigned_placeholder';
export type ExpenseCategory =
  | 'stay'
  | 'food'
  | 'transport'
  | 'activities'
  | 'shopping'
  | 'other';

export type PackingCategory =
  | 'clothing'
  | 'toiletries'
  | 'documents'
  | 'electronics'
  | 'medicines'
  | 'essentials';

export interface Member {
  id: string;
  displayName: string;
  memberType: MemberType;
  role: MemberRole;
  joinedAt: Date | null;
  leftAt: Date | null;
}

export interface Share {
  memberId: string;
  sharePaise: Paise;
  inclusionReason: InclusionReason;
  memberJoinedAt: Date | null;
  memberLeftAt: Date | null;
}

export interface Expense {
  id: string;
  title: string;
  amountPaise: Paise;
  category: ExpenseCategory;
  expenseAt: Date;
  paidBy: string;
  splitType: SplitType;
  isFixed: boolean;
  notes: string | null;
  version: number;
  shares: Share[];
}

export interface SettlementPayment {
  id: string;
  fromMember: string;
  toMember: string;
  amountPaise: Paise;
  paidAt: Date;
}

export interface Balance {
  memberId: string;
  paidPaise: Paise;
  consumedPaise: Paise;
  netPaise: Paise;
}

export interface Transfer {
  fromMemberId: string;
  toMemberId: string;
  amountPaise: Paise;
}

export interface SettlementPlan {
  transfers: Transfer[];
  algorithm: 'exact' | 'greedy';
  optimal: boolean;
  nonZeroMembers: number;
  reason?: 'size' | 'time-budget' | 'precision-guard';
}

export interface ShareDraft {
  memberId: string;
  sharePaise: Paise;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T = never>(code: string, message: string): Result<T> => ({
  ok: false,
  code,
  message,
});
