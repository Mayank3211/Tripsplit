#!/usr/bin/env node
/**
 * End-to-end check against a REAL Supabase project, using only the public
 * API (anon key + anonymous sessions) exactly like the browser does.
 *
 *   node --env-file=.env.local scripts/e2e-supabase.mjs
 *
 * It creates two guest identities, seeds the demo, claims a placeholder,
 * exercises the RLS/role rules and the optimistic-concurrency conflict, then
 * deletes everything it created (via DATABASE_URL) so the project is pristine.
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!URL || !KEY) {
  console.error('NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY missing');
  process.exit(2);
}

const results = [];
const pass = (name, extra = '') => {
  results.push(name);
  console.log(`  PASS ${name}${extra ? ` — ${extra}` : ''}`);
};

async function guest(name) {
  const client = createClient(URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInAnonymously();
  if (error) throw new Error(`sign-in (${name}): ${error.message}`);
  await client.auth.updateUser({ data: { display_name: name } });
  return { client, userId: data.user.id, name };
}

function expectToken(error, token) {
  assert.ok(error, `expected ${token}, but the call succeeded`);
  assert.match(error.message, new RegExp(token), `expected ${token}, got: ${error.message}`);
}

const createdTripIds = [];
const createdUserIds = [];

let a;
let b;

try {
  console.log('identities');
  a = await guest('E2E Aman');
  b = await guest('E2E Riya');
  createdUserIds.push(a.userId, b.userId);
  pass('two separate anonymous sessions', `${a.userId.slice(0, 8)}… ≠ ${b.userId.slice(0, 8)}…`);

  console.log('demo seed through the real RPC chain');
  const seeded = await a.client.rpc('seed_demo_trip');
  assert.equal(seeded.error, null, seeded.error?.message);
  const tripId = seeded.data[0].trip_id;
  createdTripIds.push(tripId);

  const again = await a.client.rpc('seed_demo_trip');
  assert.equal(again.data[0].trip_id, tripId);
  pass('seed_demo_trip is idempotent');

  const overview = await a.client.from('v_trip_overview').select('*').eq('id', tripId).single();
  assert.equal(overview.error, null, overview.error?.message);
  const trip = overview.data;
  pass('trip overview', `${trip.origin_name} → ${trip.destination_name}, ${trip.stop_count} stops`);
  assert.equal(trip.origin_name, 'Delhi');
  assert.equal(trip.destination_name, 'Udaipur');

  console.log('money survives the JSON boundary');
  const expenses = await a.client.from('v_expenses').select('*').eq('trip_id', tripId);
  assert.equal(expenses.error, null, expenses.error?.message);
  const shares = await a.client.from('v_expense_shares').select('*').eq('trip_id', tripId);
  assert.equal(shares.error, null, shares.error?.message);

  const total = expenses.data.reduce((sum, e) => sum + BigInt(e.amount_paise_text), 0n);
  assert.equal(total, 1359999n, `total ${total}`);

  const byExpense = new Map();
  for (const share of shares.data) {
    byExpense.set(share.expense_id, (byExpense.get(share.expense_id) ?? 0n) + BigInt(share.share_paise_text));
  }
  for (const expense of expenses.data) {
    assert.equal(byExpense.get(expense.id), BigInt(expense.amount_paise_text));
  }
  pass('every expense balances exactly', `total ${total} paise as strings`);

  const members = await a.client.from('trip_members').select('*').eq('trip_id', tripId);
  const placeholderIds = new Set(
    members.data.filter((m) => m.member_type === 'placeholder').map((m) => m.id),
  );
  assert.equal(placeholderIds.size, 3);
  assert.ok(
    shares.data
      .filter((s) => placeholderIds.has(s.member_id))
      .every((s) => s.inclusion_reason !== 'auto' && s.member_joined_at === null),
  );
  pass('placeholders never auto-included, no invented join instant');

  const stops = await a.client.from('stops').select('*').eq('trip_id', tripId).order('position');
  assert.equal(
    stops.data.map((s) => s.name).join('>'),
    'Delhi>Jaipur>Ajmer>Pushkar>Udaipur',
  );
  pass('route order after mid-route insert', stops.data.map((s) => s.name).join('>'));

  console.log('invite preview as a stranger');
  const preview = await b.client.rpc('preview_trip_by_code', { p_code: trip.join_code });
  assert.equal(preview.error, null, preview.error?.message);
  assert.equal(preview.data[0].name, trip.name);
  pass('stranger can preview name/dates/count only');

  const placeholders = await b.client.rpc('preview_placeholders_by_code', { p_code: trip.join_code });
  assert.equal(placeholders.error, null, placeholders.error?.message);
  assert.equal(placeholders.data.length, 3);
  pass('stranger sees unclaimed placeholder names');

  const noneVisible = await b.client.from('v_expenses').select('id').eq('trip_id', tripId);
  assert.equal(noneVisible.data.length, 0);
  pass('stranger reads zero expenses (RLS)');

  console.log('claim a placeholder keeps history');
  const riya = placeholders.data.find((p) => p.display_name === 'Riya');
  const riyaSharesBefore = shares.data.filter((s) => s.member_id === riya.member_id);
  assert.ok(riyaSharesBefore.length > 0, 'Riya should have historical shares');

  const claim = await b.client.rpc('claim_placeholder', {
    p_member_id: riya.member_id,
    p_code: trip.join_code,
    p_display_name: 'E2E Riya',
  });
  assert.equal(claim.error, null, claim.error?.message);
  assert.equal(claim.data.id, riya.member_id);
  assert.equal(claim.data.member_type, 'user');

  const riyaSharesAfter = await b.client
    .from('v_expense_shares')
    .select('*')
    .eq('member_id', riya.member_id);
  assert.equal(riyaSharesAfter.data.length, riyaSharesBefore.length);
  pass('claim preserves the member id and every share');

  const secondClaim = await b.client.rpc('claim_placeholder', {
    p_member_id: placeholders.data.find((p) => p.display_name === 'Karan').member_id,
    p_code: trip.join_code,
  });
  expectToken(secondClaim.error, 'ALREADY_MEMBER');
  pass('a member cannot claim a second placeholder');

  console.log('participation is time-aware');
  const oldExpense = expenses.data[0];
  const riyaMember = claim.data.id;
  const lateAuto = await b.client.rpc('save_expense', {
    p_trip_id: tripId,
    p_expense_id: null,
    p_expected_version: null,
    p_title: 'late joiner auto',
    p_amount_paise: '100',
    p_category: 'food',
    p_expense_at: oldExpense.expense_at,
    p_paid_by: riyaMember,
    p_split_type: 'equal',
    p_is_fixed: false,
    p_notes: null,
    p_shares: [{ member_id: riyaMember, share_paise: '100', inclusion_reason: 'auto' }],
  });
  expectToken(lateAuto.error, 'INELIGIBLE_AUTO_SHARE');
  pass('joined now, cannot auto-share an older expense');

  const lateOverride = await b.client.rpc('save_expense', {
    p_trip_id: tripId,
    p_expense_id: null,
    p_expected_version: null,
    p_title: 'late joiner override',
    p_amount_paise: '100',
    p_category: 'food',
    p_expense_at: oldExpense.expense_at,
    p_paid_by: riyaMember,
    p_split_type: 'equal',
    p_is_fixed: false,
    p_notes: null,
    p_shares: [{ member_id: riyaMember, share_paise: '100', inclusion_reason: 'override' }],
  });
  expectToken(lateOverride.error, 'OVERRIDE_REQUIRES_ADMIN');
  pass('an explicit override still needs an admin');

  console.log('optimistic concurrency');
  const amanMember = members.data.find((m) => m.user_id === a.userId);
  const created = await a.client.rpc('save_expense', {
    p_trip_id: tripId,
    p_expense_id: null,
    p_expected_version: null,
    p_title: 'E2E conflict target',
    p_amount_paise: '500',
    p_category: 'other',
    p_expense_at: new Date().toISOString(),
    p_paid_by: amanMember.id,
    p_split_type: 'equal',
    p_is_fixed: false,
    p_notes: null,
    p_shares: [{ member_id: amanMember.id, share_paise: '500', inclusion_reason: 'auto' }],
  });
  assert.equal(created.error, null, created.error?.message);
  const target = {
    id: created.data[0].id,
    version: created.data[0].version,
    title: 'E2E conflict target',
    amount_paise_text: '500',
    category: 'other',
    expense_at: new Date().toISOString(),
    paid_by: amanMember.id,
    split_type: 'equal',
    is_fixed: false,
    notes: null,
  };
  const sharesOfTarget = [{ member_id: amanMember.id, share_paise_text: '500', inclusion_reason: 'auto' }];

  const editPayload = (title) => ({
    p_trip_id: tripId,
    p_expense_id: target.id,
    p_expected_version: target.version,
    p_title: title,
    p_amount_paise: target.amount_paise_text,
    p_category: target.category,
    p_expense_at: target.expense_at,
    p_paid_by: target.paid_by,
    p_split_type: target.split_type,
    p_is_fixed: target.is_fixed,
    p_notes: target.notes,
    p_shares: sharesOfTarget.map((s) => ({
      member_id: s.member_id,
      share_paise: s.share_paise_text,
      inclusion_reason: s.inclusion_reason,
    })),
  });

  const firstEdit = await a.client.rpc('save_expense', editPayload('E2E first edit'));
  assert.equal(firstEdit.error, null, firstEdit.error?.message);
  assert.equal(firstEdit.data[0].version, target.version + 1);

  const staleEdit = await b.client.rpc('save_expense', editPayload('E2E stale overwrite'));
  expectToken(staleEdit.error, 'EXPENSE_CONFLICT');
  assert.match(staleEdit.error.details ?? '', /current_version=/);

  const after = await a.client.from('v_expenses').select('title, version').eq('id', target.id).single();
  assert.notEqual(after.data.title, 'E2E stale overwrite');
  pass('stale edit rejected, newer row survives', `version ${after.data.version}`);

  console.log('timezone lock + direct write denial');
  const tz = await a.client.rpc('update_trip_settings', {
    p_trip_id: tripId,
    p_name: trip.name,
    p_start_date: trip.start_date,
    p_end_date: trip.end_date,
    p_currency: trip.currency,
    p_timezone: 'Europe/London',
    p_expected_version: trip.version,
  });
  expectToken(tz.error, 'TIMEZONE_LOCKED');
  pass('timezone cannot change after expenses exist');

  const direct = await a.client
    .from('expense_shares')
    .insert({ expense_id: target.id, member_id: riyaMember, trip_id: tripId, share_paise: 1, inclusion_reason: 'auto' });
  assert.ok(direct.error, 'direct insert should be denied');
  pass('direct table write denied even for a member', direct.error.code);

  console.log('\nAll live end-to-end checks passed.');
} catch (error) {
  console.error('\nE2E FAILED:', error.message);
  process.exitCode = 1;
} finally {
  if (process.env.DATABASE_URL) {
    // Parse manually: the password may contain "@".
    const match = /^postgres(?:ql)?:\/\/([^:/]+):(.*)@([^@/]+):(\d+)\/([^?]+)/.exec(process.env.DATABASE_URL);
    try {
      if (!match) throw new Error('DATABASE_URL not parseable');
      const db = new Client({
        user: match[1],
        password: match[2],
        host: match[3],
        port: Number(match[4]),
        database: match[5],
        ssl: { rejectUnauthorized: false },
      });
      await db.connect();
      for (const id of createdTripIds) await db.query('delete from public.trips where id = $1', [id]);
      for (const id of createdUserIds) await db.query('delete from auth.users where id = $1', [id]);
      await db.end();
      console.log('cleaned up test trip and identities');
    } catch (error) {
      console.error('cleanup failed (run manually):', error.message);
    }
  }
}
