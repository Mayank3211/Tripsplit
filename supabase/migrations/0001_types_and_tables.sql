-- ============================================================================
-- 0001_types_and_tables.sql
-- TripSplit — enums, core tables, read-only money views.
--
-- Money is stored as BIGINT paise everywhere and is only ever exposed to the
-- client through views that cast it to TEXT (see v_* below), because PostgREST
-- serialises BIGINT as a JSON number and JS would lose precision above 2^53.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.trip_status      as enum ('active', 'closed');
create type public.member_role      as enum ('admin', 'member');
create type public.member_type      as enum ('user', 'placeholder');
create type public.travel_mode      as enum ('car', 'bus', 'train', 'flight', 'bike', 'walking');
create type public.expense_category as enum ('stay', 'food', 'transport', 'activities', 'shopping', 'other');
create type public.split_type       as enum ('equal', 'exact');
create type public.inclusion_reason as enum ('auto', 'override', 'assigned_placeholder');

-- ---------------------------------------------------------------------------
-- Join-code generator: 8 chars, no 0/O/1/I ambiguity.
-- ---------------------------------------------------------------------------
create or replace function public.generate_join_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(
           substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', (floor(random() * 31) + 1)::int, 1),
           ''
         )
  from generate_series(1, 8);
$$;

-- ---------------------------------------------------------------------------
-- trips
-- NOTE: no origin/destination columns. The route is the single source of
-- truth; endpoints are derived from the first/last stop by position.
-- ---------------------------------------------------------------------------
create table public.trips (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  start_date  date not null,
  end_date    date not null,
  currency    char(3) not null default 'INR',
  timezone    text not null default 'Asia/Kolkata',
  join_code   text not null unique default public.generate_join_code(),
  status      public.trip_status not null default 'active',
  closed_at   timestamptz,
  version     integer not null default 1,
  created_by  uuid not null references auth.users (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- trip_members
--   * member_type = 'placeholder'  => user_id is null, joined_at is null
--     (we never invent a join instant for someone who has not joined).
--   * joining/leaving is tracked as instants; eligibility is an instant
--     comparison, never a date comparison.
-- ---------------------------------------------------------------------------
create table public.trip_members (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips (id) on delete cascade,
  user_id      uuid references auth.users (id) on delete restrict,
  member_type  public.member_type not null default 'user',
  display_name text not null,
  role         public.member_role not null default 'member',
  joined_at    timestamptz,
  left_at      timestamptz,
  claimed_at   timestamptz,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- stops
-- `mode_from_prev` is the mode of the leg ARRIVING at this stop; null on the
-- first stop. Reordering moves the mode with the arriving stop by design.
-- ---------------------------------------------------------------------------
create table public.stops (
  id             uuid primary key default gen_random_uuid(),
  trip_id        uuid not null references public.trips (id) on delete cascade,
  position       integer not null,
  name           text not null,
  lat            numeric(9, 6),
  lng            numeric(9, 6),
  arrival_at     timestamptz,
  departure_at   timestamptz,
  stay_minutes   integer,
  notes          text,
  mode_from_prev public.travel_mode
);

-- ---------------------------------------------------------------------------
-- expenses
--   * expense_at is the eligibility instant.
--   * version implements optimistic concurrency: save_expense refuses to
--     write when the caller's version is stale (EXPENSE_CONFLICT).
--   * has_override is maintained by save_expense from the shares.
-- ---------------------------------------------------------------------------
create table public.expenses (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips (id) on delete cascade,
  title        text not null,
  amount_paise bigint not null,
  category     public.expense_category not null,
  expense_at   timestamptz not null,
  paid_by      uuid not null,
  split_type   public.split_type not null,
  is_fixed     boolean not null default false,
  has_override boolean not null default false,
  notes        text,
  version      integer not null default 1,
  created_by   uuid not null references auth.users (id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- expense_shares
--   inclusion_reason records WHY this member is in the split:
--     auto                 — inside their [joined_at, left_at) window
--     override             — admin explicitly included a user outside it
--     assigned_placeholder — admin explicitly assigned a placeholder
--   member_joined_at / member_left_at snapshot the window at save time so
--   later membership edits cannot rewrite history. For an unclaimed
--   placeholder the snapshot is NULL — we do not invent a join instant.
-- ---------------------------------------------------------------------------
create table public.expense_shares (
  expense_id       uuid not null,
  member_id        uuid not null,
  trip_id          uuid not null,
  share_paise      bigint not null,
  inclusion_reason public.inclusion_reason not null default 'auto',
  member_joined_at timestamptz,
  member_left_at   timestamptz,
  primary key (expense_id, member_id)
);

-- ---------------------------------------------------------------------------
-- settlement_payments — recorded real-world repayments. Transfers, NOT spend.
-- ---------------------------------------------------------------------------
create table public.settlement_payments (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips (id) on delete cascade,
  from_member  uuid not null,
  to_member    uuid not null,
  amount_paise bigint not null,
  paid_at      timestamptz not null default now(),
  note         text,
  created_by   uuid not null references auth.users (id) on delete restrict,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- activity_log — audit trail for every mutation.
-- ---------------------------------------------------------------------------
create table public.activity_log (
  id              uuid primary key default gen_random_uuid(),
  trip_id         uuid not null references public.trips (id) on delete cascade,
  actor_member_id uuid,
  kind            text not null,
  payload         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Read views: money as TEXT, and RLS still applies (security_invoker).
-- ---------------------------------------------------------------------------
create view public.v_expenses
  with (security_invoker = true)
as
select id, trip_id, title, category, expense_at, paid_by, split_type,
       is_fixed, has_override, notes, version, created_by, created_at, updated_at,
       amount_paise::text as amount_paise_text
from public.expenses;

create view public.v_expense_shares
  with (security_invoker = true)
as
select expense_id, member_id, trip_id, inclusion_reason,
       member_joined_at, member_left_at,
       share_paise::text as share_paise_text
from public.expense_shares;

create view public.v_settlement_payments
  with (security_invoker = true)
as
select id, trip_id, from_member, to_member, paid_at, note, created_at,
       amount_paise::text as amount_paise_text
from public.settlement_payments;

create view public.v_trip_overview
  with (security_invoker = true)
as
select t.id, t.name, t.start_date, t.end_date, t.currency, t.timezone,
       t.join_code, t.status, t.closed_at, t.version, t.created_by,
       t.created_at, t.updated_at,
       (select s.name from public.stops s
         where s.trip_id = t.id order by s.position asc limit 1)  as origin_name,
       (select s.name from public.stops s
         where s.trip_id = t.id order by s.position desc limit 1) as destination_name,
       (select count(*) from public.stops s where s.trip_id = t.id) as stop_count
from public.trips t;
