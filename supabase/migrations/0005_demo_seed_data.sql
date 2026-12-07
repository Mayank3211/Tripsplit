-- ============================================================================
-- 0005_demo_seed_data.sql
--
-- The demo is seeded through the REAL RPCs (create_trip / add_stop /
-- add_placeholder_member / save_expense), so a successful seed is itself an
-- integration test of the mutation surface.
--
-- seed_demo_trip() is idempotent per user: calling it twice returns the trip
-- already owned by that user.
-- ============================================================================

create or replace function public.seed_demo_trip()
returns table (trip_id uuid, join_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_existing   public.trips;
  v_created    record;
  v_trip       uuid;
  v_start_date date := current_date - 3;
  v_start      timestamptz;
  v_j        public.stops;   -- Delhi
  v_jaipur   public.stops;
  v_pushkar  public.stops;
  v_aman     uuid;
  v_riya     uuid;
  v_karan    uuid;
  v_neha     uuid;
  v_hotel_p  bigint := 900000;   -- INR 9,000.00
  v_dinner_p bigint := 240000;   -- INR 2,400.00
  v_scoot_p  bigint := 120000;   -- INR 1,200.00
  v_train_p  bigint :=  99999;   -- INR   999.99
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  -- Idempotency: one demo per user.
  select t.* into v_existing
    from public.trips t
    join public.trip_members m on m.trip_id = t.id
   where m.user_id = v_uid
     and t.name = 'Rajasthan Road Trip (demo)'
   limit 1;

  if v_existing.id is not null then
    return query select v_existing.id, v_existing.join_code;
    return;
  end if;

  v_start := (v_start_date::timestamp + interval '9 hours') at time zone 'Asia/Kolkata';

  select * into v_created
    from public.create_trip(
      p_name         => 'Rajasthan Road Trip (demo)',
      p_display_name => 'Aman',
      p_origin       => 'Delhi',
      p_destination  => 'Udaipur',
      p_start_date   => v_start_date,
      p_end_date     => v_start_date + 5,
      p_first_mode   => 'train',
      p_currency     => 'INR',
      p_timezone     => 'Asia/Kolkata'
    );

  v_trip := v_created.trip_id;

  select * into v_j from public.stops s where s.trip_id = v_trip and s.position = 0;

  -- The demo contains expenses dated in the past; backdate the owner's join
  -- instant so they are legitimately inside their own participation window.
  update public.trip_members tm
     set joined_at = v_start - interval '1 day'
   where tm.trip_id = v_trip and tm.user_id = v_uid;

  select tm.id into v_aman from public.trip_members tm
   where tm.trip_id = v_trip and tm.user_id = v_uid;

  -- Route: Delhi -> Jaipur -> Ajmer -> Pushkar -> Udaipur.
  -- Ajmer is inserted BETWEEN two existing stops to exercise mid-route insert.
  select * into v_jaipur
    from public.add_stop(p_trip_id => v_trip, p_after_stop_id => v_j.id,
                         p_name => 'Jaipur', p_mode_from_prev => 'train');
  select * into v_pushkar
    from public.add_stop(p_trip_id => v_trip, p_after_stop_id => v_jaipur.id,
                         p_name => 'Pushkar', p_mode_from_prev => 'car');
  perform public.add_stop(p_trip_id => v_trip, p_after_stop_id => v_jaipur.id,
                          p_name => 'Ajmer', p_mode_from_prev => 'car');

  -- The seeded destination (Udaipur) is the last leg: Pushkar -> Udaipur by bus.
  update public.stops s set mode_from_prev = 'bus'
   where s.trip_id = v_trip and s.name = 'Udaipur';

  -- People: three placeholders so an evaluator can claim one and watch
  -- eligibility change without needing a second account.
  select id into v_riya  from public.add_placeholder_member(v_trip, 'Riya');
  select id into v_karan from public.add_placeholder_member(v_trip, 'Karan');
  select id into v_neha  from public.add_placeholder_member(v_trip, 'Neha');

  -- 1. Fixed cost booked up front, shared by three.
  perform public.save_expense(
    p_trip_id          => v_trip,
    p_expense_id       => null,
    p_expected_version => null,
    p_title            => 'Jaipur hotel booking',
    p_amount_paise     => v_hotel_p,
    p_category         => 'stay',
    p_expense_at       => v_start + interval '4 hours',
    p_paid_by          => v_aman,
    p_split_type       => 'equal',
    p_is_fixed         => true,
    p_notes            => 'Booked before the trip',
    p_shares           => jsonb_build_array(
      jsonb_build_object('member_id', v_aman,  'share_paise', 300000, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_riya,  'share_paise', 300000, 'inclusion_reason', 'assigned_placeholder'),
      jsonb_build_object('member_id', v_karan, 'share_paise', 300000, 'inclusion_reason', 'assigned_placeholder')
    )
  );

  -- 2. Dinner paid by Riya (placeholder), equal split among three.
  perform public.save_expense(
    p_trip_id          => v_trip,
    p_expense_id       => null,
    p_expected_version => null,
    p_title            => 'Dinner in Jaipur',
    p_amount_paise     => v_dinner_p,
    p_category         => 'food',
    p_expense_at       => v_start + interval '1 day 11 hours',
    p_paid_by          => v_riya,
    p_split_type       => 'equal',
    p_is_fixed         => false,
    p_notes            => null,
    p_shares           => jsonb_build_array(
      jsonb_build_object('member_id', v_aman,  'share_paise', 80000, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_riya,  'share_paise', 80000, 'inclusion_reason', 'assigned_placeholder'),
      jsonb_build_object('member_id', v_karan, 'share_paise', 80000, 'inclusion_reason', 'assigned_placeholder')
    )
  );

  -- 3. Exact split with awkward paise: 999.99 / 3 = 33333 x 3.
  perform public.save_expense(
    p_trip_id          => v_trip,
    p_expense_id       => null,
    p_expected_version => null,
    p_title            => 'Train tickets Delhi-Jaipur',
    p_amount_paise     => v_train_p,
    p_category         => 'transport',
    p_expense_at       => v_start + interval '2 hours',
    p_paid_by          => v_karan,
    p_split_type       => 'exact',
    p_is_fixed         => true,
    p_notes            => null,
    p_shares           => jsonb_build_array(
      jsonb_build_object('member_id', v_aman,  'share_paise', 33333, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_riya,  'share_paise', 33333, 'inclusion_reason', 'assigned_placeholder'),
      jsonb_build_object('member_id', v_karan, 'share_paise', 33333, 'inclusion_reason', 'assigned_placeholder')
    )
  );

  -- 4. Day-4 expense that includes Neha: she joined mid-trip in spirit,
  --    but as a placeholder she is only here because the admin assigned her.
  perform public.save_expense(
    p_trip_id          => v_trip,
    p_expense_id       => null,
    p_expected_version => null,
    p_title            => 'Scooter rental in Udaipur',
    p_amount_paise     => v_scoot_p,
    p_category         => 'transport',
    p_expense_at       => v_start + interval '3 days 2 hours',
    p_paid_by          => v_karan,
    p_split_type       => 'equal',
    p_is_fixed         => false,
    p_notes            => 'One scooter each',
    p_shares           => jsonb_build_array(
      jsonb_build_object('member_id', v_aman,  'share_paise', 30000, 'inclusion_reason', 'auto'),
      jsonb_build_object('member_id', v_riya,  'share_paise', 30000, 'inclusion_reason', 'assigned_placeholder'),
      jsonb_build_object('member_id', v_karan, 'share_paise', 30000, 'inclusion_reason', 'assigned_placeholder'),
      jsonb_build_object('member_id', v_neha,  'share_paise', 30000, 'inclusion_reason', 'assigned_placeholder')
    )
  );

  insert into public.activity_log (trip_id, actor_member_id, kind)
  values (v_trip, v_aman, 'demo.seeded');

  return query
    select t.id, t.join_code from public.trips t where t.id = v_trip;
end;
$$;

revoke execute on function public.seed_demo_trip() from public, anon;
grant  execute on function public.seed_demo_trip() to authenticated;
