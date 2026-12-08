-- ============================================================================
-- 0011_polls.sql
--
-- Group voting with single-choice polls.
--   * one vote per member per poll is a PRIMARY KEY, not an application check
--   * cast_vote and close_poll both lock the poll row, so a vote can never
--     land in a poll that is being closed concurrently
--   * individual votes are private: poll_votes is readable ONLY by its owner;
--     everyone else gets aggregate counts from get_poll_results
--   * a closed poll rejects inserts and changes
-- ============================================================================

create type public.poll_status as enum ('open', 'closed');

create table public.polls (
  id                uuid primary key default gen_random_uuid(),
  trip_id           uuid not null references public.trips (id) on delete cascade,
  question          text not null,
  status            public.poll_status not null default 'open',
  created_by_member uuid not null,
  closed_by_member  uuid,
  closed_at         timestamptz,
  version           integer not null default 1,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint polls_question_len check (char_length(btrim(question)) between 3 and 200),
  constraint polls_version_pos  check (version >= 1),
  constraint polls_closed_consistent check (
    (status = 'open'   and closed_at is null     and closed_by_member is null)
    or
    (status = 'closed' and closed_at is not null and closed_by_member is not null)
  ),
  constraint polls_id_trip_uq unique (id, trip_id)
);

alter table public.polls
  add constraint polls_created_by_fk
    foreign key (created_by_member, trip_id)
    references public.trip_members (id, trip_id)
    deferrable initially deferred,
  add constraint polls_closed_by_fk
    foreign key (closed_by_member, trip_id)
    references public.trip_members (id, trip_id)
    deferrable initially deferred;

create index polls_trip_created_idx on public.polls (trip_id, created_at desc);

create table public.poll_options (
  id         uuid primary key default gen_random_uuid(),
  poll_id    uuid not null,
  trip_id    uuid not null,
  label      text not null,
  position   integer not null,
  created_at timestamptz not null default now(),

  constraint poll_options_label_len check (char_length(btrim(label)) between 1 and 80),
  constraint poll_options_position_pos check (position >= 0),
  constraint poll_options_poll_fk
    foreign key (poll_id, trip_id) references public.polls (id, trip_id) on delete cascade,
  constraint poll_options_id_poll_uq unique (id, poll_id),
  constraint poll_options_poll_position_uq unique (poll_id, position)
);

create index poll_options_poll_idx on public.poll_options (poll_id, position);

create table public.poll_votes (
  poll_id    uuid not null,
  member_id  uuid not null,
  option_id  uuid not null,
  trip_id    uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One vote per member per poll. This is the duplicate-vote guarantee under
  -- concurrency; the RPC upserts against it.
  constraint poll_votes_pk primary key (poll_id, member_id),
  constraint poll_votes_option_fk
    foreign key (option_id, poll_id) references public.poll_options (id, poll_id) on delete cascade,
  constraint poll_votes_poll_fk
    foreign key (poll_id, trip_id) references public.polls (id, trip_id) on delete cascade,
  constraint poll_votes_member_fk
    foreign key (member_id, trip_id) references public.trip_members (id, trip_id)
    deferrable initially deferred
);

create index poll_votes_option_idx on public.poll_votes (option_id);
create index poll_votes_trip_idx   on public.poll_votes (trip_id);

-- ---------------------------------------------------------------------------
-- RLS: polls and options are trip-readable; votes are private to the voter.
-- ---------------------------------------------------------------------------
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;

create policy polls_select on public.polls
  for select to authenticated
  using (public.is_trip_member(trip_id));

create policy poll_options_select on public.poll_options
  for select to authenticated
  using (public.is_trip_member(trip_id));

-- Deliberately NOT trip-readable: no member can see anybody else's vote.
create policy poll_votes_select_own on public.poll_votes
  for select to authenticated
  using (member_id = public.current_member_id(trip_id));

grant select on public.polls, public.poll_options, public.poll_votes to authenticated;
revoke all on public.polls, public.poll_options, public.poll_votes from anon;

-- ---------------------------------------------------------------------------
-- create_poll
-- ---------------------------------------------------------------------------
create or replace function public.create_poll(
  p_trip_id uuid,
  p_question text,
  p_options text[]
)
returns public.polls
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member   uuid;
  v_question text := nullif(btrim(p_question), '');
  v_poll     public.polls;
  v_option   text;
  v_count    integer;
  v_distinct integer;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  if v_question is null or char_length(v_question) < 3 or char_length(v_question) > 200 then
    raise exception 'INVALID_QUESTION' using errcode = 'P0001';
  end if;

  if p_options is null then
    raise exception 'INVALID_OPTIONS' using errcode = 'P0001';
  end if;

  select count(*)::integer, count(distinct btrim(o))::integer
    into v_count, v_distinct
    from unnest(p_options) as o;

  if v_count < 2 or v_count > 10
     or v_count <> v_distinct
     or exists (select 1 from unnest(p_options) as o where nullif(btrim(o), '') is null) then
    raise exception 'INVALID_OPTIONS' using errcode = 'P0001';
  end if;

  insert into public.polls (trip_id, question, created_by_member)
  values (p_trip_id, v_question, v_member)
  returning * into v_poll;

  for v_option, v_count in
    select btrim(o), ord - 1
      from unnest(p_options) with ordinality as u(o, ord)
  loop
    insert into public.poll_options (poll_id, trip_id, label, position)
    values (v_poll.id, p_trip_id, v_option, v_count);
  end loop;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member, 'poll.created', jsonb_build_object('question', v_question));

  return v_poll;
end;
$$;

-- ---------------------------------------------------------------------------
-- cast_vote: one vote per member, changeable while open; serialised with
-- close_poll by locking the poll row.
-- ---------------------------------------------------------------------------
create or replace function public.cast_vote(
  p_poll_id   uuid,
  p_option_id uuid
)
returns public.poll_votes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poll   public.polls;
  v_member public.trip_members;
  v_vote   public.poll_votes;
begin
  select * into v_poll from public.polls where id = p_poll_id;
  if v_poll.id is null then
    raise exception 'POLL_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- assert_member does not consider left_at, so check the window explicitly.
  select * into v_member
    from public.trip_members m
   where m.trip_id = v_poll.trip_id and m.user_id = auth.uid();
  if v_member.id is null then
    raise exception 'NOT_MEMBER' using errcode = '42501';
  end if;
  if v_member.left_at is not null then
    raise exception 'MEMBER_LEFT' using errcode = 'P0001';
  end if;

  -- Serialise against close_poll. Whoever locks first wins; a vote can never
  -- be written into a poll that is closed by a concurrent transaction.
  select * into v_poll from public.polls where id = p_poll_id for update;
  if v_poll.status <> 'open' then
    raise exception 'POLL_CLOSED' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.poll_options o
     where o.id = p_option_id and o.poll_id = p_poll_id
  ) then
    raise exception 'INVALID_OPTION' using errcode = 'P0001';
  end if;

  insert into public.poll_votes (poll_id, member_id, option_id, trip_id)
  values (p_poll_id, v_member.id, p_option_id, v_poll.trip_id)
  on conflict (poll_id, member_id) do update
    set option_id = excluded.option_id,
        updated_at = now()
  returning * into v_vote;

  return v_vote;
end;
$$;

-- ---------------------------------------------------------------------------
-- close_poll: creator or trip admin.
-- ---------------------------------------------------------------------------
create or replace function public.close_poll(p_poll_id uuid)
returns public.polls
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poll   public.polls;
  v_member uuid;
begin
  select * into v_poll from public.polls where id = p_poll_id;
  if v_poll.id is null then
    raise exception 'POLL_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_poll.trip_id);
  perform public.assert_trip_active(v_poll.trip_id);

  if v_poll.created_by_member <> v_member and not public.is_trip_admin(v_poll.trip_id) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  -- Same lock as cast_vote: closure and voting cannot interleave.
  select * into v_poll from public.polls where id = p_poll_id for update;
  if v_poll.status = 'closed' then
    raise exception 'POLL_ALREADY_CLOSED' using errcode = 'P0001';
  end if;

  update public.polls p
     set status = 'closed',
         closed_at = now(),
         closed_by_member = v_member,
         version = p.version + 1,
         updated_at = now()
   where p.id = p_poll_id
  returning * into v_poll;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_poll.trip_id, v_member, 'poll.closed',
          jsonb_build_object('question', v_poll.question));

  return v_poll;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_poll_results: aggregates only. No member ids, no option-level voters.
-- ---------------------------------------------------------------------------
create or replace function public.get_poll_results(p_trip_id uuid)
returns table (
  poll_id    uuid,
  option_id  uuid,
  vote_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_member(p_trip_id);

  return query
    select o.poll_id, o.id, count(v.member_id)::integer
      from public.poll_options o
      left join public.poll_votes v
        on v.option_id = o.id and v.poll_id = o.poll_id
     where o.trip_id = p_trip_id
     group by o.poll_id, o.id, o.position
     order by o.poll_id, o.position;
end;
$$;

revoke execute on function public.create_poll(uuid, text, text[]) from public, anon;
revoke execute on function public.cast_vote(uuid, uuid) from public, anon;
revoke execute on function public.close_poll(uuid) from public, anon;
revoke execute on function public.get_poll_results(uuid) from public, anon;

grant execute on function public.create_poll(uuid, text, text[]) to authenticated;
grant execute on function public.cast_vote(uuid, uuid) to authenticated;
grant execute on function public.close_poll(uuid) to authenticated;
grant execute on function public.get_poll_results(uuid) to authenticated;
