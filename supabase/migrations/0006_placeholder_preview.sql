-- ============================================================================
-- 0006_placeholder_preview.sql
--
-- The invite page needs to show UNCLAIMED placeholders so a visitor can pick
-- the one that is actually them. Members cannot read trip_members before they
-- join (RLS), so this narrow SECURITY DEFINER function exposes the minimum:
-- a member id and a display name, for one trip, only when the caller already
-- knows that trip's invite code.
--
-- It deliberately exposes no money, no join instants and no user ids.
-- ============================================================================
create or replace function public.preview_placeholders_by_code(p_code text)
returns table (
  member_id    uuid,
  display_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_trip uuid;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select t.id into v_trip
    from public.trips t
   where upper(t.join_code) = upper(btrim(p_code));

  if v_trip is null then
    raise exception 'INVALID_CODE' using errcode = 'P0001';
  end if;

  return query
    select m.id, m.display_name
      from public.trip_members m
     where m.trip_id = v_trip
       and m.member_type = 'placeholder'
       and m.user_id is null
       and m.left_at is null
     order by m.created_at asc;
end;
$$;

revoke execute on function public.preview_placeholders_by_code(text) from public, anon;
grant execute on function public.preview_placeholders_by_code(text) to authenticated;
