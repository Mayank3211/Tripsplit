-- ============================================================================
-- 0008_route_leg_invariant.sql
--
-- `mode_from_prev` describes the leg INTO a stop. The first stop has no
-- incoming leg, so it must never carry one - otherwise reordering or deleting
-- the origin leaves a stale mode attached to the new origin.
--
-- This re-defines the three route mutators with that invariant enforced after
-- every change. ROUTE_TOO_SHORT (0007) is preserved.
-- ============================================================================
create or replace function public.add_stop(
  p_trip_id        uuid,
  p_after_stop_id  uuid,
  p_name           text,
  p_arrival_at     timestamptz default null,
  p_departure_at   timestamptz default null,
  p_notes          text default null,
  p_mode_from_prev public.travel_mode default null
)
returns public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_name   text := nullif(btrim(p_name), '');
  v_pos    integer;
  v_stop   public.stops;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  if v_name is null then
    raise exception 'INVALID_STOP_NAME' using errcode = 'P0001';
  end if;

  if p_after_stop_id is null then
    v_pos := 0;
  else
    select s.position + 1 into v_pos
      from public.stops s
     where s.id = p_after_stop_id and s.trip_id = p_trip_id;
    if v_pos is null then
      raise exception 'INVALID_STOP' using errcode = 'P0001';
    end if;
  end if;

  update public.stops s set position = s.position + 1
   where s.trip_id = p_trip_id and s.position >= v_pos;

  insert into public.stops (trip_id, position, name, arrival_at, departure_at, notes, mode_from_prev)
  values (p_trip_id, v_pos, v_name, p_arrival_at, p_departure_at, p_notes, p_mode_from_prev)
  returning * into v_stop;

  -- The origin has no incoming leg.
  update public.stops s set mode_from_prev = null
   where s.trip_id = p_trip_id and s.position = 0
     and s.mode_from_prev is not null;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member, 'stop.added', jsonb_build_object('name', v_name));
  return v_stop;
end;
$$;

create or replace function public.delete_stop(p_stop_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stop   public.stops;
  v_member uuid;
  v_count  integer;
begin
  select * into v_stop from public.stops s where s.id = p_stop_id;
  if v_stop.id is null then
    raise exception 'STOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_stop.trip_id);
  perform public.assert_trip_active(v_stop.trip_id);

  select count(*)::integer into v_count
    from public.stops s where s.trip_id = v_stop.trip_id;

  if v_count <= 2 then
    raise exception 'ROUTE_TOO_SHORT' using errcode = 'P0001';
  end if;

  delete from public.stops s where s.id = p_stop_id;

  update public.stops s set position = s.position - 1
   where s.trip_id = v_stop.trip_id and s.position > v_stop.position;

  -- If the origin was removed, the new origin has no incoming leg.
  update public.stops s set mode_from_prev = null
   where s.trip_id = v_stop.trip_id and s.position = 0
     and s.mode_from_prev is not null;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_stop.trip_id, v_member, 'stop.deleted', jsonb_build_object('name', v_stop.name));
end;
$$;

create or replace function public.reorder_stops(p_trip_id uuid, p_ordered_ids uuid[])
returns setof public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_count  integer;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  select count(*)::integer into v_count from public.stops where trip_id = p_trip_id;

  if p_ordered_ids is null
     or array_length(p_ordered_ids, 1) is null
     or array_length(p_ordered_ids, 1) <> v_count
     or (select count(distinct x) from unnest(p_ordered_ids) as x) <> v_count
     or exists (
          select 1 from unnest(p_ordered_ids) as u(id)
           where not exists (
             select 1 from public.stops s where s.id = u.id and s.trip_id = p_trip_id
           )
        )
  then
    raise exception 'ROUTE_CONFLICT' using errcode = 'P0001';
  end if;

  update public.stops s
     set position = u.ord - 1
    from unnest(p_ordered_ids) with ordinality as u(id, ord)
   where s.id = u.id and s.trip_id = p_trip_id;

  -- The new origin has no incoming leg.
  update public.stops s set mode_from_prev = null
   where s.trip_id = p_trip_id and s.position = 0
     and s.mode_from_prev is not null;

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_member, 'route.reordered');

  return query select * from public.stops where trip_id = p_trip_id order by position;
end;
$$;

revoke execute on function public.add_stop(uuid,uuid,text,timestamptz,timestamptz,text,public.travel_mode) from public, anon;
revoke execute on function public.delete_stop(uuid) from public, anon;
revoke execute on function public.reorder_stops(uuid,uuid[]) from public, anon;

grant execute on function public.add_stop(uuid,uuid,text,timestamptz,timestamptz,text,public.travel_mode) to authenticated;
grant execute on function public.delete_stop(uuid) to authenticated;
grant execute on function public.reorder_stops(uuid,uuid[]) to authenticated;
