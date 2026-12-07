import type { PostgrestError } from '@supabase/supabase-js';
import type { ActionResult } from './types';

/**
 * Postgres raises `raise exception 'TOKEN'`, so the message is the token.
 * Anything unrecognised becomes a safe generic message — never leak SQL.
 */
const FRIENDLY: Record<string, string> = {
  UNAUTHENTICATED: 'Your session expired. Sign in again.',
  NOT_MEMBER: 'You are not a member of this trip.',
  NOT_ADMIN: 'Only a trip admin can do that.',
  NOT_ALLOWED: 'You are not allowed to do that.',
  TRIP_CLOSED: 'This trip is closed. Reopen it to make changes.',
  INVALID_CODE: 'That invite code does not match any trip.',
  ALREADY_MEMBER: 'You are already part of this trip.',
  PLACEHOLDER_ALREADY_CLAIMED: 'Someone already claimed that placeholder.',
  INVALID_NAME: 'Give the trip a name.',
  INVALID_DISPLAY_NAME: 'Enter a name.',
  INVALID_ROUTE: 'Origin and destination are required.',
  INVALID_DATES: 'The end date cannot be before the start date.',
  INVALID_AMOUNT: 'Enter an amount greater than zero.',
  INVALID_TITLE: 'Give the expense a title.',
  INVALID_SHARE: 'One of the shares is invalid.',
  INVALID_INCLUSION_REASON: 'Unknown inclusion reason.',
  INVALID_CATEGORY: 'Pick a category.',
  INVALID_SPLIT_TYPE: 'Pick a split type.',
  INVALID_EXPENSE_TIME: 'Pick when the expense happened.',
  INVALID_STOP_NAME: 'Give the stop a name.',
  INVALID_STOP: 'That stop does not belong to this route.',
  STOP_NOT_FOUND: 'That stop no longer exists.',
  SHARE_MEMBER_NOT_IN_TRIP: 'A participant is not part of this trip.',
  PAYER_NOT_IN_TRIP: 'The payer must be part of this trip.',
  NO_PARTICIPANTS: 'Select at least one participant.',
  PLACEHOLDER_NOT_AUTO: 'Placeholders can only be added by explicit assignment.',
  INELIGIBLE_AUTO_SHARE:
    'That member was not part of the trip at the time of the expense. An admin can include them explicitly.',
  OVERRIDE_REQUIRES_ADMIN:
    'Only an admin can include someone outside their participation window.',
  SPLIT_MISMATCH: 'The shares must add up to the expense total exactly.',
  DUPLICATE_SHARE: 'A member appears twice in the split.',
  EXPENSE_CONFLICT:
    'Someone else changed this expense while you were editing. Reload to see their version.',
  EXPENSE_NOT_FOUND: 'That expense no longer exists.',
  MEMBER_NOT_FOUND: 'That member no longer exists.',
  LAST_ADMIN: 'A trip needs at least one admin. Promote someone else first.',
  ROUTE_CONFLICT: 'The route changed. Reload and try again.',
  ROUTE_TOO_SHORT: 'A route needs at least an origin and a destination.',
  TIMEZONE_LOCKED:
    'The timezone cannot change once expenses exist — it would silently reshuffle days.',
  JOIN_CODE_EXHAUSTED: 'Could not generate a unique invite code. Try again.',
  INVALID_SETTLEMENT: 'A settlement needs two different members and a positive amount.',
  INVALID_PARTIES: 'Pick two different people for a settlement.',
  INVALID_LEFT_AT: 'The leave time is invalid.',
  SETTLEMENT_NOT_FOUND: 'That settlement no longer exists.',
  PAYMENT_NOT_FOUND: 'That payment no longer exists.',
  TRIP_NOT_FOUND: 'That trip no longer exists.',
  TRIP_CONFLICT: 'Someone else changed the trip while you were editing. Reload and retry.',
  TRIP_ALREADY_CLOSED: 'This trip is already closed.',
  TRIP_ALREADY_ACTIVE: 'This trip is already active.',
  EXPENSE_IMBALANCED: 'The expense shares do not add up to its total.',
  NOT_PLACEHOLDER: 'That member is not a placeholder.',
  PLACEHOLDER_REQUIRES_ASSIGNMENT:
    'A placeholder must be assigned explicitly, never as part of an automatic split.',
  PLACEHOLDER_HAS_NO_WINDOW:
    'A placeholder has no participation window. Claim the name or assign it explicitly.',
  MEMBER_NOT_IN_TRIP: 'That member is not part of this trip.',
  EMPTY_ROUTE: 'A route needs at least one stop.',
};

export function tokenOf(error: PostgrestError | null | undefined): string | undefined {
  let message = (error?.message ?? '').trim();
  // Some drivers prefix the SQLSTATE ("P0001: EXPENSE_CONFLICT"). A SQLSTATE is
  // exactly 5 chars and always contains digits, so a token like NOT_MEMBER can
  // never be mistaken for one.
  if (/^[0-9A-Z]{5}:\s/.test(message) && /\d/.test(message.slice(0, 5))) {
    message = message.replace(/^[0-9A-Z]{5}:\s*/, '');
  }
  const token = message.split(/[\s:]/)[0];
  if (!token) return undefined;
  return /^[A-Z][A-Z0-9_]{2,}$/.test(token) ? token : undefined;
}

export function describeError(error: PostgrestError | null | undefined): {
  code: string;
  message: string;
} {
  const token = tokenOf(error);
  return {
    code: token ?? 'UNKNOWN',
    // Never echo raw driver text: constraint names and SQL snippets are not
    // something we want in the UI. Unknown tokens fall back to a generic line.
    message: token ? (FRIENDLY[token] ?? 'Something went wrong. Please try again.') : 'Something went wrong. Please try again.',
  };
}

export function toFailure<T>(error: PostgrestError | null | undefined): ActionResult<T> {
  const { code, message } = describeError(error);
  return { ok: false, code, message };
}

export const failure = <T>(code: string, message: string): ActionResult<T> => ({
  ok: false,
  code,
  message,
});

export function conflictVersion(error: PostgrestError | null | undefined): number | undefined {
  const details = error?.details ?? '';
  const match = /current_version=(\d+)/.exec(details);
  return match ? Number(match[1]) : undefined;
}
