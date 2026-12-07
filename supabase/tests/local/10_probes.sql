-- ============================================================================
-- LOCAL INTEGRITY & SECURITY PROBES (not a migration)
-- Run: node scripts/db-run.mjs --file supabase/tests/local/10_probes.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Fixtures: two identities (A = owner of the demo, B = outsider)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'mallory@example.test')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- A creates the demo through the real RPC chain
-- ---------------------------------------------------------------------------
set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

select trip_id as created_trip from public.seed_demo_trip();

-- Idempotency: second call returns the same trip.
do $$
declare
  v_a uuid;
  v_b uuid;
begin
  select s.trip_id into v_a from public.seed_demo_trip() s;
  select s.trip_id into v_b from public.seed_demo_trip() s;
  if v_a is distinct from v_b then
    raise exception 'FAIL idempotency: seed created two trips';
  end if;
  perform set_config('probe.trip_id', v_a::text, false);
  raise notice 'PASS seed_demo_trip is idempotent';
end;
$$;

-- ---------------------------------------------------------------------------
-- Domain-level assertions on the seeded data
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_bad  integer;
  v_total bigint;
begin
  select count(*) into v_bad
    from (
      select e.id
        from public.expenses e
        left join public.expense_shares s on s.expense_id = e.id
       where e.trip_id = v_trip
       group by e.id, e.amount_paise
      having coalesce(sum(s.share_paise), 0) <> e.amount_paise
    ) x;
  if v_bad > 0 then raise exception 'FAIL: % imbalanced expenses', v_bad; end if;

  select coalesce(sum(amount_paise), 0) into v_total
    from public.expenses where trip_id = v_trip;
  if v_total <> 1359999 then
    raise exception 'FAIL total spend: % (expected 1359999)', v_total;
  end if;

  select count(*) into v_bad
    from public.expense_shares s
    join public.trip_members m on m.id = s.member_id
   where s.trip_id = v_trip and m.member_type = 'placeholder'
     and s.inclusion_reason = 'auto';
  if v_bad > 0 then raise exception 'FAIL: % placeholder shares marked auto', v_bad; end if;

  select count(*) into v_bad
    from public.expense_shares s
    join public.trip_members m on m.id = s.member_id
   where s.trip_id = v_trip and m.member_type = 'placeholder'
     and s.member_joined_at is not null;
  if v_bad > 0 then raise exception 'FAIL: invented joined_at for % placeholder shares', v_bad; end if;

  if (select count(*) from public.stops where trip_id = v_trip) <> 5 then
    raise exception 'FAIL route stop count';
  end if;
  if (select name from public.stops where trip_id = v_trip order by position asc limit 1) <> 'Delhi' then
    raise exception 'FAIL route origin';
  end if;
  if (select name from public.stops where trip_id = v_trip order by position desc limit 1) <> 'Udaipur' then
    raise exception 'FAIL route destination';
  end if;
  if (select string_agg(name, '>' order by position)
        from public.stops where trip_id = v_trip) <> 'Delhi>Jaipur>Ajmer>Pushkar>Udaipur' then
    raise exception 'FAIL route order: %',
      (select string_agg(name, '>' order by position) from public.stops where trip_id = v_trip);
  end if;

  raise notice 'PASS seeded domain invariants (total % paise)', v_total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Negative: placeholder in an automatic split is rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_member uuid;
  v_ph uuid;
  v_failed boolean := false;
begin
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();
  select id into v_ph from public.trip_members where trip_id = v_trip and member_type = 'placeholder' limit 1;

  begin
    perform public.save_expense(
      p_trip_id => v_trip, p_expense_id => null, p_expected_version => null,
      p_title => 'bad placeholder split', p_amount_paise => 100,
      p_category => 'other', p_expense_at => now(),
      p_paid_by => v_member, p_split_type => 'equal', p_is_fixed => false,
      p_notes => null,
      p_shares => jsonb_build_array(
        jsonb_build_object('member_id', v_ph, 'share_paise', 100, 'inclusion_reason', 'auto')
      )
    );
  exception when others then
    if sqlerrm like '%PLACEHOLDER_NOT_AUTO%' then v_failed := true; else raise; end if;
  end;

  if not v_failed then raise exception 'FAIL: placeholder accepted in an auto split'; end if;
  raise notice 'PASS placeholder rejected from auto split';
end;
$$;

-- ---------------------------------------------------------------------------
-- Negative: split that does not sum is rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_member uuid;
  v_failed boolean := false;
begin
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  begin
    perform public.save_expense(
      p_trip_id => v_trip, p_expense_id => null, p_expected_version => null,
      p_title => 'bad sum', p_amount_paise => 1000,
      p_category => 'other', p_expense_at => now(),
      p_paid_by => v_member, p_split_type => 'equal', p_is_fixed => false,
      p_notes => null,
      p_shares => jsonb_build_array(
        jsonb_build_object('member_id', v_member, 'share_paise', 999, 'inclusion_reason', 'auto')
      )
    );
  exception when others then
    if sqlerrm like '%SPLIT_MISMATCH%' then v_failed := true; else raise; end if;
  end;

  if not v_failed then raise exception 'FAIL: imbalanced split accepted'; end if;
  raise notice 'PASS imbalanced split rejected';
end;
$$;

-- ---------------------------------------------------------------------------
-- Version CAS: a stale update must not overwrite
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_exp public.expenses;
  v_after public.expenses;
  v_failed boolean := false;
begin
  select * into v_exp from public.expenses
   where trip_id = v_trip order by created_at limit 1;

  perform public.save_expense(
    p_trip_id => v_trip, p_expense_id => v_exp.id, p_expected_version => v_exp.version,
    p_title => v_exp.title || ' (edited)', p_amount_paise => v_exp.amount_paise,
    p_category => v_exp.category, p_expense_at => v_exp.expense_at,
    p_paid_by => v_exp.paid_by, p_split_type => v_exp.split_type,
    p_is_fixed => v_exp.is_fixed, p_notes => v_exp.notes,
    p_shares => (
      select jsonb_agg(jsonb_build_object(
               'member_id', s.member_id,
               'share_paise', s.share_paise,
               'inclusion_reason', s.inclusion_reason))
        from public.expense_shares s where s.expense_id = v_exp.id)
  );

  begin
    perform public.save_expense(
      p_trip_id => v_trip, p_expense_id => v_exp.id, p_expected_version => v_exp.version,
      p_title => 'stale overwrite', p_amount_paise => v_exp.amount_paise,
      p_category => v_exp.category, p_expense_at => v_exp.expense_at,
      p_paid_by => v_exp.paid_by, p_split_type => v_exp.split_type,
      p_is_fixed => v_exp.is_fixed, p_notes => v_exp.notes,
      p_shares => jsonb_build_array(
        jsonb_build_object('member_id', v_exp.paid_by,
                           'share_paise', v_exp.amount_paise,
                           'inclusion_reason', 'auto'))
    );
  exception when others then
    if sqlerrm like '%EXPENSE_CONFLICT%' then v_failed := true; else raise; end if;
  end;

  if not v_failed then raise exception 'FAIL: stale update overwrote a newer version'; end if;

  select * into v_after from public.expenses where id = v_exp.id;
  if v_after.title = 'stale overwrite' then raise exception 'FAIL: stale write persisted'; end if;

  raise notice 'PASS stale version rejected (version now %, title %)', v_after.version, v_after.title;
end;
$$;

-- ---------------------------------------------------------------------------
-- Timezone lock once expenses exist
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip public.trips;
  v_failed boolean := false;
begin
  select t.* into v_trip from public.trips t
   where t.id = current_setting('probe.trip_id')::uuid;

  begin
    perform public.update_trip_settings(
      v_trip.id, v_trip.name, v_trip.start_date, v_trip.end_date,
      v_trip.currency, 'Europe/London', v_trip.version);
  exception when others then
    if sqlerrm like '%TIMEZONE_LOCKED%' then v_failed := true; else raise; end if;
  end;

  if not v_failed then raise exception 'FAIL: timezone change allowed with expenses'; end if;
  raise notice 'PASS timezone locked after first expense';
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: direct writes are denied even for a legitimate member
-- ---------------------------------------------------------------------------
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_exp uuid;
  v_member uuid;
  v_failed boolean := false;
begin
  select id into v_exp from public.expenses where trip_id = v_trip limit 1;
  select id into v_member from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  begin
    insert into public.expense_shares
      (expense_id, member_id, trip_id, share_paise, inclusion_reason)
    values (v_exp, v_member, v_trip, 1, 'auto');
  exception when insufficient_privilege then
    v_failed := true;
  end;

  if not v_failed then raise exception 'FAIL: direct expense_shares insert allowed'; end if;
  raise notice 'PASS direct write denied by RLS';
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: outsider sees nothing
-- ---------------------------------------------------------------------------
set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_count bigint;
begin
  select count(*) into v_count from public.trips;
  if v_count <> 0 then raise exception 'FAIL: outsider can read % trips', v_count; end if;
  select count(*) into v_count from public.expenses;
  if v_count <> 0 then raise exception 'FAIL: outsider can read % expenses', v_count; end if;
  select count(*) into v_count from public.expense_shares;
  if v_count <> 0 then raise exception 'FAIL: outsider can read % shares', v_count; end if;
  select count(*) into v_count from public.v_trip_overview;
  if v_count <> 0 then raise exception 'FAIL: outsider can read % overview rows', v_count; end if;
  raise notice 'PASS outsider sees zero rows';
end;
$$;

-- outsider cannot call a mutating RPC on a foreign trip
do $$
declare
  v_trip uuid := current_setting('probe.trip_id')::uuid;
  v_failed boolean := false;
begin
  begin
    perform public.add_placeholder_member(v_trip, 'Intruder');
  exception when others then
    if sqlerrm like '%NOT_MEMBER%' or sqlerrm like '%NOT_ADMIN%' then v_failed := true; else raise; end if;
  end;

  if not v_failed then raise exception 'FAIL: outsider mutated a foreign trip'; end if;
  raise notice 'PASS outsider blocked from RPC';
end;
$$;

-- ---------------------------------------------------------------------------
-- anon has no EXECUTE on the mutation surface
-- ---------------------------------------------------------------------------
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.seed_demo_trip()', 'execute') then
    raise exception 'FAIL: anon can execute seed_demo_trip';
  end if;
  if has_function_privilege('anon',
       'public.save_expense(uuid,uuid,integer,text,bigint,public.expense_category,timestamptz,uuid,public.split_type,boolean,text,jsonb)',
       'execute') then
    raise exception 'FAIL: anon can execute save_expense';
  end if;
  if not has_function_privilege('authenticated',
       'public.save_expense(uuid,uuid,integer,text,bigint,public.expense_category,timestamptz,uuid,public.split_type,boolean,text,jsonb)',
       'execute') then
    raise exception 'FAIL: authenticated cannot execute save_expense';
  end if;
  if has_table_privilege('anon', 'public.expenses', 'select') then
    raise exception 'FAIL: anon has SELECT on expenses';
  end if;
  raise notice 'PASS grants are authenticated-only';
end;
$$;

-- ---------------------------------------------------------------------------
-- Member with financial history cannot be deleted (FK checked immediately)
-- ---------------------------------------------------------------------------
begin;
set constraints all immediate;

do $$
declare
  v_member uuid;
  v_failed boolean := false;
begin
  select id into v_member from public.trip_members
   where trip_id = current_setting('probe.trip_id')::uuid
     and member_type = 'user'
   limit 1;

  begin
    delete from public.trip_members where id = v_member;
  exception when foreign_key_violation then
    v_failed := true;
  end;

  if not v_failed then raise exception 'FAIL: member with history was deleted'; end if;
  raise notice 'PASS member delete blocked by composite FK';
end;
$$;

rollback;

select '10_probes complete' as result;
