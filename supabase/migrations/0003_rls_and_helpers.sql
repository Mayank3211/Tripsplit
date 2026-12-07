-- ============================================================================
-- 0003_rls_and_helpers.sql
--
-- Clients are READ-ONLY. There is exactly one SELECT policy per table and
-- zero INSERT/UPDATE/DELETE policies. Every mutation goes through a
-- SECURITY DEFINER RPC in 0004 that re-verifies the caller.
--
-- Helpers are SECURITY DEFINER + STABLE + search_path='' so that policy
-- evaluation cannot recurse through trip_members' own RLS.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Read helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_trip_member(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.trip_members m
     where m.trip_id = p_trip_id
       and m.user_id = auth.uid()
  );
$$;

create or replace function public.is_trip_admin(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.trip_members m
     where m.trip_id = p_trip_id
       and m.user_id = auth.uid()
       and m.role = 'admin'
  );
$$;

create or replace function public.current_member_id(p_trip_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
    from public.trip_members m
   where m.trip_id = p_trip_id
     and m.user_id = auth.uid()
   limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Assertion helpers used by every RPC
-- ---------------------------------------------------------------------------
create or replace function public.assert_member(p_trip_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member_id uuid;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select m.id into v_member_id
    from public.trip_members m
   where m.trip_id = p_trip_id
     and m.user_id = auth.uid();

  if v_member_id is null then
    raise exception 'NOT_MEMBER' using errcode = '42501';
  end if;

  return v_member_id;
end;
$$;

create or replace function public.assert_admin(p_trip_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member_id uuid;
begin
  v_member_id := public.assert_member(p_trip_id);

  if not exists (
    select 1 from public.trip_members m
     where m.id = v_member_id and m.role = 'admin'
  ) then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  return v_member_id;
end;
$$;

create or replace function public.assert_trip_active(p_trip_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.trips t
     where t.id = p_trip_id and t.status = 'active'
  ) then
    raise exception 'TRIP_CLOSED' using errcode = 'P0001';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: SELECT only
-- ---------------------------------------------------------------------------
alter table public.trips               enable row level security;
alter table public.trip_members        enable row level security;
alter table public.stops               enable row level security;
alter table public.expenses            enable row level security;
alter table public.expense_shares      enable row level security;
alter table public.settlement_payments enable row level security;
alter table public.activity_log        enable row level security;

create policy trips_select on public.trips
  for select to authenticated
  using (public.is_trip_member(id));

create policy trip_members_select on public.trip_members
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy stops_select on public.stops
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy expenses_select on public.expenses
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy expense_shares_select on public.expense_shares
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy settlement_payments_select on public.settlement_payments
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy activity_log_select on public.activity_log
  for select to authenticated
  using (public.is_trip_member(trip_id));

-- No INSERT/UPDATE/DELETE policies exist anywhere: direct writes are denied
-- by default, including inserts into expense_shares.

-- ---------------------------------------------------------------------------
-- Privileges for the read path
-- ---------------------------------------------------------------------------
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select on public.trips, public.trip_members, public.stops,
                public.expenses, public.expense_shares,
                public.settlement_payments, public.activity_log
  to authenticated;

grant select on public.v_expenses, public.v_expense_shares,
                public.v_settlement_payments, public.v_trip_overview
  to authenticated;
