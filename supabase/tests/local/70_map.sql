-- ============================================================================
-- 70_map.sql
-- Coordinates on stops: RPC write path, integrity constraints, no leftover
-- overloads, membership enforcement.
-- ============================================================================

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test')
on conflict (id) do nothing;

set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_created record;
  v_trip    uuid;
  v_origin  uuid;
  v_stop    public.stops;
  v_failed  boolean;
begin
  select * into v_created from public.create_trip(
    'Map trip', 'Aman', 'Delhi', 'Jaipur', current_date, current_date + 1);
  v_trip := v_created.trip_id;
  select id into v_origin from public.stops where trip_id = v_trip and position = 0;

  -- update_stop persists coordinates
  select * into v_stop from public.update_stop(
    p_stop_id => v_origin, p_name => 'Delhi', p_lat => 28.6139, p_lng => 77.2090);
  if v_stop.lat <> 28.6139 or v_stop.lng <> 77.2090 then
    raise exception 'MAP FAIL: update_stop did not persist coordinates';
  end if;

  -- add_stop persists coordinates
  select * into v_stop from public.add_stop(
    p_trip_id => v_trip, p_after_stop_id => v_origin,
    p_name => 'Agra', p_lat => 27.1767, p_lng => 78.0081);
  if v_stop.lat <> 27.1767 or v_stop.lng <> 78.0081 then
    raise exception 'MAP FAIL: add_stop did not persist coordinates';
  end if;

  -- latitude without longitude
  v_failed := false;
  begin
    perform public.update_stop(v_origin, 'Delhi', null, null, null, null, 28.6, null);
  exception when others then
    if sqlerrm like '%INVALID_COORDINATES%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'MAP FAIL: unpaired coordinate accepted'; end if;

  -- out of range
  v_failed := false;
  begin
    perform public.update_stop(v_origin, 'Delhi', null, null, null, null, 91, 77);
  exception when others then
    if sqlerrm like '%INVALID_COORDINATES%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'MAP FAIL: latitude 91 accepted'; end if;

  -- exactly one overload each (the old signatures were dropped)
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'add_stop') <> 1 then
    raise exception 'MAP FAIL: add_stop overloads remain';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'update_stop') <> 1 then
    raise exception 'MAP FAIL: update_stop overloads remain';
  end if;

  -- a non-member cannot edit coordinates
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_failed := false;
  begin
    perform public.update_stop(v_origin, 'Hacked', null, null, null, null, 0, 0);
  exception when others then
    if sqlerrm like '%NOT_MEMBER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'MAP FAIL: outsider edited coordinates'; end if;

  raise notice 'PASS map coordinate write path';
end;
$$;

-- The table constraints hold even for a direct (privileged) write.
reset role;
do $$
declare v_trip uuid; v_failed boolean;
begin
  select id into v_trip from public.trips where name = 'Map trip';

  v_failed := false;
  begin
    insert into public.stops (trip_id, position, name, lat, lng)
    values (v_trip, 99, 'Bad pair', 10, null);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'MAP FAIL: pair constraint missing'; end if;

  v_failed := false;
  begin
    insert into public.stops (trip_id, position, name, lat, lng)
    values (v_trip, 99, 'Bad range', -91, 10);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'MAP FAIL: range constraint missing'; end if;

  raise notice 'PASS map coordinate constraints';
end;
$$;
