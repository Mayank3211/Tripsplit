'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { geocodePlace } from './geocode';
import { conflictVersion, failure, toFailure } from './errors';
import { getSession } from './session';
import {
  claimSchema,
  closePollSchema,
  createTripSchema,
  joinTripSchema,
  nameSchema,
  packingDeleteSchema,
  packingItemSchema,
  packingToggleSchema,
  packingUpdateSchema,
  pollCreateSchema,
  saveExpenseSchema,
  settingsSchema,
  settlementSchema,
  stopSchema,
  updateStopSchema,
  voteSchema,
} from './schemas';
import type { ActionResult, MemberRow, PackingItemRow, StopRow } from './types';

/* -------------------------------------------------------------------------- */
/* Session                                                                    */
/* -------------------------------------------------------------------------- */

export interface GuestSession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  name: string;
}

export async function startGuestSession(name: string): Promise<ActionResult<GuestSession>> {
  const parsed = nameSchema.safeParse(name);
  if (!parsed.success) {
    return failure('INVALID_DISPLAY_NAME', parsed.error.issues[0]?.message ?? 'Enter a name.');
  }

  const supabase = await createClient();

  // "Add another guest" must create a genuinely separate identity. The current
  // one is already stored locally with its own refresh token.
  await supabase.auth.signOut({ scope: 'local' });

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.session) {
    const disabled = /anonymous/i.test(error?.message ?? '');
    return failure(
      disabled ? 'ANONYMOUS_DISABLED' : 'SIGN_IN_FAILED',
      disabled
        ? 'Anonymous sign-ins are disabled for this Supabase project. Enable Authentication → Providers → Anonymous.'
        : (error?.message ?? 'Could not start a guest session.'),
    );
  }

  await supabase.auth.updateUser({ data: { display_name: parsed.data } });

  return {
    ok: true,
    data: {
      userId: data.user!.id,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      name: parsed.data,
    },
  };
}

export async function switchSession(
  accessToken: string,
  refreshToken: string,
): Promise<ActionResult<{ accessToken: string; refreshToken: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error || !data.session) {
    return failure('SESSION_EXPIRED', 'That guest session has expired. Start a new one.');
  }
  return {
    ok: true,
    data: {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    },
  };
}

export async function signOut(): Promise<ActionResult> {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: 'local' });
  revalidatePath('/', 'layout');
  return { ok: true, data: undefined };
}

/* -------------------------------------------------------------------------- */
/* Trips                                                                      */
/* -------------------------------------------------------------------------- */

export async function createTrip(input: unknown): Promise<ActionResult<{ tripId: string; joinCode: string }>> {
  const parsed = createTripSchema.safeParse(input);
  if (!parsed.success) {
    return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the form.');
  }
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('create_trip', {
    p_name: v.name,
    p_display_name: v.displayName,
    p_origin: v.origin,
    p_destination: v.destination,
    p_start_date: v.startDate,
    p_end_date: v.endDate,
    p_first_mode: v.firstMode,
    p_currency: 'INR',
    p_timezone: v.timezone,
  });

  if (error) return toFailure(error);
  const row = (data as { trip_id: string; join_code: string }[] | null)?.[0];
  if (!row) return failure('UNKNOWN', 'The trip was not created.');

  revalidatePath('/trips');
  return { ok: true, data: { tripId: row.trip_id, joinCode: row.join_code } };
}

export interface TripPreview {
  tripId: string;
  name: string;
  startDate: string;
  endDate: string;
  memberCount: number;
  status: 'active' | 'closed';
  timezone: string;
}

export async function previewTrip(code: string): Promise<ActionResult<TripPreview>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('preview_trip_by_code', { p_code: code.trim() });
  if (error) return toFailure(error);

  const row = (data as {
    trip_id: string;
    name: string;
    start_date: string;
    end_date: string;
    currency: string;
    timezone: string;
    member_count: number;
    status: 'active' | 'closed';
  }[] | null)?.[0];

  if (!row) return failure('INVALID_CODE', 'That invite code does not match any trip.');

  return {
    ok: true,
    data: {
      tripId: row.trip_id,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      memberCount: row.member_count,
      status: row.status,
      timezone: row.timezone,
    },
  };
}

export async function previewPlaceholders(
  code: string,
): Promise<ActionResult<{ id: string; name: string }[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('preview_placeholders_by_code', {
    p_code: code.trim(),
  });
  if (error) return toFailure(error);

  const rows = (data ?? []) as { member_id: string; display_name: string }[];
  return {
    ok: true,
    data: rows.map((row) => ({ id: row.member_id, name: row.display_name })),
  };
}

export async function joinTrip(input: unknown): Promise<ActionResult<{ tripId: string }>> {  const parsed = joinTripSchema.safeParse(input);
  if (!parsed.success) {
    return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the form.');
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('join_trip_by_code', {
    p_code: parsed.data.code,
    p_display_name: parsed.data.displayName,
  });

  if (error) return toFailure(error);
  const member = data as MemberRow;

  revalidatePath('/trips');
  return { ok: true, data: { tripId: member.trip_id } };
}

export async function claimPlaceholder(input: unknown): Promise<ActionResult<{ tripId: string }>> {
  const parsed = claimSchema.safeParse(input);
  if (!parsed.success) {
    return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the form.');
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('claim_placeholder', {
    p_member_id: parsed.data.memberId,
    p_code: parsed.data.code,
    p_display_name: parsed.data.displayName ?? null,
  });

  if (error) return toFailure(error);
  const member = data as MemberRow;
  revalidatePath(`/trips/${member.trip_id}`, 'layout');
  return { ok: true, data: { tripId: member.trip_id } };
}

export async function seedDemoTrip(): Promise<ActionResult<{ tripId: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('seed_demo_trip');
  if (error) return toFailure(error);
  const row = (data as { trip_id: string }[] | null)?.[0];
  if (!row) return failure('UNKNOWN', 'The demo could not be seeded.');
  revalidatePath('/trips');
  return { ok: true, data: { tripId: row.trip_id } };
}

/* -------------------------------------------------------------------------- */
/* Members                                                                    */
/* -------------------------------------------------------------------------- */

export async function addPlaceholder(tripId: string, displayName: string): Promise<ActionResult<{ memberId: string }>> {
  const parsed = nameSchema.safeParse(displayName);
  if (!parsed.success) return failure('INVALID_DISPLAY_NAME', 'Enter a name.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('add_placeholder_member', {
    p_trip_id: tripId,
    p_display_name: parsed.data,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: { memberId: (data as MemberRow).id } };
}

export async function renameMember(memberId: string, displayName: string): Promise<ActionResult> {
  const parsed = nameSchema.safeParse(displayName);
  if (!parsed.success) return failure('INVALID_DISPLAY_NAME', 'Enter a name.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('rename_member', {
    p_member_id: memberId,
    p_display_name: parsed.data,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${(data as MemberRow).trip_id}`, 'layout');
  return { ok: true, data: undefined };
}

export async function setMemberRole(memberId: string, role: 'admin' | 'member'): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('set_member_role', {
    p_member_id: memberId,
    p_role: role,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${(data as MemberRow).trip_id}`, 'layout');
  return { ok: true, data: undefined };
}

export async function markMemberLeft(memberId: string, leftAt?: string | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('mark_member_left', {
    p_member_id: memberId,
    p_left_at: leftAt ?? null,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${(data as MemberRow).trip_id}`, 'layout');
  return { ok: true, data: undefined };
}

export async function reactivateMember(memberId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('reactivate_member', { p_member_id: memberId });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${(data as MemberRow).trip_id}`, 'layout');
  return { ok: true, data: undefined };
}

export async function rotateJoinCode(tripId: string): Promise<ActionResult<{ joinCode: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('rotate_join_code', { p_trip_id: tripId });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: { joinCode: data as string } };
}

/* -------------------------------------------------------------------------- */
/* Route                                                                      */
/* -------------------------------------------------------------------------- */

export async function addStop(input: unknown): Promise<ActionResult<{ stop: StopRow }>> {
  const parsed = stopSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the stop.');
  const v = parsed.data;

  // If the user did not place the stop on the map, try a free place lookup.
  // A failed lookup never blocks creating the stop.
  let lat = v.lat ?? null;
  let lng = v.lng ?? null;
  if (lat == null && lng == null) {
    const geo = await geocodePlace(v.name);
    if (geo.status === 'ok') {
      lat = geo.hit.lat;
      lng = geo.hit.lng;
    }
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('add_stop', {
    p_trip_id: v.tripId,
    p_after_stop_id: v.afterStopId ?? null,
    p_name: v.name,
    p_arrival_at: v.arrivalAt ?? null,
    p_departure_at: v.departureAt ?? null,
    p_notes: v.notes ?? null,
    p_mode_from_prev: v.mode ?? null,
    p_lat: lat,
    p_lng: lng,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}`, 'layout');
  return { ok: true, data: { stop: data as StopRow } };
}

export async function updateStop(input: unknown): Promise<ActionResult> {
  const parsed = updateStopSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the stop.');
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('update_stop', {
    p_stop_id: v.stopId,
    p_name: v.name,
    p_arrival_at: v.arrivalAt ?? null,
    p_departure_at: v.departureAt ?? null,
    p_notes: v.notes ?? null,
    p_mode_from_prev: v.mode ?? null,
    p_lat: v.lat ?? null,
    p_lng: v.lng ?? null,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${(data as StopRow).trip_id}`, 'layout');
  return { ok: true, data: undefined };
}

export async function deleteStop(stopId: string, tripId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('delete_stop', { p_stop_id: stopId });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: undefined };
}

export async function reorderStops(tripId: string, orderedIds: string[]): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('reorder_stops', {
    p_trip_id: tripId,
    p_ordered_ids: orderedIds,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: undefined };
}

/**
 * Free-text place lookup. Used by the stop dialog's "Find on map" button and by
 * the one-click backfill for stops created before coordinates existed.
 */
export async function lookupCoordinates(
  name: string,
): Promise<ActionResult<{ lat: number; lng: number; label: string }>> {
  const parsed = nameSchema.safeParse(name);
  if (!parsed.success) return failure('INVALID_NAME', 'Type the place name first.');

  const session = await getSession();
  if (session.configured && !session.userId) {
    return failure('UNAUTHENTICATED', 'Your session expired. Sign in again.');
  }

  const geo = await geocodePlace(parsed.data);
  if (geo.status !== 'ok') {
    const messages: Record<string, string> = {
      'not-found': 'No place matched that name. You can still enter coordinates manually.',
      timeout: 'The place lookup timed out.',
      'rate-limited': 'The place lookup is rate-limited. Try again in a minute.',
      unavailable: 'Place lookup is unavailable right now.',
      malformed: 'The place lookup returned an unexpected response.',
    };
    return failure(geo.status.toUpperCase().replace('-', '_'), messages[geo.status] ?? 'Lookup failed.');
  }

  return { ok: true, data: geo.hit };
}

/**
 * Fill coordinates for stops of a trip that do not have any yet (max 8 per
 * click to stay polite to the free geocoder). Each update goes through the
 * normal `update_stop` RPC, so membership and trip status are re-checked.
 */
export async function locateMissingStops(
  tripId: string,
): Promise<ActionResult<{ located: number; failed: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('stops')
    .select('id, name, arrival_at, departure_at, notes, mode_from_prev')
    .eq('trip_id', tripId)
    .is('lat', null)
    .order('position', { ascending: true })
    .limit(8);

  if (error) return toFailure(error);

  let located = 0;
  let failed = 0;

  for (const stop of data ?? []) {
    const geo = await geocodePlace(stop.name);
    if (geo.status !== 'ok') {
      failed += 1;
      continue;
    }
    const { error: updateError } = await supabase.rpc('update_stop', {
      p_stop_id: stop.id,
      p_name: stop.name,
      p_arrival_at: stop.arrival_at,
      p_departure_at: stop.departure_at,
      p_notes: stop.notes,
      p_mode_from_prev: stop.mode_from_prev,
      p_lat: geo.hit.lat,
      p_lng: geo.hit.lng,
    });
    if (updateError) failed += 1;
    else located += 1;
  }

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: { located, failed } };
}

/* -------------------------------------------------------------------------- */
/* Expenses                                                                    */
/* -------------------------------------------------------------------------- */

export interface SaveExpenseResult {
  id: string;
  version: number;
  currentVersion?: number;
}

export async function saveExpense(input: unknown): Promise<ActionResult<SaveExpenseResult>> {
  const parsed = saveExpenseSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the expense.');
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('save_expense', {
    p_trip_id: v.tripId,
    p_expense_id: v.expenseId ?? null,
    p_expected_version: v.expectedVersion ?? null,
    p_title: v.title,
    p_amount_paise: v.amountPaise,
    p_category: v.category,
    p_expense_at: v.expenseAt,
    p_paid_by: v.paidBy,
    p_split_type: v.splitType,
    p_is_fixed: v.isFixed,
    p_notes: v.notes ?? null,
    p_shares: v.shares.map((s) => ({
      member_id: s.memberId,
      share_paise: s.sharePaise,
      inclusion_reason: s.inclusionReason,
    })),
  });

  if (error) {
    const result = toFailure<SaveExpenseResult>(error);
    return { ...result, data: { id: '', version: 0, currentVersion: conflictVersion(error) } };
  }

  const row = (data as { id: string; version: number }[] | null)?.[0];
  if (!row) return failure('UNKNOWN', 'The expense was not saved.');

  revalidatePath(`/trips/${v.tripId}`, 'layout');
  return { ok: true, data: { id: row.id, version: row.version } };
}

export async function deleteExpense(
  expenseId: string,
  expectedVersion: number,
  tripId: string,
): Promise<ActionResult<{ currentVersion?: number }>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('delete_expense', {
    p_expense_id: expenseId,
    p_expected_version: expectedVersion,
  });
  if (error) {
    return {
      ...toFailure<{ currentVersion?: number }>(error),
      data: { currentVersion: conflictVersion(error) },
    };
  }

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: {} };
}

/* -------------------------------------------------------------------------- */
/* Trip settings                                                              */
/* -------------------------------------------------------------------------- */

export async function updateTripSettings(input: unknown): Promise<ActionResult> {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the form.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('update_trip_settings', {
    p_trip_id: v.tripId,
    p_name: v.name,
    p_start_date: v.startDate,
    p_end_date: v.endDate,
    p_currency: v.currency,
    p_timezone: v.timezone,
    p_expected_version: v.expectedVersion,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}`, 'layout');
  return { ok: true, data: undefined };
}

export async function setTripStatus(tripId: string, status: 'active' | 'closed'): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(status === 'closed' ? 'close_trip' : 'reopen_trip', {
    p_trip_id: tripId,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: undefined };
}

/* -------------------------------------------------------------------------- */
/* Settlements                                                                 */
/* -------------------------------------------------------------------------- */

export async function recordSettlement(input: unknown): Promise<ActionResult> {
  const parsed = settlementSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the payment.');
  const v = parsed.data;

  if (v.fromMember === v.toMember) {
    return failure('INVALID_SETTLEMENT', 'The payer and receiver must be different people.');
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('record_settlement', {
    p_trip_id: v.tripId,
    p_from_member: v.fromMember,
    p_to_member: v.toMember,
    p_amount_paise: v.amountPaise,
    p_paid_at: new Date().toISOString(),
    p_note: v.note ?? null,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}`, 'layout');
  return { ok: true, data: undefined };
}

export async function deleteSettlement(id: string, tripId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('delete_settlement', { p_id: id });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${tripId}`, 'layout');
  return { ok: true, data: undefined };
}

/* -------------------------------------------------------------------------- */
/* Packing checklist                                                          */
/* -------------------------------------------------------------------------- */

export async function addPackingItem(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = packingItemSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the item.');
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('add_packing_item', {
    p_trip_id: v.tripId,
    p_title: v.title,
    p_category: v.category,
    p_assigned_member_id: v.assignedMemberId ?? null,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}/packing`);
  return { ok: true, data: { id: (data as PackingItemRow).id } };
}

export async function updatePackingItem(input: unknown): Promise<ActionResult<{ currentVersion?: number }>> {
  const parsed = packingUpdateSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the item.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('update_packing_item', {
    p_item_id: v.itemId,
    p_title: v.title,
    p_category: v.category,
    p_assigned_member_id: v.assignedMemberId ?? null,
    p_expected_version: v.expectedVersion,
  });
  if (error) {
    return {
      ...toFailure(error),
      data: { currentVersion: conflictVersion(error) },
    };
  }

  revalidatePath(`/trips/${v.tripId}/packing`);
  return { ok: true, data: {} };
}

export async function togglePackingItem(input: unknown): Promise<ActionResult<{ currentVersion?: number }>> {
  const parsed = packingToggleSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', 'Check the item.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('set_packing_item_packed', {
    p_item_id: v.itemId,
    p_packed: v.packed,
    p_expected_version: v.expectedVersion,
  });
  if (error) {
    return {
      ...toFailure(error),
      data: { currentVersion: conflictVersion(error) },
    };
  }

  revalidatePath(`/trips/${v.tripId}/packing`);
  return { ok: true, data: {} };
}

export async function deletePackingItem(input: unknown): Promise<ActionResult<{ currentVersion?: number }>> {
  const parsed = packingDeleteSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', 'Check the item.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('delete_packing_item', {
    p_item_id: v.itemId,
    p_expected_version: v.expectedVersion,
  });
  if (error) {
    return {
      ...toFailure(error),
      data: { currentVersion: conflictVersion(error) },
    };
  }

  revalidatePath(`/trips/${v.tripId}/packing`);
  return { ok: true, data: {} };
}

/* -------------------------------------------------------------------------- */
/* Polls                                                                      */
/* -------------------------------------------------------------------------- */

export async function createPoll(input: unknown): Promise<ActionResult<{ pollId: string }>> {
  const parsed = pollCreateSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the poll.');
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('create_poll', {
    p_trip_id: v.tripId,
    p_question: v.question,
    p_options: v.options,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}/polls`);
  return { ok: true, data: { pollId: (data as { id: string }).id } };
}

export async function castVote(input: unknown): Promise<ActionResult> {
  const parsed = voteSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', 'Check the vote.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('cast_vote', {
    p_poll_id: v.pollId,
    p_option_id: v.optionId,
  });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}/polls`);
  return { ok: true, data: undefined };
}

export async function closePoll(input: unknown): Promise<ActionResult> {
  const parsed = closePollSchema.safeParse(input);
  if (!parsed.success) return failure('INVALID_INPUT', 'Check the poll.');
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('close_poll', { p_poll_id: v.pollId });
  if (error) return toFailure(error);

  revalidatePath(`/trips/${v.tripId}/polls`);
  return { ok: true, data: undefined };
}
