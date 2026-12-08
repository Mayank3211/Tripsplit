-- ============================================================================
-- 60_polls.sql
-- Polls: validation, one-vote-per-member, vote change, privacy, closure,
-- left members, RLS.
-- ============================================================================

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'aman@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.test')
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
  v_poll    public.polls;
  v_poll2   public.polls;
  v_option1 uuid;
  v_option2 uuid;
  v_vote    public.poll_votes;
  v_failed  boolean;
  v_count   bigint;
  v_results bigint;
begin
  select * into v_created from public.create_trip(
    'Poll trip', 'Aman', 'Delhi', 'Jaipur', current_date, current_date + 2);
  v_trip := v_created.trip_id;
  v_code := v_created.join_code;
  perform set_config('probe.poll_trip', v_trip::text, false);
  select id into v_a from public.trip_members where trip_id = v_trip and user_id = auth.uid();

  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_b := (public.join_trip_by_code(v_code, 'Bhavna')).id;
  perform set_config('probe.poll_b', v_b::text, false);
  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';

  -- valid poll
  select * into v_poll from public.create_poll(
    v_trip, 'Where should we stay?', array['Jaipur', 'Udaipur', 'Pushkar']);
  select id into v_option1 from public.poll_options where poll_id = v_poll.id and position = 0;
  select id into v_option2 from public.poll_options where poll_id = v_poll.id and position = 1;
  if (select count(*) from public.poll_options where poll_id = v_poll.id) <> 3 then
    raise exception 'POLL FAIL: options not created';
  end if;
  perform set_config('probe.poll', v_poll.id::text, false);
  perform set_config('probe.poll_option', v_option2::text, false);

  -- validation
  v_failed := false;
  begin
    perform public.create_poll(v_trip, 'Only one', array['Yes']);
  exception when others then
    if sqlerrm like '%INVALID_OPTIONS%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: one option accepted'; end if;

  v_failed := false;
  begin
    perform public.create_poll(v_trip, 'Duplicate', array['Yes', ' Yes ']);
  exception when others then
    if sqlerrm like '%INVALID_OPTIONS%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: duplicate options accepted'; end if;

  v_failed := false;
  begin
    perform public.create_poll(v_trip, 'Blank', array['Yes', '   ']);
  exception when others then
    if sqlerrm like '%INVALID_OPTIONS%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: blank option accepted'; end if;

  v_failed := false;
  begin
    perform public.create_poll(v_trip, 'Too many', array['1','2','3','4','5','6','7','8','9','10','11']);
  exception when others then
    if sqlerrm like '%INVALID_OPTIONS%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: 11 options accepted'; end if;

  v_failed := false;
  begin
    perform public.create_poll(v_trip, 'X', array['Yes', 'No']);
  exception when others then
    if sqlerrm like '%INVALID_QUESTION%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: one-char question accepted'; end if;

  -- B votes, then changes the vote: still exactly one row
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  select * into v_vote from public.cast_vote(v_poll.id, v_option1);
  if v_vote.option_id <> v_option1 then raise exception 'POLL FAIL: vote not stored'; end if;

  select * into v_vote from public.cast_vote(v_poll.id, v_option2);
  if v_vote.option_id <> v_option2 or v_vote.created_at <> v_vote.updated_at then
    raise exception 'POLL FAIL: vote change broken';
  end if;
  select count(*) into v_count from public.poll_votes where poll_id = v_poll.id;
  if v_count <> 1 then raise exception 'POLL FAIL: % votes for one member', v_count; end if;

  -- B cannot vote for an option of a different poll
  select * into v_poll2 from public.create_poll(v_trip, 'Second poll', array['A', 'B']);
  v_failed := false;
  begin
    perform public.cast_vote(v_poll.id,
      (select id from public.poll_options where poll_id = v_poll2.id limit 1));
  exception when others then
    if sqlerrm like '%INVALID_OPTION%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: cross-poll option accepted'; end if;

  -- B (creator of the second poll) may close it; a non-creator non-admin may not
  perform public.close_poll(v_poll2.id);
  v_failed := false;
  begin
    perform public.close_poll(v_poll.id);
  exception when others then
    if sqlerrm like '%NOT_ALLOWED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: plain member closed another poll'; end if;

  -- privacy: B sees only their own vote
  select count(*) into v_count from public.poll_votes;
  if v_count <> 1 then raise exception 'POLL FAIL: B sees % votes', v_count; end if;

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  select count(*) into v_count from public.poll_votes;
  if v_count <> 0 then raise exception 'POLL FAIL: A sees % individual votes', v_count; end if;

  -- aggregates are visible to members and count the vote
  select coalesce(sum(vote_count), 0) into v_results from public.get_poll_results(v_trip)
   where poll_id = v_poll.id;
  if v_results <> 1 then raise exception 'POLL FAIL: aggregate % (expected 1)', v_results; end if;
  select vote_count into v_results from public.get_poll_results(v_trip)
   where poll_id = v_poll.id and option_id = v_option2;
  if v_results <> 1 then raise exception 'POLL FAIL: wrong option aggregated'; end if;

  -- close as admin, then reject new votes and changes
  perform public.close_poll(v_poll.id);
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_failed := false;
  begin
    perform public.cast_vote(v_poll.id, v_option1);
  exception when others then
    if sqlerrm like '%POLL_CLOSED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: vote change accepted after close'; end if;

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  v_failed := false;
  begin
    perform public.close_poll(v_poll.id);
  exception when others then
    if sqlerrm like '%POLL_ALREADY_CLOSED%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: double close accepted'; end if;

  -- a left member cannot vote, but their existing vote stays counted
  select * into v_poll2 from public.create_poll(v_trip, 'Open after close', array['X', 'Y']);
  v_option1 := (select id from public.poll_options where poll_id = v_poll2.id and position = 0);
  perform public.mark_member_left(v_b, now());
  set "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  v_failed := false;
  begin
    perform public.cast_vote(v_poll2.id, v_option1);
  exception when others then
    if sqlerrm like '%MEMBER_LEFT%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: left member voted'; end if;

  set "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  select vote_count into v_results from public.get_poll_results(v_trip)
   where poll_id = v_poll.id and option_id = v_option2;
  if v_results <> 1 then raise exception 'POLL FAIL: left member vote disappeared'; end if;

  raise notice 'PASS polls: validation, one vote, change, privacy, closure, left members';
end;
$$;

-- Non-members see nothing and cannot act.
do $$
declare v_trip uuid := current_setting('probe.poll_trip')::uuid; v_failed boolean; v_count bigint;
begin
  set "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  select count(*) into v_count from public.polls;
  if v_count <> 0 then raise exception 'POLL FAIL: outsider sees % polls', v_count; end if;
  select count(*) into v_count from public.poll_options;
  if v_count <> 0 then raise exception 'POLL FAIL: outsider sees options'; end if;

  v_failed := false;
  begin
    perform public.cast_vote(current_setting('probe.poll')::uuid,
      current_setting('probe.poll_option')::uuid);
  exception when others then
    if sqlerrm like '%NOT_MEMBER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: outsider voted'; end if;

  v_failed := false;
  begin
    perform public.get_poll_results(v_trip);
  exception when others then
    if sqlerrm like '%NOT_MEMBER%' then v_failed := true; else raise; end if;
  end;
  if not v_failed then raise exception 'POLL FAIL: outsider read aggregates'; end if;

  raise notice 'PASS polls: non-member isolation';
end;
$$;

-- The primary key is the duplicate-vote guarantee even for a privileged write.
reset role;
do $$
declare
  v_poll uuid;
  v_member uuid;
  v_option uuid;
  v_trip uuid;
  v_failed boolean;
begin
  select poll_id, trip_id, member_id, option_id
    into v_poll, v_trip, v_member, v_option
    from public.poll_votes limit 1;

  v_failed := false;
  begin
    insert into public.poll_votes (poll_id, member_id, option_id, trip_id)
    values (v_poll, v_member, v_option, v_trip);
  exception when unique_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'POLL FAIL: duplicate vote row accepted'; end if;
  raise notice 'PASS polls: primary key blocks duplicate votes';
end;
$$;
