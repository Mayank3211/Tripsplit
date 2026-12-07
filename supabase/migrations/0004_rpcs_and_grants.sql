-- ============================================================================
-- 0004_rpcs_and_grants.sql
--
-- The entire mutation surface. Every function is:
--   * SECURITY DEFINER (so it can bypass RLS after doing its own checks)
--   * SET search_path = '' (no search-path hijacking; all names qualified)
--   * explicit about auth.uid(), membership, role and trip status
--   * granted to `authenticated` only (see tail of file)
--
-- No RPC returns a money value; money is read through the v_* views as TEXT.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- Trip preview (safe subset for the invite page, before joining)
-- ---------------------------------------------------------------------------
create or replace function public.preview_trip_by_code(p_code text)
returns table (
  trip_id      uuid,
  name         text,
  start_date   date,
  end_date     date,
  currency     char(3),
  timezone     text,
  member_count integer,
  status       public.trip_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select t.* into v_trip
    from public.trips t
   where upper(t.join_code) = upper(btrim(p_code));

  if v_trip.id is null then
    raise exception 'INVALID_CODE' using errcode = 'P0001';
  end if;

  return query
    select v_trip.id, v_trip.name, v_trip.start_date, v_trip.end_date,
           v_trip.currency, v_trip.timezone,
           (select count(*)::integer from public.trip_members m where m.trip_id = v_trip.id),
           v_trip.status;
end;
$$;


-- ---------------------------------------------------------------------------
-- create_trip
-- Seeds the route with exactly two stops (origin, destination). There are no
-- origin/destination columns on trips — the route is the single source.
-- ---------------------------------------------------------------------------
create or replace function public.create_trip(
  p_name          text,
  p_display_name  text,
  p_origin        text,
  p_destination   text,
  p_start_date    date,
  p_end_date      date,
  p_first_mode    public.travel_mode default 'car',
  p_currency      char(3) default 'INR',
  p_timezone      text default 'Asia/Kolkata'
)
returns table (trip_id uuid, join_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_name     text := nullif(btrim(p_name), '');
  v_display  text := nullif(btrim(p_display_name), '');
  v_origin   text := nullif(btrim(p_origin), '');
  v_dest     text := nullif(btrim(p_destination), '');
  v_trip     public.trips;
  v_attempts integer := 0;
  v_admin_id uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if v_name is null then raise exception 'INVALID_NAME' using errcode = 'P0001'; end if;
  if v_display is null then raise exception 'INVALID_DISPLAY_NAME' using errcode = 'P0001'; end if;
  if v_origin is null or v_dest is null then
    raise exception 'INVALID_ROUTE' using errcode = 'P0001';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'INVALID_DATES' using errcode = 'P0001';
  end if;

  loop
    v_attempts := v_attempts + 1;
    begin
      insert into public.trips (name, start_date, end_date, currency, timezone, created_by)
      values (v_name, p_start_date, p_end_date,
              coalesce(p_currency, 'INR'), coalesce(p_timezone, 'Asia/Kolkata'), v_uid)
      returning * into v_trip;
      exit;
    exception when unique_violation then
      if v_attempts >= 5 then
        raise exception 'JOIN_CODE_EXHAUSTED' using errcode = 'P0001';
      end if;
    end;
  end loop;

  insert into public.trip_members (trip_id, user_id, member_type, display_name, role, joined_at)
  values (v_trip.id, v_uid, 'user', v_display, 'admin', now())
  returning id into v_admin_id;

  insert into public.stops (trip_id, position, name, mode_from_prev)
  values (v_trip.id, 0, v_origin, null),
         (v_trip.id, 1, v_dest, coalesce(p_first_mode, 'car'::public.travel_mode));

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_trip.id, v_admin_id, 'trip.created', jsonb_build_object('name', v_name));

  return query select v_trip.id, v_trip.join_code;
end;
$$;


-- ---------------------------------------------------------------------------
-- join_trip_by_code
-- ---------------------------------------------------------------------------
create or replace function public.join_trip_by_code(
  p_code         text,
  p_display_name text
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := nullif(btrim(p_display_name), '');
  v_trip   public.trips;
  v_member public.trip_members;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'INVALID_DISPLAY_NAME' using errcode = 'P0001';
  end if;

  select t.* into v_trip
    from public.trips t
   where upper(t.join_code) = upper(btrim(p_code));

  if v_trip.id is null then
    raise exception 'INVALID_CODE' using errcode = 'P0001';
  end if;
  if v_trip.status <> 'active' then
    raise exception 'TRIP_CLOSED' using errcode = 'P0001';
  end if;

  begin
    insert into public.trip_members (trip_id, user_id, member_type, display_name, role, joined_at)
    values (v_trip.id, v_uid, 'user', v_name, 'member', now())
    returning * into v_member;
  exception when unique_violation then
    raise exception 'ALREADY_MEMBER' using errcode = 'P0001';
  end;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_trip.id, v_member.id, 'member.joined', jsonb_build_object('name', v_name));

  return v_member;
end;
$$;


-- ---------------------------------------------------------------------------
-- claim_placeholder
-- Keeps the SAME trip_members.id, so every historical share and paid_by row
-- stays attached. The claim instant becomes the member's joined_at.
-- ---------------------------------------------------------------------------
create or replace function public.claim_placeholder(
  p_member_id    uuid,
  p_code         text,
  p_display_name text default null
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := nullif(btrim(p_display_name), '');
  v_trip   public.trips;
  v_member public.trip_members;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select t.* into v_trip
    from public.trips t
   where upper(t.join_code) = upper(btrim(p_code));

  if v_trip.id is null then
    raise exception 'INVALID_CODE' using errcode = 'P0001';
  end if;
  if v_trip.status <> 'active' then
    raise exception 'TRIP_CLOSED' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.trip_members m
              where m.trip_id = v_trip.id and m.user_id = v_uid) then
    raise exception 'ALREADY_MEMBER' using errcode = 'P0001';
  end if;

  update public.trip_members m
     set user_id      = v_uid,
         member_type  = 'user',
         joined_at    = now(),
         claimed_at   = now(),
         display_name = coalesce(v_name, m.display_name)
   where m.id = p_member_id
     and m.trip_id = v_trip.id
     and m.member_type = 'placeholder'
     and m.user_id is null
  returning * into v_member;

  if v_member.id is null then
    raise exception 'PLACEHOLDER_ALREADY_CLAIMED' using errcode = 'P0001';
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_trip.id, v_member.id, 'member.claimed',
          jsonb_build_object('name', v_member.display_name));

  return v_member;
end;
$$;


-- ---------------------------------------------------------------------------
-- add_placeholder_member
-- Placeholders have NO joined_at: they are never automatically eligible.
-- ---------------------------------------------------------------------------
create or replace function public.add_placeholder_member(
  p_trip_id      uuid,
  p_display_name text
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid;
  v_name   text := nullif(btrim(p_display_name), '');
  v_member public.trip_members;
begin
  v_admin := public.assert_admin(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  if v_name is null then
    raise exception 'INVALID_DISPLAY_NAME' using errcode = 'P0001';
  end if;

  insert into public.trip_members (trip_id, user_id, member_type, display_name, role, joined_at)
  values (p_trip_id, null, 'placeholder', v_name, 'member', null)
  returning * into v_member;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_admin, 'placeholder.added', jsonb_build_object('name', v_name));

  return v_member;
end;
$$;


-- ---------------------------------------------------------------------------
-- Membership admin
-- ---------------------------------------------------------------------------
create or replace function public.rename_member(p_member_id uuid, p_display_name text)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_name   text := nullif(btrim(p_display_name), '');
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if v_target.id is null then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0001';
  end if;

  if not (public.is_trip_admin(v_target.trip_id) or v_target.user_id = auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'INVALID_DISPLAY_NAME' using errcode = 'P0001';
  end if;

  update public.trip_members set display_name = v_name
   where id = p_member_id returning * into v_target;
  return v_target;
end;
$$;

create or replace function public.set_member_role(p_member_id uuid, p_role public.member_role)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_admin  uuid;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if v_target.id is null then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_admin := public.assert_admin(v_target.trip_id);

  if v_target.role = 'admin' and p_role = 'member' then
    if (select count(*) from public.trip_members
         where trip_id = v_target.trip_id and role = 'admin') <= 1 then
      raise exception 'LAST_ADMIN' using errcode = 'P0001';
    end if;
  end if;

  update public.trip_members set role = p_role
   where id = p_member_id returning * into v_target;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_target.trip_id, v_admin, 'member.role_changed',
          jsonb_build_object('member', v_target.display_name, 'role', p_role));

  return v_target;
end;
$$;

create or replace function public.mark_member_left(p_member_id uuid, p_left_at timestamptz default null)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_admin  uuid;
  v_left   timestamptz := coalesce(p_left_at, now());
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if v_target.id is null then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform public.assert_trip_active(v_target.trip_id);

  if not (public.is_trip_admin(v_target.trip_id) or v_target.user_id = auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if v_target.member_type = 'placeholder' then
    raise exception 'PLACEHOLDER_HAS_NO_WINDOW' using errcode = 'P0001';
  end if;
  if v_target.joined_at is null or v_left < v_target.joined_at then
    raise exception 'INVALID_LEFT_AT' using errcode = 'P0001';
  end if;

  update public.trip_members set left_at = v_left
   where id = p_member_id returning * into v_target;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_target.trip_id, public.current_member_id(v_target.trip_id), 'member.left',
          jsonb_build_object('member', v_target.display_name));

  return v_target;
end;
$$;

create or replace function public.reactivate_member(p_member_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if v_target.id is null then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform public.assert_trip_active(v_target.trip_id);

  if not (public.is_trip_admin(v_target.trip_id) or v_target.user_id = auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  update public.trip_members set left_at = null
   where id = p_member_id returning * into v_target;
  return v_target;
end;
$$;

create or replace function public.rotate_join_code(p_trip_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
  v_code  text;
  v_try   integer := 0;
begin
  v_admin := public.assert_admin(p_trip_id);

  loop
    v_try := v_try + 1;
    v_code := public.generate_join_code();
    begin
      update public.trips set join_code = v_code, updated_at = now()
       where id = p_trip_id;
      exit;
    exception when unique_violation then
      if v_try >= 5 then raise exception 'JOIN_CODE_EXHAUSTED'; end if;
    end;
  end loop;

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_admin, 'trip.code_rotated');

  return v_code;
end;
$$;


-- ---------------------------------------------------------------------------
-- Route
-- ---------------------------------------------------------------------------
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

  update public.stops set position = position + 1
   where trip_id = p_trip_id and position >= v_pos;

  insert into public.stops (trip_id, position, name, arrival_at, departure_at, notes, mode_from_prev)
  values (p_trip_id, v_pos, v_name, p_arrival_at, p_departure_at, p_notes, p_mode_from_prev)
  returning * into v_stop;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member, 'stop.added', jsonb_build_object('name', v_name));
  return v_stop;
end;
$$;

create or replace function public.update_stop(
  p_stop_id        uuid,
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

  update public.stops
     set name = v_name, arrival_at = p_arrival_at, departure_at = p_departure_at,
         notes = p_notes, mode_from_prev = p_mode_from_prev
   where id = p_stop_id
  returning * into v_stop;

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
begin
  select * into v_stop from public.stops where id = p_stop_id;
  if v_stop.id is null then
    raise exception 'STOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_stop.trip_id);
  perform public.assert_trip_active(v_stop.trip_id);

  delete from public.stops where id = p_stop_id;

  update public.stops set position = position - 1
   where trip_id = v_stop.trip_id and position > v_stop.position;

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

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_member, 'route.reordered');

  return query select * from public.stops where trip_id = p_trip_id order by position;
end;
$$;


-- ---------------------------------------------------------------------------
-- save_expense
--
-- Version CAS: a stale p_expected_version NEVER overwrites; it raises
-- EXPENSE_CONFLICT with the current version in DETAIL.
--
-- Share validation is done against the LIVE member rows; snapshots are
-- written from them, never from client input.
-- ---------------------------------------------------------------------------
create or replace function public.save_expense(
  p_trip_id          uuid,
  p_expense_id       uuid,
  p_expected_version integer,
  p_title            text,
  p_amount_paise     bigint,
  p_category         public.expense_category,
  p_expense_at       timestamptz,
  p_paid_by          uuid,
  p_split_type       public.split_type,
  p_is_fixed         boolean,
  p_notes            text,
  p_shares           jsonb
)
returns table (id uuid, version integer, updated_at timestamptz, has_override boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member     uuid;
  v_admin      boolean;
  v_title      text := nullif(btrim(p_title), '');
  v_expense    public.expenses;
  v_current    public.expenses;
  v_share      record;
  v_m          public.trip_members;
  v_reason     public.inclusion_reason;
  v_joined     timestamptz;
  v_left       timestamptz;
  v_in_window  boolean;
  v_sum        bigint := 0;
  v_count      integer := 0;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);
  v_admin := public.is_trip_admin(p_trip_id);

  if v_title is null then raise exception 'INVALID_TITLE' using errcode = 'P0001'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'INVALID_AMOUNT' using errcode = 'P0001';
  end if;
  if p_expense_at is null then raise exception 'INVALID_EXPENSE_TIME' using errcode = 'P0001'; end if;
  if p_category is null then raise exception 'INVALID_CATEGORY' using errcode = 'P0001'; end if;
  if p_split_type is null then raise exception 'INVALID_SPLIT_TYPE' using errcode = 'P0001'; end if;
  if p_shares is null or jsonb_typeof(p_shares) <> 'array'
     or jsonb_array_length(p_shares) = 0 then
    raise exception 'NO_PARTICIPANTS' using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.trip_members m
                  where m.id = p_paid_by and m.trip_id = p_trip_id) then
    raise exception 'PAYER_NOT_IN_TRIP' using errcode = 'P0001';
  end if;

  -- ---- insert or CAS update ------------------------------------------------
  if p_expense_id is null then
    insert into public.expenses
      (trip_id, title, amount_paise, category, expense_at, paid_by,
       split_type, is_fixed, notes, created_by)
    values
      (p_trip_id, v_title, p_amount_paise, p_category, p_expense_at, p_paid_by,
       p_split_type, coalesce(p_is_fixed, false), p_notes, auth.uid())
    returning * into v_expense;
  else
    update public.expenses e
       set title = v_title,
           amount_paise = p_amount_paise,
           category = p_category,
           expense_at = p_expense_at,
           paid_by = p_paid_by,
           split_type = p_split_type,
           is_fixed = coalesce(p_is_fixed, false),
           notes = p_notes,
           version = e.version + 1,
           updated_at = now()
     where e.id = p_expense_id
       and e.trip_id = p_trip_id
       and e.version = p_expected_version
    returning * into v_expense;

    if v_expense.id is null then
      select * into v_current from public.expenses e
       where e.id = p_expense_id and e.trip_id = p_trip_id;
      if v_current.id is null then
        raise exception 'EXPENSE_NOT_FOUND' using errcode = 'P0001';
      end if;
      raise exception 'EXPENSE_CONFLICT'
        using errcode = 'P0001',
              detail = format('current_version=%s', v_current.version);
    end if;

    delete from public.expense_shares where expense_id = v_expense.id;
  end if;

  -- ---- shares --------------------------------------------------------------
  for v_share in
    select x.member_id, x.share_paise, x.inclusion_reason
      from jsonb_to_recordset(p_shares)
        as x(member_id uuid, share_paise bigint, inclusion_reason text)
  loop
    if v_share.member_id is null then
      raise exception 'INVALID_SHARE' using errcode = 'P0001';
    end if;
    if v_share.share_paise is null or v_share.share_paise < 0 then
      raise exception 'INVALID_SHARE' using errcode = 'P0001';
    end if;

    select * into v_m from public.trip_members m
     where m.id = v_share.member_id and m.trip_id = p_trip_id;
    if v_m.id is null then
      raise exception 'SHARE_MEMBER_NOT_IN_TRIP' using errcode = 'P0001';
    end if;

    begin
      v_reason := coalesce(nullif(v_share.inclusion_reason, ''), 'auto')::public.inclusion_reason;
    exception when invalid_text_representation then
      raise exception 'INVALID_INCLUSION_REASON' using errcode = 'P0001';
    end;

    if v_m.member_type = 'placeholder' then
      if v_reason = 'auto' then
        raise exception 'PLACEHOLDER_NOT_AUTO' using errcode = 'P0001';
      end if;
      if v_reason <> 'assigned_placeholder' then
        raise exception 'PLACEHOLDER_REQUIRES_ASSIGNMENT' using errcode = 'P0001';
      end if;
      v_joined := null;   -- never invent a join instant for a placeholder
      v_left   := null;
    else
      if v_reason = 'assigned_placeholder' then
        raise exception 'NOT_PLACEHOLDER' using errcode = 'P0001';
      end if;

      v_in_window := v_m.joined_at is not null
                     and v_m.joined_at <= p_expense_at
                     and (v_m.left_at is null or v_m.left_at > p_expense_at);

      if v_in_window then
        v_reason := 'auto';                 -- normalise false overrides
      elsif v_reason = 'auto' then
        raise exception 'INELIGIBLE_AUTO_SHARE'
          using errcode = 'P0001',
                detail = format('member=%s joined_at=%s left_at=%s',
                                v_m.display_name, v_m.joined_at, v_m.left_at);
      end if;

      v_joined := v_m.joined_at;
      v_left   := v_m.left_at;
    end if;

    if v_reason in ('override', 'assigned_placeholder') and not v_admin then
      raise exception 'OVERRIDE_REQUIRES_ADMIN' using errcode = '42501';
    end if;

    begin
      insert into public.expense_shares
        (expense_id, member_id, trip_id, share_paise, inclusion_reason,
         member_joined_at, member_left_at)
      values
        (v_expense.id, v_share.member_id, p_trip_id, v_share.share_paise, v_reason,
         v_joined, v_left);
    exception when unique_violation then
      raise exception 'DUPLICATE_SHARE' using errcode = 'P0001';
    end;

    v_sum := v_sum + v_share.share_paise;
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'NO_PARTICIPANTS' using errcode = 'P0001';
  end if;

  if v_sum <> p_amount_paise then
    raise exception 'SPLIT_MISMATCH'
      using errcode = 'P0001',
            detail = format('shares=%s amount=%s diff=%s',
                            v_sum, p_amount_paise, p_amount_paise - v_sum);
  end if;

  update public.expenses e
     set has_override = exists (
           select 1 from public.expense_shares s
            where s.expense_id = e.id and s.inclusion_reason <> 'auto'
         )
   where e.id = v_expense.id
  returning * into v_expense;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member,
          case when p_expense_id is null then 'expense.created' else 'expense.updated' end,
          jsonb_build_object('expense_id', v_expense.id, 'title', v_title,
                             'amount_paise', p_amount_paise, 'version', v_expense.version));

  return query select v_expense.id, v_expense.version, v_expense.updated_at, v_expense.has_override;
end;
$$;


create or replace function public.delete_expense(p_expense_id uuid, p_expected_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.expenses;
  v_member  uuid;
begin
  select * into v_expense from public.expenses where id = p_expense_id;
  if v_expense.id is null then
    raise exception 'EXPENSE_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_expense.trip_id);
  perform public.assert_trip_active(v_expense.trip_id);

  delete from public.expenses
   where id = p_expense_id
     and trip_id = v_expense.trip_id
     and version = p_expected_version;

  if not found then
    select * into v_expense from public.expenses where id = p_expense_id;
    if v_expense.id is null then
      raise exception 'EXPENSE_NOT_FOUND' using errcode = 'P0001';
    end if;
    raise exception 'EXPENSE_CONFLICT'
      using errcode = 'P0001',
            detail = format('current_version=%s', v_expense.version);
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_expense.trip_id, v_member, 'expense.deleted',
          jsonb_build_object('title', v_expense.title));
end;
$$;


-- ---------------------------------------------------------------------------
-- Trip settings
-- ---------------------------------------------------------------------------
create or replace function public.update_trip_settings(
  p_trip_id          uuid,
  p_name             text,
  p_start_date       date,
  p_end_date         date,
  p_currency         char(3),
  p_timezone         text,
  p_expected_version integer
)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid;
  v_trip   public.trips;
  v_name   text := nullif(btrim(p_name), '');
begin
  v_admin := public.assert_admin(p_trip_id);

  select * into v_trip from public.trips where id = p_trip_id;
  if v_trip.id is null then
    raise exception 'TRIP_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_name is null then raise exception 'INVALID_NAME' using errcode = 'P0001'; end if;
  if p_end_date < p_start_date then raise exception 'INVALID_DATES' using errcode = 'P0001'; end if;

  if coalesce(p_timezone, v_trip.timezone) <> v_trip.timezone
     and exists (select 1 from public.expenses e where e.trip_id = p_trip_id) then
    raise exception 'TIMEZONE_LOCKED' using errcode = 'P0001';
  end if;

  update public.trips t
     set name = v_name,
         start_date = p_start_date,
         end_date = p_end_date,
         currency = coalesce(p_currency, t.currency),
         timezone = coalesce(p_timezone, t.timezone),
         version = t.version + 1,
         updated_at = now()
   where t.id = p_trip_id
     and t.version = p_expected_version
  returning * into v_trip;

  if v_trip.id is null then
    raise exception 'TRIP_CONFLICT' using errcode = 'P0001';
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_admin, 'trip.updated');

  return v_trip;
end;
$$;

create or replace function public.close_trip(p_trip_id uuid)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
  v_trip  public.trips;
begin
  v_admin := public.assert_admin(p_trip_id);

  update public.trips
     set status = 'closed', closed_at = now(), version = version + 1, updated_at = now()
   where id = p_trip_id and status = 'active'
  returning * into v_trip;

  if v_trip.id is null then
    raise exception 'TRIP_ALREADY_CLOSED' using errcode = 'P0001';
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_admin, 'trip.closed');
  return v_trip;
end;
$$;

create or replace function public.reopen_trip(p_trip_id uuid)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
  v_trip  public.trips;
begin
  v_admin := public.assert_admin(p_trip_id);

  update public.trips
     set status = 'active', closed_at = null, version = version + 1, updated_at = now()
   where id = p_trip_id and status = 'closed'
  returning * into v_trip;

  if v_trip.id is null then
    raise exception 'TRIP_ALREADY_ACTIVE' using errcode = 'P0001';
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (p_trip_id, v_admin, 'trip.reopened');
  return v_trip;
end;
$$;


-- ---------------------------------------------------------------------------
-- Settlement payments
-- ---------------------------------------------------------------------------
create or replace function public.record_settlement(
  p_trip_id      uuid,
  p_from_member  uuid,
  p_to_member    uuid,
  p_amount_paise bigint,
  p_paid_at      timestamptz default null,
  p_note         text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_id     uuid;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'INVALID_AMOUNT' using errcode = 'P0001';
  end if;
  if p_from_member = p_to_member then
    raise exception 'INVALID_PARTIES' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.trip_members where id = p_from_member and trip_id = p_trip_id)
     or not exists (select 1 from public.trip_members where id = p_to_member and trip_id = p_trip_id) then
    raise exception 'MEMBER_NOT_IN_TRIP' using errcode = 'P0001';
  end if;
  if not public.is_trip_admin(p_trip_id) and v_member <> p_from_member then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  insert into public.settlement_payments
    (trip_id, from_member, to_member, amount_paise, paid_at, note, created_by)
  values
    (p_trip_id, p_from_member, p_to_member, p_amount_paise,
     coalesce(p_paid_at, now()), p_note, auth.uid())
  returning id into v_id;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member, 'settlement.recorded',
          jsonb_build_object('amount_paise', p_amount_paise));
  return v_id;
end;
$$;

create or replace function public.delete_settlement(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.settlement_payments;
  v_member  uuid;
begin
  select * into v_payment from public.settlement_payments where id = p_id;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_payment.trip_id);
  perform public.assert_trip_active(v_payment.trip_id);

  if not (public.is_trip_admin(v_payment.trip_id) or v_member = v_payment.from_member) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  delete from public.settlement_payments where id = p_id;
end;
$$;


-- ===========================================================================
-- Grants: revoke everything from PUBLIC/anon, allow authenticated only.
-- Every function above performs its own authorization checks.
-- ===========================================================================
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated;

revoke all on all tables in schema public from anon;
grant select on public.v_expenses, public.v_expense_shares,
                public.v_settlement_payments, public.v_trip_overview
  to authenticated;

alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant  execute on functions to authenticated;
