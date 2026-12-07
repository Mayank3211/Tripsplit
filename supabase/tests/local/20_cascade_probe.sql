-- ============================================================================
-- LOCAL DELETE/CASCADE PROBE (not a migration)
-- Creates a scratch trip for a second user, deletes it as the owner role and
-- verifies nothing was orphaned. This one COMMITS by design, so it uses its
-- own scratch trip and leaves the demo trip untouched.
-- ============================================================================

insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222222', 'mallory@example.test')
on conflict (id) do nothing;

set role authenticated;
set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_created record;
  v_trip uuid;
begin
  select * into v_created
    from public.create_trip(
      p_name => 'Scratch cascade test',
      p_display_name => 'Mallory',
      p_origin => 'A',
      p_destination => 'B',
      p_start_date => current_date,
      p_end_date => current_date + 2
    );
  v_trip := v_created.trip_id;
  perform set_config('probe.scratch_trip', v_trip::text, false);
  raise notice 'scratch trip % created', v_trip;
end;
$$;

reset role;

begin;
delete from public.trips where id = current_setting('probe.scratch_trip')::uuid;
commit;

do $$
declare
  v_trip uuid := current_setting('probe.scratch_trip')::uuid;
  v_left integer;
begin
  select (select count(*) from public.expenses where trip_id = v_trip)
       + (select count(*) from public.expense_shares where trip_id = v_trip)
       + (select count(*) from public.trip_members where trip_id = v_trip)
       + (select count(*) from public.stops where trip_id = v_trip)
       + (select count(*) from public.activity_log where trip_id = v_trip)
    into v_left;

  if v_left <> 0 then
    raise exception 'FAIL: % rows left after trip cascade', v_left;
  end if;
  if exists (select 1 from public.trips where id = v_trip) then
    raise exception 'FAIL: trip still present';
  end if;
  raise notice 'PASS trip delete cascaded with no orphans';
end;
$$;

select '20_cascade_probe complete' as result;
