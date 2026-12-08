-- ============================================================================
-- READ-ONLY verification against a deployed Supabase project.
--   node --env-file=.env.local scripts/db-run.mjs --file supabase/tests/remote/verify.sql
-- It inspects the catalog only: no writes, no seed data.
-- ============================================================================

-- 1. Shape: 7 tables + 4 money views
select 'relations' as check,
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r' and c.relname in
           ('trips','trip_members','stops','expenses','expense_shares',
            'settlement_payments','activity_log')) as tables,
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'v' and c.relname in
           ('v_expenses','v_expense_shares','v_settlement_payments','v_trip_overview')) as views;

-- 2. RLS enabled on every base table
select c.relname, c.relrowsecurity as rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r'
 order by c.relname;

-- 3. Exactly one policy per table, SELECT only
select tablename, cmd, policyname
  from pg_policies where schemaname = 'public' order by tablename, cmd;

-- 4. Every SECURITY DEFINER function pins search_path
select p.proname,
       p.prosecdef as security_definer,
       p.proconfig as config
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef
   and (p.proconfig is null or not exists (
         select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
 order by p.proname;

-- 5. anon must not execute the mutation surface; authenticated must
select 'anon save_expense'      as check, has_function_privilege('anon', 'public.save_expense(uuid,uuid,integer,text,bigint,public.expense_category,timestamptz,uuid,public.split_type,boolean,text,jsonb)', 'execute') as allowed
union all
select 'anon create_trip',       has_function_privilege('anon', 'public.create_trip(text,text,text,text,date,date,public.travel_mode,char,text)', 'execute')
union all
select 'anon seed_demo_trip',    has_function_privilege('anon', 'public.seed_demo_trip()', 'execute')
union all
select 'auth save_expense',     has_function_privilege('authenticated', 'public.save_expense(uuid,uuid,integer,text,bigint,public.expense_category,timestamptz,uuid,public.split_type,boolean,text,jsonb)', 'execute')
union all
select 'auth seed_demo_trip',   has_function_privilege('authenticated', 'public.seed_demo_trip()', 'execute');

-- 6. anon must not read expenses directly or through the view
select 'anon expenses select' as check, has_table_privilege('anon', 'public.expenses', 'select') as allowed
union all
select 'anon v_expenses select', has_table_privilege('anon', 'public.v_expenses', 'select')
union all
select 'auth v_expenses select', has_table_privilege('authenticated', 'public.v_expenses', 'select');

-- 7. Views must be security_invoker so RLS still applies through them
select c.relname, c.reloptions
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'v'
 order by c.relname;

-- 8. Composite FKs deferrable + deferred, and the balance trigger
select con.conname, con.condeferrable, con.condeferred
  from pg_constraint con join pg_namespace n on n.oid = con.connamespace
 where n.nspname = 'public'
   and con.contype = 'f'
   and con.conname in ('expense_shares_expense_trip_fkey','expense_shares_member_trip_fkey')
 order by con.conname;

select tgname, tgdeferrable, tginitdeferred, tgisinternal
  from pg_trigger
 where tgrelid = 'public.expense_shares'::regclass and not tgisinternal;
