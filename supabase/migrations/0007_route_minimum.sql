-- ============================================================================
-- 0007_route_minimum.sql
--
-- A trip's origin and destination are DERIVED from its first and last stop.
-- Deleting down to one stop would silently destroy that source of truth, so
-- the route is never allowed to fall below two stops.
-- ============================================================================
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

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_stop.trip_id, v_member, 'stop.deleted', jsonb_build_object('name', v_stop.name));
end;
$$;

revoke execute on function public.delete_stop(uuid) from public, anon;
grant execute on function public.delete_stop(uuid) to authenticated;
