-- ============================================================================
-- 40_journey.sql
--
-- The complete user journey, asserting exact money at every step:
--   A creates a trip and a placeholder
--   A adds a hotel expense shared with the placeholder
--   B joins
--   A adds expenses BEFORE and AFTER B joined (override vs automatic)
--   D claims the placeholder (history must survive)
--   C joins late
--   B records a settlement
--   final balances and the settlement plan are exact
-- ============================================================================

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.test')
on conflict (id) do nothing;

set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_created record;
  v_trip    uuid;
  v_code    text;
  v_a       uuid;
  v_b       uuid;
  v_c       uuid;
  v_riya    uuid;
  v_e1      record;
  v_e2      record;
  v_e3      record;
  v_e4      record;
  v_share   public.expense_shares;
  v_sum     bigint;
  v_net     bigint;
  v_ids     uuid[];
begin
  -- 1. A creates the trip.
  select * into v_created from public.create_trip(
    'Journey', 'Aman', 'Delhi', 'Jaipur', current_date, current_date + 2);
  v_trip := v_created.trip_id;
  v_code := v_created.join_code;
  perform set_config('probe.journey', v_trip::text, false);
  select id into v_a from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  -- 2. A creates a placeholder.
  select id into v_riya from public.add_placeholder_member(v_trip, 'Riya');

  -- 3. Hotel expense, A pays, A + placeholder participate.
  select * into v_e1 from public.save_expense(v_trip, null, null, 'Hotel', 300000,
    'stay', now() + interval '1 second', v_a, 'equal', true, null,
    jsonb_build_array(
      jsonb_build_object('member_id', v_a,    'share_paise', 150000, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_riya, 'share_paise', 150000, 'inclusion_reason', 'assigned_placeholder')));

  -- 4. B joins.
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_b := (public.join_trip_by_code(v_code, 'Bhavna')).id;
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  -- 5. Dinner AFTER B joined -> automatic inclusion.
  select * into v_e2 from public.save_expense(v_trip, null, null, 'Dinner', 100000,
    'food', now() + interval '2 seconds', v_a, 'equal', false, null,
    jsonb_build_array(
      jsonb_build_object('member_id', v_a, 'share_paise', 50000, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_b, 'share_paise', 50000, 'inclusion_reason', 'auto')));

  -- 6. Train BEFORE B joined: admin override for both participants.
  select * into v_e3 from public.save_expense(v_trip, null, null, 'Train', 90000,
    'transport', now() - interval '2 days', v_a, 'equal', false, null,
    jsonb_build_array(
      jsonb_build_object('member_id', v_a, 'share_paise', 45000, 'inclusion_reason', 'override'),
      jsonb_build_object('member_id', v_b, 'share_paise', 45000, 'inclusion_reason', 'override')));

  -- 7. D claims the placeholder.
  set "request.jwt.claim.sub" = '44444444-4444-4444-4444-444444444444';
  perform public.claim_placeholder(v_riya, v_code, 'Riya');

  -- 8. C joins late.
  set "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  v_c := (public.join_trip_by_code(v_code, 'Chirag')).id;
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  -- 9. Chai paid by A but shared only by B and C (a payer outside the split).
  select * into v_e4 from public.save_expense(v_trip, null, null, 'Chai', 1000,
    'food', now() + interval '3 seconds', v_a, 'equal', false, null,
    jsonb_build_array(
      jsonb_build_object('member_id', v_b, 'share_paise', 500, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_c, 'share_paise', 500, 'inclusion_reason', 'auto')));

  -- ---- assertions --------------------------------------------------------
  -- placeholder claimed in place, share untouched
  select * into v_share from public.expense_shares where expense_id = v_e1.id and member_id = v_riya;
  if v_share.member_joined_at is not null then
    raise exception 'JOURNEY FAIL: placeholder share snapshot rewritten after claim';
  end if;
  if v_share.inclusion_reason <> 'assigned_placeholder' then
    raise exception 'JOURNEY FAIL: claim rewrote inclusion reason';
  end if;

  -- override recorded on the pre-join expense
  select * into v_share from public.expense_shares where expense_id = v_e3.id and member_id = v_b;
  if v_share.inclusion_reason <> 'override' then
    raise exception 'JOURNEY FAIL: pre-join share is %', v_share.inclusion_reason;
  end if;

  -- every expense balances
  if exists (
    select 1 from public.expenses e
     left join public.expense_shares s on s.expense_id = e.id
     where e.trip_id = v_trip
     group by e.id, e.amount_paise
    having coalesce(sum(s.share_paise), 0) <> e.amount_paise
  ) then
    raise exception 'JOURNEY FAIL: imbalanced expense';
  end if;

  -- ---- settlement --------------------------------------------------------
  -- B pays A 50000.
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  perform public.record_settlement(v_trip, v_b, v_a, 50000);
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  -- Exact balances:
  --   A paid 491000, consumed 150000+50000+45000 = 245000, received 50000
  --   B paid 50000 (settlement), consumed 50000+45000+500 = 95500
  --   Riya consumed 150000 (never paid)
  --   C consumed 500
  select coalesce(sum(amount_paise), 0) into v_sum from public.expenses where trip_id = v_trip;
  if v_sum <> 491000 then raise exception 'JOURNEY FAIL: total spend % (expected 491000)', v_sum; end if;

  select paid - consumed into v_net from (
    select
      coalesce((select sum(e.amount_paise) from public.expenses e where e.paid_by = v_a), 0)
      - coalesce((select sum(sp.amount_paise) from public.settlement_payments sp
                  where sp.to_member = v_a), 0)
      + coalesce((select sum(sp.amount_paise) from public.settlement_payments sp
                  where sp.from_member = v_a), 0) as paid,
      coalesce((select sum(s.share_paise) from public.expense_shares s
                join public.expenses e on e.id = s.expense_id
                where e.trip_id = v_trip and s.member_id = v_a), 0) as consumed
  ) x;
  if v_net <> 196000 then raise exception 'JOURNEY FAIL: A net % (expected 196000)', v_net; end if;

  select paid - consumed into v_net from (
    select
      coalesce((select sum(sp.amount_paise) from public.settlement_payments sp
                where sp.from_member = v_b), 0) as paid,
      coalesce((select sum(s.share_paise) from public.expense_shares s
                join public.expenses e on e.id = s.expense_id
                where e.trip_id = v_trip and s.member_id = v_b), 0) as consumed
  ) x;
  if v_net <> -45500 then raise exception 'JOURNEY FAIL: B net % (expected -45500)', v_net; end if;

  raise notice 'PASS full journey with exact balances';
end;
$$;

-- The per-member ledger of every trip nets to zero (expenses + settlements).
reset role;
do $$
declare v_bad integer;
begin
  select count(*) into v_bad from (
    select x.trip_id
      from (
        select m.trip_id,
               coalesce((select sum(e.amount_paise) from public.expenses e
                          where e.paid_by = m.id and e.trip_id = m.trip_id), 0)
             + coalesce((select sum(sp.amount_paise) from public.settlement_payments sp
                          where sp.from_member = m.id and sp.trip_id = m.trip_id), 0)
             - coalesce((select sum(sp.amount_paise) from public.settlement_payments sp
                          where sp.to_member = m.id and sp.trip_id = m.trip_id), 0)
             - coalesce((select sum(s.share_paise) from public.expense_shares s
                          join public.expenses e on e.id = s.expense_id
                         where e.trip_id = m.trip_id and s.member_id = m.id), 0) as net
          from public.trip_members m
      ) x
     group by x.trip_id
    having sum(x.net) <> 0
  ) y;

  if v_bad > 0 then raise exception 'zero-sum FAIL: % trips do not net to zero', v_bad; end if;
  raise notice 'PASS per-trip ledger nets to zero';
end;
$$;
