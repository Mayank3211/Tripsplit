-- ============================================================================
-- 0009_stop_coordinates.sql
--
-- stops.lat / stops.lng existed from 0001 but nothing could write them. This
-- migration:
--   * adds integrity constraints (both-or-neither, valid ranges)
--   * replaces add_stop / update_stop with signatures that accept coordinates
--   * DROPS the old overloads (otherwise both signatures stay executable and
--     the PostgREST resolver could pick the wrong one)
--   * re-applies the explicit grants for the new signatures
-- ============================================================================

alter table public.stops
  add constraint stops_coords_pair check ((lat is null) = (lng is null)),
  add constraint stops_lat_range  check (lat is null or (lat between -90 and 90)),
  add constraint stops_lng_range  check (lng is null or (lng between -180 and 180));

-- ---------------------------------------------------------------------------
-- add_stop (+ coordinates)
-- ---------------------------------------------------------------------------
create or replace function public.add_stop(
  p_trip_id        uuid,
  p_after_stop_id  uuid,
  p_name           text,
  p_arrival_at     timestamptz default null,
  p_departure_at   timestamptz default null,
  p_notes          text default null,
  p_mode_from_prev public.travel_mode default null,
  p_lat            double precision default null,
  p_lng            double precision default null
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
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'INVALID_COORDINATES' using errcode = 'P0001';
  end if;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'INVALID_COORDINATES' using errcode = 'P0001';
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

  insert into public.stops
    (trip_id, position, name, arrival_at, departure_at, notes, mode_from_prev, lat, lng)
  values
    (p_trip_id, v_pos, v_name, p_arrival_at, p_departure_at, p_notes, p_mode_from_prev, p_lat, p_lng)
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

-- ---------------------------------------------------------------------------
-- update_stop (+ coordinates)
-- ---------------------------------------------------------------------------
create or replace function public.update_stop(
  p_stop_id        uuid,
  p_name           text,
  p_arrival_at     timestamptz default null,
  p_departure_at   timestamptz default null,
  p_notes          text default null,
  p_mode_from_prev public.travel_mode default null,
  p_lat            double precision default null,
  p_lng            double precision default null
)
returns public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_name), '');
  v_stop public.stops;
begin
  select * into v_stop from public.stops where id = p_stop_id;
  if v_stop.id is null then
    raise exception 'STOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform public.assert_member(v_stop.trip_id);
  perform public.assert_trip_active(v_stop.trip_id);

  if v_name is null then
    raise exception 'INVALID_STOP_NAME' using errcode = 'P0001';
  end if;
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'INVALID_COORDINATES' using errcode = 'P0001';
  end if;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'INVALID_COORDINATES' using errcode = 'P0001';
  end if;

  update public.stops
     set name = v_name, arrival_at = p_arrival_at, departure_at = p_departure_at,
         notes = p_notes, mode_from_prev = p_mode_from_prev,
         lat = p_lat, lng = p_lng
   where id = p_stop_id
  returning * into v_stop;

  return v_stop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Remove the old overloads, then grant the new ones.
-- ---------------------------------------------------------------------------
drop function public.add_stop(uuid, uuid, text, timestamptz, timestamptz, text, public.travel_mode);
drop function public.update_stop(uuid, text, timestamptz, timestamptz, text, public.travel_mode);

revoke execute on function public.add_stop(uuid, uuid, text, timestamptz, timestamptz, text, public.travel_mode, double precision, double precision) from public, anon;
revoke execute on function public.update_stop(uuid, text, timestamptz, timestamptz, text, public.travel_mode, double precision, double precision) from public, anon;

grant execute on function public.add_stop(uuid, uuid, text, timestamptz, timestamptz, text, public.travel_mode, double precision, double precision) to authenticated;
grant execute on function public.update_stop(uuid, text, timestamptz, timestamptz, text, public.travel_mode, double precision, double precision) to authenticated;
