-- ============================================================================
-- 50_packing.sql
-- Packing checklist: RLS, RPC authorization, version CAS, assignment rules,
-- packed-state consistency and cascade.
-- ============================================================================

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.test')
on conflict (id) do nothing;

set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_created record;
  v_trip    uuid;
  v_a       uuid;
  v_b       uuid;
  v_c       uuid;
  v_item    public.packing_items;
  v_after   public.packing_items;
  v_failed  boolean;
  v_count   bigint;
begin
  select * into v_created from public.create_trip(
    'Packing trip', 'Aman', 'Delhi', 'Jaipur', current_date, current_date + 1);
  v_trip := v_created.trip_id;
  perform set_config('probe.pack_trip', v_trip::text, false);
  select id into v_a from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_b := (public.join_trip_by_code(v_created.join_code, 'Bhavna')).id;
  set "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  -- C is not a member of the packing trip, but is a member of their own one.
  select * into v_created from public.create_trip(
    'C trip', 'Chirag', 'Pune', 'Mumbai', current_date, current_date + 1);
  select id into v_c from public.trip_members where trip_id = v_created.trip_id and user_id = auth.uid();
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  -- add with an assignee
  select * into v_item from public.add_packing_item(v_trip, '  Passport  ', 'documents', v_b);
  if v_item.title <> 'Passport' or v_item.category <> 'documents'
     or v_item.assigned_member_id <> v_b or v_item.is_packed then
    raise exception 'PACK FAIL: item not stored correctly';
  end if;
  perform set_config('probe.pack_item', v_item.id::text, false);
  perform set_config('probe.pack_b', v_b::text, false);

  -- B (a member) can read it and packs it
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  select count(*) into v_count from public.packing_items where trip_id = v_trip;
  if v_count <> 1 then raise exception 'PACK FAIL: member cannot read (saw %)', v_count; end if;

  select * into v_item from public.set_packing_item_packed(v_item.id, true, v_item.version);
  if not v_item.is_packed or v_item.packed_by <> v_b or v_item.packed_at is null then
    raise exception 'PACK FAIL: packed audit trail wrong';
  end if;

  -- A tries to pack with the stale version: must lose and change nothing
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  v_failed := false;
  begin
    perform public.set_packing_item_packed(v_item.id, false, 1);
  exception when others then
    if sqlerrm like '%PACKING_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: stale pack overwrote the winner'; end if;

  select * into v_after from public.packing_items where id = v_item.id;
  if not v_after.is_packed or v_after.packed_by <> v_b then
    raise exception 'PACK FAIL: loser changed the row';
  end if;

  -- stale edit also loses
  v_failed := false;
  begin
    perform public.update_packing_item(v_item.id, 'Stale title', 'essentials', null, 1);
  exception when others then
    if sqlerrm like '%PACKING_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: stale edit accepted'; end if;
  if (select title from public.packing_items where id = v_item.id) = 'Stale title' then
    raise exception 'PACK FAIL: stale title persisted';
  end if;

  -- assignee must belong to the trip
  v_failed := false;
  begin
    perform public.update_packing_item(v_item.id, 'Passport', 'documents', v_c, v_after.version);
  exception when others then
    if sqlerrm like '%MEMBER_NOT_IN_TRIP%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: foreign assignee accepted'; end if;

  -- non-member: zero rows and no RPC
  set "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  select count(*) into v_count from public.packing_items;
  if v_count <> 0 then raise exception 'PACK FAIL: outsider saw % rows', v_count; end if;

  v_failed := false;
  begin
    perform public.add_packing_item(v_trip, 'Intruder', 'essentials', null);
  exception when others then
    if sqlerrm like '%NOT_MEMBER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: outsider added an item'; end if;

  -- direct writes are denied even for a member
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_failed := false;
  begin
    insert into public.packing_items (trip_id, title, created_by_member)
    values (v_trip, 'Direct', v_b);
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then raise exception 'PACK FAIL: direct insert allowed'; end if;

  -- closed trip rejects writes
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  perform public.close_trip(v_trip);
  v_failed := false;
  begin
    perform public.add_packing_item(v_trip, 'Closed', 'essentials', null);
  exception when others then
    if sqlerrm like '%TRIP_CLOSED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: write allowed on a closed trip'; end if;
  perform public.reopen_trip(v_trip);

  -- delete with CAS
  select * into v_after from public.packing_items where id = v_item.id;
  v_failed := false;
  begin
    perform public.delete_packing_item(v_item.id, v_after.version - 1);
  exception when others then
    if sqlerrm like '%PACKING_CONFLICT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'PACK FAIL: stale delete accepted'; end if;
  perform public.delete_packing_item(v_item.id, v_after.version);
  if exists (select 1 from public.packing_items where id = v_item.id) then
    raise exception 'PACK FAIL: item survived delete';
  end if;

  raise notice 'PASS packing RLS, CAS and authorization';
end;
$$;

-- Packed-state consistency is enforced by the table itself.
reset role;
do $$
declare v_trip uuid := current_setting('probe.pack_trip')::uuid;
        v_member uuid := current_setting('probe.pack_b')::uuid;
        v_failed boolean;
begin
  v_failed := false;
  begin
    insert into public.packing_items (trip_id, title, is_packed, created_by_member)
    values (v_trip, 'Inconsistent', true, v_member);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'PACK FAIL: packed without audit trail accepted'; end if;
  raise notice 'PASS packed-state consistency constraint';
end;
$$;

-- Trip cascade removes packing rows without being blocked by member FKs.
do $$
declare v_trip uuid := current_setting('probe.pack_trip')::uuid;
begin
  insert into public.packing_items (trip_id, title, created_by_member)
  values (v_trip, 'Cascade me', current_setting('probe.pack_b')::uuid);
  delete from public.trips where id = v_trip;
  if exists (select 1 from public.packing_items where trip_id = v_trip) then
    raise exception 'PACK FAIL: orphaned packing items after trip delete';
  end if;
  raise notice 'PASS packing rows cascade with the trip';
end;
$$;
