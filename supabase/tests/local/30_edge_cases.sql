-- ============================================================================
-- 30_edge_cases.sql
--
-- Database-level acceptance tests for the PS edge cases. Runs against the
-- local verification database (all migrations applied). Every block raises on
-- failure; the whole file runs in one transaction and rolls back if anything
-- fails, so a PASS here means the invariant actually held.
-- ============================================================================

-- Fixtures: A owns the demo; B/C/D/E/F are additional identities.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.test'),
  ('55555555-5555-5555-5555-555555555555', 'e@example.test'),
  ('66666666-6666-6666-6666-666666666666', 'f@example.test')
on conflict (id) do nothing;

set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

-- Self-sufficient: seed the demo through the real RPCs (idempotent).
do $$
declare
  v_trip uuid;
  v_seed record;
  v_code text;
begin
  select * into v_seed from public.seed_demo_trip();
  v_trip := v_seed.trip_id;
  select join_code into v_code from public.trips where id = v_trip;
  perform set_config('probe.demo', v_trip::text, false);
  perform set_config('probe.code', v_code, false);
end $$;

-- ============================================================================
-- E. ROUTE PLANNER
-- ============================================================================
do $$
declare
  v_created record;
  v_trip    uuid;
  v_stop    public.stops;
  v_ids     uuid[];
  v_failed  boolean;
begin
  -- E1: a new trip starts with exactly origin + destination
  select * into v_created from public.create_trip(
    'Audit route', 'Audit Aman', 'Delhi', 'Udaipur', current_date, current_date + 3);
  v_trip := v_created.trip_id;
  perform set_config('probe.trip2', v_trip::text, false);

  if (select count(*) from public.stops where trip_id = v_trip) <> 2 then
    raise exception 'E1 FAIL: expected 2 seeded stops';
  end if;
  if (select name from public.stops where trip_id = v_trip order by position limit 1) <> 'Delhi'
     or (select name from public.stops where trip_id = v_trip order by position desc limit 1) <> 'Udaipur' then
    raise exception 'E1 FAIL: endpoints';
  end if;

  -- E3: rename
  select array_agg(id order by position) into v_ids from public.stops where trip_id = v_trip;
  select * into v_stop from public.update_stop(
    p_stop_id => v_ids[1], p_name => 'New Delhi',
    p_arrival_at => now(), p_departure_at => null, p_notes => 'renamed', p_mode_from_prev => null);
  if v_stop.name <> 'New Delhi' then raise exception 'E3 FAIL: rename'; end if;

  -- grow to 5 stops, inserting between
  select * into v_stop from public.add_stop(v_trip, null, 'Agra', null, null, null, 'train');
  select * into v_stop from public.add_stop(v_trip, v_stop.id, 'Gwalior', null, null, null, 'bus');
  select * into v_stop from public.add_stop(v_trip, null, 'Mathura', null, null, null, 'car');

  if (select string_agg(name, '>' order by position) from public.stops where trip_id = v_trip)
     <> 'Mathura>Agra>Gwalior>New Delhi>Udaipur' then
    raise exception 'E2 FAIL: mid-route insert order: %',
      (select string_agg(name, '>' order by position) from public.stops where trip_id = v_trip);
  end if;

  -- E5: incomplete array
  select array_agg(id order by position) into v_ids from public.stops where trip_id = v_trip;
  v_failed := false;
  begin
    perform public.reorder_stops(v_trip, v_ids[1:2]);
  exception when others then
    if sqlerrm like '%ROUTE_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'E5 FAIL: incomplete reorder accepted'; end if;

  -- E6: duplicate ids
  v_failed := false;
  begin
    perform public.reorder_stops(v_trip, array[v_ids[1], v_ids[1], v_ids[2], v_ids[3], v_ids[4]]);
  exception when others then
    if sqlerrm like '%ROUTE_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'E6 FAIL: duplicate reorder accepted'; end if;

  -- E7: foreign id
  v_failed := false;
  begin
    perform public.reorder_stops(v_trip, array[v_ids[1], v_ids[2], v_ids[3], v_ids[4],
      (select id from public.stops where trip_id = current_setting('probe.demo')::uuid limit 1)]);
  exception when others then
    if sqlerrm like '%ROUTE_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'E7 FAIL: foreign id accepted'; end if;

  -- E4: valid reorder (reverse)
  perform public.reorder_stops(v_trip, array[v_ids[5], v_ids[4], v_ids[3], v_ids[2], v_ids[1]]);
  if (select array_agg(id order by position) from public.stops where trip_id = v_trip)
     <> array[v_ids[5], v_ids[4], v_ids[3], v_ids[2], v_ids[1]] then
    raise exception 'E4 FAIL: reorder did not apply';
  end if;

  -- E8: stale list (one more stop added after the client fetched v_ids)
  perform public.add_stop(v_trip, null, 'Kota', null, null, null, 'bus');
  v_failed := false;
  begin
    perform public.reorder_stops(v_trip, array[v_ids[5], v_ids[4], v_ids[3], v_ids[2], v_ids[1]]);
  exception when others then
    if sqlerrm like '%ROUTE_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'E8 FAIL: stale reorder accepted'; end if;

  -- E12: after reordering, the new first leg must not inherit a travel mode
  select array_agg(id order by position) into v_ids from public.stops where trip_id = v_trip;
  perform public.reorder_stops(v_trip, array[v_ids[6], v_ids[5], v_ids[4], v_ids[3], v_ids[2], v_ids[1]]);
  if (select mode_from_prev from public.stops where trip_id = v_trip and position = 0) is not null then
    raise exception 'E12 FAIL: first stop still carries a travel mode after reorder';
  end if;

  -- E9: deleting the origin re-derives the new origin
  perform public.delete_stop((select id from public.stops where trip_id = v_trip and position = 0));
  if (select count(*) from public.stops where trip_id = v_trip) <> 5 then
    raise exception 'E9 FAIL: stop count after deleting origin';
  end if;
  if (select position from public.stops where trip_id = v_trip order by position limit 1) <> 0 then
    raise exception 'E9 FAIL: positions not compacted';
  end if;
  if (select mode_from_prev from public.stops where trip_id = v_trip and position = 0) is not null then
    raise exception 'E9 FAIL: new origin carries a travel mode';
  end if;

  -- E10: deleting the destination
  perform public.delete_stop((select id from public.stops where trip_id = v_trip order by position desc limit 1));
  if (select count(*) from public.stops where trip_id = v_trip) <> 4 then
    raise exception 'E10 FAIL: stop count after deleting destination';
  end if;

  -- E11: route can never drop below origin + destination
  perform public.delete_stop((select id from public.stops where trip_id = v_trip and position = 1));
  perform public.delete_stop((select id from public.stops where trip_id = v_trip and position = 1));
  v_failed := false;
  begin
    perform public.delete_stop((select id from public.stops where trip_id = v_trip and position = 1));
  exception when others then
    if sqlerrm like '%ROUTE_TOO_SHORT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'E11 FAIL: route shrank below two stops'; end if;

  raise notice 'PASS route planner edge cases';
end;
$$;

-- ============================================================================
-- A. MEMBERSHIP AND EXPENSE ELIGIBILITY
-- ============================================================================
-- B joins the demo trip.
do $$
declare v_m public.trip_members;
begin
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  select * into v_m from public.join_trip_by_code(current_setting('probe.code'), 'Audit B');
  perform set_config('probe.b_member', v_m.id::text, false);
  perform set_config('probe.b_joined', v_m.joined_at::text, false);
end;
$$;

do $$
declare
  v_trip   uuid := current_setting('probe.demo')::uuid;
  v_b      uuid := current_setting('probe.b_member')::uuid;
  v_join   timestamptz := current_setting('probe.b_joined')::timestamptz;
  v_failed boolean;
  v_exp    record;
  v_share  public.expense_shares;
begin
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';   -- admin A

  -- A1: B joined after the expense instant -> automatic inclusion rejected.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'boundary auto', 100,
      'food', v_join - interval '1 second', v_b, 'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%INELIGIBLE_AUTO_SHARE%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A1 FAIL: late joiner auto-included'; end if;

  -- A2: expense exactly at the join instant -> included.
  select * into v_exp from public.save_expense(v_trip, null, null, 'boundary join', 100,
    'food', v_join, v_b, 'exact', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 100, 'inclusion_reason', 'auto')));
  select * into v_share from public.expense_shares where expense_id = v_exp.id and member_id = v_b;
  if v_share.inclusion_reason <> 'auto' or v_share.member_joined_at is distinct from v_join then
    raise exception 'A2 FAIL: join instant should be included with a snapshot';
  end if;

  -- A10/A11: admin override for an out-of-window member is stored explicitly...
  select * into v_exp from public.save_expense(v_trip, null, null, 'override by admin', 200,
    'food', v_join - interval '1 hour', v_b, 'equal', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 200, 'inclusion_reason', 'override')));
  select * into v_share from public.expense_shares where expense_id = v_exp.id and member_id = v_b;
  if v_share.inclusion_reason <> 'override' then
    raise exception 'A10 FAIL: reason % (expected override)', v_share.inclusion_reason;
  end if;

  -- ...but a non-admin cannot ask for it.
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'override by member', 200,
      'food', v_join - interval '1 hour', v_b, 'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 200, 'inclusion_reason', 'override')));
  exception when others then
    if sqlerrm like '%OVERRIDE_REQUIRES_ADMIN%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A11 FAIL: non-admin override accepted'; end if;

  -- A5b: nor can a non-admin assign a placeholder.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'placeholder by member', 100,
      'food', now(), v_b, 'equal', false, null,
      jsonb_build_array(jsonb_build_object(
        'member_id', (select id from public.trip_members
                       where trip_id = v_trip and member_type = 'placeholder' limit 1),
        'share_paise', 100, 'inclusion_reason', 'assigned_placeholder')));
  exception when others then
    if sqlerrm like '%OVERRIDE_REQUIRES_ADMIN%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A5b FAIL: non-admin assigned a placeholder'; end if;

  -- A12: an eligible member marked override is normalised to auto.
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  select * into v_exp from public.save_expense(v_trip, null, null, 'false override', 100,
    'food', v_join + interval '1 hour', v_b, 'equal', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 100, 'inclusion_reason', 'override')));
  select * into v_share from public.expense_shares where expense_id = v_exp.id and member_id = v_b;
  if v_share.inclusion_reason <> 'auto' then
    raise exception 'A12 FAIL: false override stored as %', v_share.inclusion_reason;
  end if;

  raise notice 'PASS join-instant boundary, override rules, normalisation';
end;
$$;

-- Leave boundary: half-open [joined_at, left_at)
do $$
declare
  v_trip   uuid := current_setting('probe.demo')::uuid;
  v_c      uuid;
  v_left   timestamptz := now() + interval '2 hours';
  v_failed boolean;
  v_exp    record;
begin
  set "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  perform public.join_trip_by_code(current_setting('probe.code'), 'Audit C');
  select id into v_c from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.mark_member_left(v_c, v_left);

  -- A3: exactly at left_at -> excluded
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'left boundary', 100,
      'food', v_left, v_c, 'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_c, 'share_paise', 100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%INELIGIBLE_AUTO_SHARE%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A3 FAIL: member included at exact left instant'; end if;

  -- A4: one second before -> included
  select * into v_exp from public.save_expense(v_trip, null, null, 'before left', 100,
    'food', v_left - interval '1 second', v_c, 'equal', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_c, 'share_paise', 100, 'inclusion_reason', 'auto')));

  raise notice 'PASS half-open leave window';
end;
$$;

-- Placeholder rules, claim preservation and claim races.
do $$
declare
  v_trip   uuid := current_setting('probe.demo')::uuid;
  v_code   text := current_setting('probe.code');
  v_ph1    uuid;
  v_ph2    uuid;
  v_failed boolean;
  v_exp    record;
  v_paid   uuid;
  v_before jsonb;
  v_after  jsonb;
  v_member public.trip_members;
begin
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  select id into v_ph1 from public.trip_members
   where trip_id = v_trip and member_type = 'placeholder' order by created_at limit 1;
  select id into v_ph2 from public.trip_members
   where trip_id = v_trip and member_type = 'placeholder' order by created_at offset 1 limit 1;

  -- Admin assigns the placeholder to a historical expense.
  select * into v_exp from public.save_expense(v_trip, null, null, 'hotel with placeholder', 900,
    'stay', now() - interval '2 days', v_ph1, 'exact', true, null,
    jsonb_build_array(jsonb_build_object('member_id', v_ph1, 'share_paise', 900, 'inclusion_reason', 'assigned_placeholder')));

  select paid_by into v_paid from public.expenses where id = v_exp.id;
  select jsonb_agg(to_jsonb(s) order by s.member_id) into v_before
    from public.expense_shares s where s.expense_id = v_exp.id;

  -- D claims it: same member row, same id.
  set "request.jwt.claim.sub" = '44444444-4444-4444-4444-444444444444';
  select * into v_member from public.claim_placeholder(v_ph1, v_code, 'Audit D');

  if v_member.id <> v_ph1 then raise exception 'A6 FAIL: claim changed the member id'; end if;
  if v_member.member_type <> 'user' then raise exception 'A6 FAIL: still placeholder'; end if;

  select jsonb_agg(to_jsonb(s) order by s.member_id) into v_after
    from public.expense_shares s where s.expense_id = v_exp.id;
  if v_after is distinct from v_before then
    raise exception 'A6 FAIL: historical shares were rewritten';
  end if;
  if (select paid_by from public.expenses where id = v_exp.id) <> v_paid then
    raise exception 'A6 FAIL: historical payer changed';
  end if;

  -- A7: a second user claiming the same placeholder loses.
  set "request.jwt.claim.sub" = '55555555-5555-5555-5555-555555555555';
  v_failed := false;
  begin
    perform public.claim_placeholder(v_ph1, v_code);
  exception when others then
    if sqlerrm like '%PLACEHOLDER_ALREADY_CLAIMED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A7 FAIL: double claim succeeded'; end if;

  -- A9: an existing member cannot claim.
  set "request.jwt.claim.sub" = '44444444-4444-4444-4444-444444444444';
  v_failed := false;
  begin
    perform public.claim_placeholder(v_ph2, v_code);
  exception when others then
    if sqlerrm like '%ALREADY_MEMBER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A9 FAIL: member claimed a second placeholder'; end if;

  -- A8: closed trip blocks claiming.
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.close_trip(v_trip);

  set "request.jwt.claim.sub" = '66666666-6666-6666-6666-666666666666';
  v_failed := false;
  begin
    perform public.claim_placeholder(v_ph2, v_code);
  exception when others then
    if sqlerrm like '%TRIP_CLOSED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'A8 FAIL: claimed on a closed trip'; end if;

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.reopen_trip(v_trip);

  raise notice 'PASS placeholder assignment, claim preservation and claim races';
end;
$$;

-- ============================================================================
-- B. EXPENSE CONCURRENCY AND FINANCIAL INTEGRITY
-- ============================================================================
do $$
declare
  v_trip   uuid := current_setting('probe.trip2')::uuid;
  v_a      uuid;
  v_b      uuid := current_setting('probe.b_member')::uuid;  -- member of demo, not trip2
  v_exp    record;
  v_failed boolean;
  v_shares int;
begin
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  select id into v_a from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  -- Baseline expense.
  select * into v_exp from public.save_expense(v_trip, null, null, 'integrity', 1000,
    'food', now(), v_a, 'equal', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 1000, 'inclusion_reason', 'auto')));

  -- B2: stale delete rejected.
  v_failed := false;
  begin
    perform public.delete_expense(v_exp.id, v_exp.version - 1);
  exception when others then
    if sqlerrm like '%EXPENSE_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B2 FAIL: stale delete succeeded'; end if;

  -- B3: empty shares.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'empty', 100, 'food', now(), v_a,
      'equal', false, null, '[]'::jsonb);
  exception when others then
    if sqlerrm like '%NO_PARTICIPANTS%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B3 FAIL: empty shares accepted'; end if;

  -- B4: duplicate participant.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'dup', 100, 'food', now(), v_a,
      'equal', false, null, jsonb_build_array(
        jsonb_build_object('member_id', v_a, 'share_paise', 50, 'inclusion_reason', 'auto'),
        jsonb_build_object('member_id', v_a, 'share_paise', 50, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%DUPLICATE_SHARE%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B4 FAIL: duplicate participant accepted'; end if;

  -- B5: zero amount.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'zero', 0, 'food', now(), v_a,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 10, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%INVALID_AMOUNT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B5 FAIL: zero amount accepted'; end if;

  -- B5: negative amount.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'negative', -100, 'food', now(), v_a,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 10, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%INVALID_AMOUNT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B5 FAIL: negative amount accepted'; end if;

  -- B6: negative share.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'neg share', 100, 'food', now(), v_a,
      'exact', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', -100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%INVALID_SHARE%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B6 FAIL: negative share accepted'; end if;

  -- B7: under-sum.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'under', 1000, 'food', now(), v_a,
      'exact', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 999, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%SPLIT_MISMATCH%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B7 FAIL: under-sum accepted'; end if;

  -- B8: over-sum.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'over', 1000, 'food', now(), v_a,
      'exact', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 1001, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%SPLIT_MISMATCH%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B8 FAIL: over-sum accepted'; end if;

  -- B9: member of another trip.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'cross member', 100, 'food', now(), v_a,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_b, 'share_paise', 100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%SHARE_MEMBER_NOT_IN_TRIP%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B9 FAIL: cross-trip member accepted'; end if;

  -- B10: payer from another trip.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'cross payer', 100, 'food', now(), v_b,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%PAYER_NOT_IN_TRIP%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B10 FAIL: cross-trip payer accepted'; end if;

  -- B12: unknown inclusion reason.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'bad reason', 100, 'food', now(), v_a,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 100, 'inclusion_reason', 'banana')));
  exception when others then
    if sqlerrm like '%INVALID_INCLUSION_REASON%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'B12 FAIL: unknown reason accepted'; end if;

  -- A user cannot be marked assigned_placeholder.
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'not placeholder', 100, 'food', now(), v_a,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_a, 'share_paise', 100, 'inclusion_reason', 'assigned_placeholder')));
  exception when others then
    if sqlerrm like '%NOT_PLACEHOLDER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'NOT_PLACEHOLDER FAIL: user accepted as placeholder'; end if;

  -- B13: deleting the expense cascades its shares.
  select count(*) into v_shares from public.expense_shares where expense_id = v_exp.id;
  if v_shares = 0 then raise exception 'B13 setup FAIL: no shares'; end if;
  perform public.delete_expense(v_exp.id, v_exp.version);
  if exists (select 1 from public.expense_shares where expense_id = v_exp.id) then
    raise exception 'B13 FAIL: shares survived the expense delete';
  end if;

  raise notice 'PASS expense validation, cross-trip isolation and cascade';
end;
$$;

-- B14: the deferred balance trigger fires at commit time.
reset role;
do $$
declare
  v_exp    uuid;
  v_trip   uuid := current_setting('probe.trip2')::uuid;
  v_member uuid;
  v_failed boolean := false;
begin
  select id into v_member from public.trip_members where trip_id = v_trip limit 1;
  insert into public.expenses (trip_id, title, amount_paise, category, expense_at, paid_by, split_type, created_by)
  values (v_trip, 'trigger probe', 100, 'other', now(), v_member, 'equal',
          (select user_id from public.trip_members where id = v_member))
  returning id into v_exp;

  begin
    insert into public.expense_shares
      (expense_id, member_id, trip_id, share_paise, inclusion_reason, member_joined_at)
    values (v_exp, v_member, v_trip, 40, 'auto',
            (select joined_at from public.trip_members where id = v_member));
    set constraints expense_balanced immediate;
  exception when others then
    if sqlerrm like '%EXPENSE_IMBALANCED%' then v_failed := true; else raise; end if;
  end;
  set constraints all deferred;

  if not v_failed then raise exception 'B14 FAIL: unbalanced expense passed the deferred trigger'; end if;

  -- The probe expense was inserted outside the caught subtransaction; remove it.
  delete from public.expenses where id = v_exp;
  raise notice 'PASS deferred balance trigger';
end;
$$;
set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

-- ============================================================================
-- C. TIMEZONE (analytics live in the TypeScript domain tests)
-- ============================================================================
do $$
declare
  v_created record;
  v_trip    uuid;
  v_trip_row public.trips;
  v_member  uuid;
begin
  select * into v_created from public.create_trip(
    'Timezone probe', 'Audit Aman', 'X', 'Y', current_date, current_date + 1);
  v_trip := v_created.trip_id;
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();
  select * into v_trip_row from public.trips where id = v_trip;

  -- C7: change allowed before any expense.
  select * into v_trip_row from public.update_trip_settings(
    v_trip, 'Timezone probe', current_date, current_date + 1, 'INR', 'Europe/London', v_trip_row.version);
  if v_trip_row.timezone <> 'Europe/London' then raise exception 'C7 FAIL: timezone not updated'; end if;

  -- C8 after an expense -> locked.
  perform public.save_expense(v_trip, null, null, 'tz', 100, 'other', now(), v_member,
    'equal', false, null,
    jsonb_build_array(jsonb_build_object('member_id', v_member, 'share_paise', 100, 'inclusion_reason', 'auto')));

  begin
    perform public.update_trip_settings(
      v_trip, 'Timezone probe', current_date, current_date + 1, 'INR', 'Asia/Kolkata', v_trip_row.version);
    raise exception 'C8 FAIL: timezone change allowed with expenses';
  exception when others then
    if sqlerrm like '%TIMEZONE_LOCKED%' then null; else raise; end if;
  end;

  raise notice 'PASS timezone change before/after first expense';
end;
$$;

-- ============================================================================
-- F. SECURITY AND RLS SWEEP
-- ============================================================================
reset role;
do $$
declare v_leak text;
begin
  -- F11: no function in public is executable by anon.
  select string_agg(p.proname, ', ') into v_leak
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');
  if v_leak is not null then raise exception 'F11 FAIL: anon can execute: %', v_leak; end if;

  -- F10: every public function is executable by authenticated.
  select string_agg(p.proname, ', ') into v_leak
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and not has_function_privilege('authenticated', p.oid, 'execute');
  if v_leak is not null then raise exception 'F10 FAIL: authenticated cannot execute: %', v_leak; end if;

  -- anon has no table/view SELECT in public.
  select string_agg(c.relname, ', ') into v_leak
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r','v')
     and has_table_privilege('anon', c.oid, 'select');
  if v_leak is not null then raise exception 'F1 FAIL: anon can select: %', v_leak; end if;

  raise notice 'PASS grants sweep (anon denied, authenticated allowlisted)';
end;
$$;

-- F2: unauthenticated reads are denied outright.
set role anon;
do $$
declare v_failed boolean := false;
begin
  begin
    perform count(*) from public.v_trip_overview;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then raise exception 'F2 FAIL: anon could query the overview view'; end if;
  raise notice 'PASS anon reads nothing (permission denied)';
end;
$$;
reset role;

set role authenticated;
set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';  -- B, plain member of the demo
do $$
declare
  v_trip uuid := current_setting('probe.demo')::uuid;
  v_exp  uuid;
  v_row  public.expenses;
  v_failed boolean;
begin
  select id into v_exp from public.expenses where trip_id = v_trip limit 1;
  select * into v_row from public.expenses where id = v_exp;

  -- F4: direct UPDATE is denied (no write privilege, no write policy).
  v_failed := false;
  begin
    update public.expenses set title = 'hacked' where id = v_exp;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then raise exception 'F4 FAIL: member updated the expenses table directly'; end if;
  if (select title from public.expenses where id = v_exp) <> v_row.title then
    raise exception 'F4 FAIL: expense title changed';
  end if;

  -- F4: direct DELETE is denied.
  v_failed := false;
  begin
    delete from public.expenses where id = v_exp;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then raise exception 'F4 FAIL: member deleted an expense directly'; end if;
  if not exists (select 1 from public.expenses where id = v_exp) then
    raise exception 'F4 FAIL: expense disappeared';
  end if;

  -- F6: non-admin admin operation.
  v_failed := false;
  begin
    perform public.add_placeholder_member(v_trip, 'Intruder');
  exception when others then
    if sqlerrm like '%NOT_ADMIN%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'F6 FAIL: non-admin added a placeholder'; end if;

  raise notice 'PASS direct writes denied and admin ops blocked for members';
end;
$$;

-- F8: closed trips reject mutations.
do $$
declare v_trip uuid := current_setting('probe.demo')::uuid; v_failed boolean; v_member uuid;
begin
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.close_trip(v_trip);

  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();
  v_failed := false;
  begin
    perform public.save_expense(v_trip, null, null, 'closed', 100, 'food', now(), v_member,
      'equal', false, null,
      jsonb_build_array(jsonb_build_object('member_id', v_member, 'share_paise', 100, 'inclusion_reason', 'auto')));
  exception when others then
    if sqlerrm like '%TRIP_CLOSED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'F8 FAIL: mutation allowed on a closed trip'; end if;

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.reopen_trip(v_trip);
  raise notice 'PASS closed trips reject mutations';
end;
$$;

-- ============================================================================
-- H. SETTLEMENT PAYMENTS
-- ============================================================================
do $$
declare
  v_trip   uuid := current_setting('probe.demo')::uuid;
  v_member uuid;
  v_other  uuid;
  v_foreign uuid;
  v_created record;
  v_id     uuid;
  v_text   text;
  v_failed boolean;
  v_spend_before bigint;
  v_spend_after  bigint;
  v_huge   bigint := 9007199254740993;  -- 2^53 + 1
  v_huge_id uuid;
begin
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();
  select id into v_other from public.trip_members
   where trip_id = v_trip and id <> v_member limit 1;

  -- a member of a different trip
  set "request.jwt.claim.sub" = '66666666-6666-6666-6666-666666666666';
  select * into v_created from public.create_trip(
    'Foreign trip', 'Audit F', 'P', 'Q', current_date, current_date + 1);
  select id into v_foreign from public.trip_members
   where trip_id = v_created.trip_id and user_id = auth.uid();
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  select coalesce(sum(amount_paise), 0) into v_spend_before from public.expenses where trip_id = v_trip;

  -- H1: record.
  v_id := public.record_settlement(v_trip, v_member, v_other, 50);
  if not exists (select 1 from public.settlement_payments where id = v_id) then
    raise exception 'H1 FAIL: settlement not stored';
  end if;

  -- H4: total spend unchanged.
  select coalesce(sum(amount_paise), 0) into v_spend_after from public.expenses where trip_id = v_trip;
  if v_spend_after <> v_spend_before then raise exception 'H4 FAIL: settlement changed spend'; end if;

  -- H2: delete.
  perform public.delete_settlement(v_id);
  if exists (select 1 from public.settlement_payments where id = v_id) then
    raise exception 'H2 FAIL: settlement not deleted';
  end if;

  -- Invalid parties.
  v_failed := false;
  begin
    perform public.record_settlement(v_trip, v_member, v_member, 50);
  exception when others then
    if sqlerrm like '%INVALID_PARTIES%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'H1 FAIL: same-party settlement accepted'; end if;

  -- Cross-trip member.
  v_failed := false;
  begin
    perform public.record_settlement(v_trip, v_member, v_foreign, 50);
  exception when others then
    if sqlerrm like '%MEMBER_NOT_IN_TRIP%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'H1 FAIL: cross-trip settlement accepted'; end if;

  -- Precision: a 2^53+1 settlement round-trips through the text view exactly.
  v_huge_id := public.record_settlement(v_trip, v_member, v_other, v_huge);
  select amount_paise_text into v_text from public.v_settlement_payments where id = v_huge_id;
  if v_text <> v_huge::text then
    raise exception 'H1 FAIL: settlement precision lost: % vs %', v_text, v_huge;
  end if;

  raise notice 'PASS settlement record/delete, isolation and precision';
end;
$$;

-- ============================================================================
-- Global invariant: every expense still balances, every balance sums to zero.
-- ============================================================================
reset role;
do $$
declare v_bad integer;
begin
  select count(*) into v_bad from (
    select e.id
      from public.expenses e
      left join public.expense_shares s on s.expense_id = e.id
     group by e.id, e.amount_paise
    having coalesce(sum(s.share_paise), 0) <> e.amount_paise
  ) x;
  if v_bad > 0 then raise exception 'INVARIANT FAIL: % imbalanced expenses', v_bad; end if;
  raise notice 'PASS global expense balance invariant';
end;
$$;
