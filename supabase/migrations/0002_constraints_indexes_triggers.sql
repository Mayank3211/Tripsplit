-- ============================================================================
-- 0002_constraints_indexes_triggers.sql
--
-- Composite FKs make cross-trip contamination structurally impossible:
--   expense_shares.expense_id must belong to the same trip as the share,
--   and every member reference must belong to the same trip as the expense.
--
-- Delete behaviour (verified in scripts/verify/delete_probes.sql):
--   * deleting a trip cascades and must succeed;
--   * deleting a member that has financial history must fail.
-- That is why member-referencing FKs are NO ACTION DEFERRABLE INITIALLY
-- DEFERRED: the check happens at commit, after a trip cascade has removed
-- the dependent rows too.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Checks
-- ---------------------------------------------------------------------------
alter table public.trips
  add constraint trips_name_len      check (char_length(btrim(name)) between 1 and 120),
  add constraint trips_dates_ordered check (end_date >= start_date),
  add constraint trips_currency_len  check (char_length(btrim(currency)) = 3);

alter table public.trip_members
  add constraint member_name_len check (char_length(btrim(display_name)) between 1 and 60),
  add constraint member_identity check (
    (member_type = 'user'        and user_id is not null and joined_at is not null)
    or
    (member_type = 'placeholder' and user_id is null)
  ),
  add constraint member_window check (
    left_at is null or (joined_at is not null and left_at >= joined_at)
  );

alter table public.stops
  add constraint stops_name_len     check (char_length(btrim(name)) between 1 and 120),
  add constraint stops_position_pos check (position >= 0),
  add constraint stops_stay_pos     check (stay_minutes is null or stay_minutes >= 0),
  add constraint stops_times_ordered check (
    arrival_at is null or departure_at is null or departure_at >= arrival_at
  );

alter table public.expenses
  add constraint expenses_title_len   check (char_length(btrim(title)) between 1 and 120),
  add constraint expenses_amount_pos  check (amount_paise > 0),
  add constraint expenses_version_pos check (version >= 1);

alter table public.expense_shares
  add constraint shares_amount_nonneg check (share_paise >= 0),
  -- 'auto' means "inside their window", so a window snapshot must exist.
  add constraint shares_auto_has_window check (
    inclusion_reason <> 'auto' or member_joined_at is not null
  );

alter table public.settlement_payments
  add constraint settlement_amount_pos check (amount_paise > 0),
  add constraint settlement_distinct_parties check (from_member <> to_member);

alter table public.activity_log
  add constraint activity_kind_len check (char_length(btrim(kind)) between 1 and 60);

-- ---------------------------------------------------------------------------
-- Parent keys required by the composite foreign keys
-- ---------------------------------------------------------------------------
alter table public.trip_members
  add constraint trip_members_id_trip_uq unique (id, trip_id);

alter table public.expenses
  add constraint expenses_id_trip_uq unique (id, trip_id);

-- ---------------------------------------------------------------------------
-- Composite foreign keys
-- ---------------------------------------------------------------------------
alter table public.expenses
  add constraint expenses_payer_in_trip
    foreign key (paid_by, trip_id)
    references public.trip_members (id, trip_id)
    on delete no action
    deferrable initially deferred;

alter table public.expense_shares
  add constraint shares_expense_in_trip
    foreign key (expense_id, trip_id)
    references public.expenses (id, trip_id)
    on delete cascade,
  add constraint shares_member_in_trip
    foreign key (member_id, trip_id)
    references public.trip_members (id, trip_id)
    on delete no action
    deferrable initially deferred;

alter table public.settlement_payments
  add constraint settlement_from_in_trip
    foreign key (from_member, trip_id)
    references public.trip_members (id, trip_id)
    on delete no action
    deferrable initially deferred,
  add constraint settlement_to_in_trip
    foreign key (to_member, trip_id)
    references public.trip_members (id, trip_id)
    on delete no action
    deferrable initially deferred;

alter table public.activity_log
  add constraint activity_actor_in_trip
    foreign key (actor_member_id, trip_id)
    references public.trip_members (id, trip_id)
    on delete no action
    deferrable initially deferred;

-- ---------------------------------------------------------------------------
-- Unique indexes
-- ---------------------------------------------------------------------------
-- One membership per real user per trip (placeholders exempt).
create unique index trip_members_one_per_user
  on public.trip_members (trip_id, user_id)
  where user_id is not null;

-- Position uniqueness may be violated transiently inside a reorder tx;
-- the transaction must end with a valid permutation.
alter table public.stops
  add constraint stops_position_uq unique (trip_id, position)
  deferrable initially deferred;

-- ---------------------------------------------------------------------------
-- Lookup indexes
-- ---------------------------------------------------------------------------
create index trip_members_trip_idx      on public.trip_members (trip_id);
create index trip_members_user_idx      on public.trip_members (user_id) where user_id is not null;
create index stops_trip_position_idx    on public.stops (trip_id, position);
create index expenses_trip_at_idx       on public.expenses (trip_id, expense_at desc);
create index expense_shares_trip_idx    on public.expense_shares (trip_id, member_id);
create index settlements_trip_idx       on public.settlement_payments (trip_id);
create index activity_trip_time_idx     on public.activity_log (trip_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Balance invariant: sum(shares) must equal the expense amount at COMMIT.
-- Deferred so save_expense can delete-and-reinsert shares inside one tx.
-- ---------------------------------------------------------------------------
create or replace function public.assert_expense_balanced()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_expense_id uuid;
  v_amount     bigint;
  v_sum        bigint;
begin
  if tg_op = 'DELETE' then
    v_expense_id := old.expense_id;
  else
    v_expense_id := new.expense_id;
  end if;

  -- Parent already gone (cascade): nothing to prove.
  select e.amount_paise into v_amount
    from public.expenses e where e.id = v_expense_id;
  if v_amount is null then
    return null;
  end if;

  select coalesce(sum(s.share_paise), 0) into v_sum
    from public.expense_shares s where s.expense_id = v_expense_id;

  if v_sum <> v_amount then
    raise exception 'EXPENSE_IMBALANCED'
      using detail = format('shares=%s amount=%s', v_sum, v_amount);
  end if;

  return null;
end;
$$;

create constraint trigger expense_balanced
  after insert or update or delete on public.expense_shares
  deferrable initially deferred
  for each row
  execute function public.assert_expense_balanced();
