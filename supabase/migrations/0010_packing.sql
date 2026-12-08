-- ============================================================================
-- 0010_packing.sql
--
-- Collaborative packing checklist.
--   * clients are read-only (one SELECT policy, no write policies)
--   * every mutation is a SECURITY DEFINER RPC with an explicit membership
--     check and version CAS (two members ticking the same item cannot both win)
--   * member references are composite + deferred, like expenses, so a trip can
--     cascade but a member with history cannot be deleted silently
-- ============================================================================

create type public.packing_category as enum (
  'clothing', 'toiletries', 'documents', 'electronics', 'medicines', 'essentials'
);

create table public.packing_items (
  id                 uuid primary key default gen_random_uuid(),
  trip_id            uuid not null references public.trips (id) on delete cascade,
  title              text not null,
  category           public.packing_category not null default 'essentials',
  assigned_member_id uuid,
  is_packed          boolean not null default false,
  packed_by          uuid,
  packed_at          timestamptz,
  created_by_member  uuid not null,
  version            integer not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint packing_items_title_len  check (char_length(btrim(title)) between 1 and 120),
  constraint packing_items_version_pos check (version >= 1),
  -- packed state and its audit trail can never disagree
  constraint packing_items_packed_consistent check (
    (is_packed and packed_by is not null and packed_at is not null)
    or (not is_packed and packed_by is null and packed_at is null)
  ),
  constraint packing_items_id_trip_uq unique (id, trip_id)
);

alter table public.packing_items
  add constraint packing_items_assigned_fk
    foreign key (assigned_member_id, trip_id)
    references public.trip_members (id, trip_id)
    deferrable initially deferred,
  add constraint packing_items_packed_by_fk
    foreign key (packed_by, trip_id)
    references public.trip_members (id, trip_id)
    deferrable initially deferred,
  add constraint packing_items_created_by_fk
    foreign key (created_by_member, trip_id)
    references public.trip_members (id, trip_id)
    deferrable initially deferred;

create index packing_items_trip_category_idx on public.packing_items (trip_id, category);
create index packing_items_trip_created_idx  on public.packing_items (trip_id, created_at);

alter table public.packing_items enable row level security;

create policy packing_items_select on public.packing_items
  for select to authenticated
  using (public.is_trip_member(trip_id));

grant select on public.packing_items to authenticated;
revoke all on public.packing_items from anon;

-- ---------------------------------------------------------------------------
-- add_packing_item
-- ---------------------------------------------------------------------------
create or replace function public.add_packing_item(
  p_trip_id            uuid,
  p_title              text,
  p_category           public.packing_category default 'essentials',
  p_assigned_member_id uuid default null
)
returns public.packing_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_title  text := nullif(btrim(p_title), '');
  v_item   public.packing_items;
begin
  v_member := public.assert_member(p_trip_id);
  perform public.assert_trip_active(p_trip_id);

  if v_title is null or char_length(v_title) > 120 then
    raise exception 'INVALID_TITLE' using errcode = 'P0001';
  end if;
  if p_category is null then
    raise exception 'INVALID_CATEGORY' using errcode = 'P0001';
  end if;
  if p_assigned_member_id is not null and not exists (
    select 1 from public.trip_members m
     where m.id = p_assigned_member_id and m.trip_id = p_trip_id
  ) then
    raise exception 'MEMBER_NOT_IN_TRIP' using errcode = 'P0001';
  end if;

  insert into public.packing_items (trip_id, title, category, assigned_member_id, created_by_member)
  values (p_trip_id, v_title, p_category, p_assigned_member_id, v_member)
  returning * into v_item;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (p_trip_id, v_member, 'packing.added', jsonb_build_object('title', v_title));

  return v_item;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_packing_item (title / category / assignee) with version CAS
-- ---------------------------------------------------------------------------
create or replace function public.update_packing_item(
  p_item_id            uuid,
  p_title              text,
  p_category           public.packing_category,
  p_assigned_member_id uuid,
  p_expected_version   integer
)
returns public.packing_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member  uuid;
  v_title   text := nullif(btrim(p_title), '');
  v_current public.packing_items;
  v_item    public.packing_items;
begin
  select * into v_current from public.packing_items where id = p_item_id;
  if v_current.id is null then
    raise exception 'PACKING_ITEM_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_current.trip_id);
  perform public.assert_trip_active(v_current.trip_id);

  if v_title is null or char_length(v_title) > 120 then
    raise exception 'INVALID_TITLE' using errcode = 'P0001';
  end if;
  if p_category is null then
    raise exception 'INVALID_CATEGORY' using errcode = 'P0001';
  end if;
  if p_assigned_member_id is not null and not exists (
    select 1 from public.trip_members m
     where m.id = p_assigned_member_id and m.trip_id = v_current.trip_id
  ) then
    raise exception 'MEMBER_NOT_IN_TRIP' using errcode = 'P0001';
  end if;

  update public.packing_items p
     set title = v_title,
         category = p_category,
         assigned_member_id = p_assigned_member_id,
         version = p.version + 1,
         updated_at = now()
   where p.id = p_item_id
     and p.version = p_expected_version
  returning * into v_item;

  if v_item.id is null then
    select * into v_current from public.packing_items where id = p_item_id;
    raise exception 'PACKING_CONFLICT'
      using errcode = 'P0001',
            detail = format('current_version=%s', v_current.version);
  end if;

  return v_item;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_packing_item_packed with version CAS
-- ---------------------------------------------------------------------------
create or replace function public.set_packing_item_packed(
  p_item_id          uuid,
  p_packed           boolean,
  p_expected_version integer
)
returns public.packing_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member  uuid;
  v_current public.packing_items;
  v_item    public.packing_items;
begin
  select * into v_current from public.packing_items where id = p_item_id;
  if v_current.id is null then
    raise exception 'PACKING_ITEM_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_current.trip_id);
  perform public.assert_trip_active(v_current.trip_id);

  if p_packed is null then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;

  update public.packing_items p
     set is_packed = p_packed,
         packed_by = case when p_packed then v_member else null end,
         packed_at = case when p_packed then now() else null end,
         version = p.version + 1,
         updated_at = now()
   where p.id = p_item_id
     and p.version = p_expected_version
  returning * into v_item;

  if v_item.id is null then
    select * into v_current from public.packing_items where id = p_item_id;
    raise exception 'PACKING_CONFLICT'
      using errcode = 'P0001',
            detail = format('current_version=%s', v_current.version);
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_current.trip_id, v_member,
          case when p_packed then 'packing.packed' else 'packing.unpacked' end,
          jsonb_build_object('title', v_item.title));

  return v_item;
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_packing_item with version CAS
-- ---------------------------------------------------------------------------
create or replace function public.delete_packing_item(
  p_item_id          uuid,
  p_expected_version integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member  uuid;
  v_current public.packing_items;
begin
  select * into v_current from public.packing_items where id = p_item_id;
  if v_current.id is null then
    raise exception 'PACKING_ITEM_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_member := public.assert_member(v_current.trip_id);
  perform public.assert_trip_active(v_current.trip_id);

  delete from public.packing_items p
   where p.id = p_item_id and p.version = p_expected_version;

  if not found then
    select * into v_current from public.packing_items where id = p_item_id;
    raise exception 'PACKING_CONFLICT'
      using errcode = 'P0001',
            detail = format('current_version=%s', v_current.version);
  end if;

  insert into public.activity_log (trip_id, actor_member_id, kind, payload)
  values (v_current.trip_id, v_member, 'packing.deleted',
          jsonb_build_object('title', v_current.title));
end;
$$;

revoke execute on function public.add_packing_item(uuid, text, public.packing_category, uuid) from public, anon;
revoke execute on function public.update_packing_item(uuid, text, public.packing_category, uuid, integer) from public, anon;
revoke execute on function public.set_packing_item_packed(uuid, boolean, integer) from public, anon;
revoke execute on function public.delete_packing_item(uuid, integer) from public, anon;

grant execute on function public.add_packing_item(uuid, text, public.packing_category, uuid) to authenticated;
grant execute on function public.update_packing_item(uuid, text, public.packing_category, uuid, integer) to authenticated;
grant execute on function public.set_packing_item_packed(uuid, boolean, integer) to authenticated;
grant execute on function public.delete_packing_item(uuid, integer) to authenticated;
