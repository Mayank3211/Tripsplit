-- ============================================================================
-- 0012_realtime_publication.sql
--
-- Enables Supabase Realtime for the collaborative tables. The publication is
-- created by the Supabase platform, not by our schema, so this is guarded:
-- locally it is a no-op, on Supabase it takes effect.
--
-- poll_votes is deliberately NOT published: realtime row events would leak
-- individual votes. Members get aggregate counts from get_poll_results.
--
-- replica identity full makes DELETE events carry the trip_id so the client
-- filter works (a delete otherwise only carries the primary key).
-- ============================================================================

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'packing_items'
    ) then
      alter publication supabase_realtime add table public.packing_items;
    end if;
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'polls'
    ) then
      alter publication supabase_realtime add table public.polls;
    end if;
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'poll_options'
    ) then
      alter publication supabase_realtime add table public.poll_options;
    end if;
  end if;
end;
$$;

alter table public.packing_items replica identity full;
alter table public.polls         replica identity full;
alter table public.poll_options  replica identity full;
