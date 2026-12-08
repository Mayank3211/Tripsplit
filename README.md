# TripSplit

**Plan the route. Split the bill. Settle in two transfers.**

A collaborative trip planner: a multi-stop route, people who join and leave mid-trip, expenses
split to the paise, live balances, and a settlement plan that states honestly whether it is
provably minimal.

Built for **GDG IIT Patna × Hack2Skill — PromptWars**.

- **Live app:** https://tripsplit-hazel-one.vercel.app/
- **Stack:** Next.js 15 (App Router) · TypeScript · Tailwind v4 · Supabase (Postgres, RLS, Auth) · Vercel
- **No mocking:** every screen reads real rows through row-level security and every write is a
  database function.

---

## The things that usually break, and how they are handled here

| Failure mode | How TripSplit avoids it |
| --- | --- |
| ₹999.99 split three ways shows ₹333.33 × 3 = ₹999.99 but the ledger is off by a paise | Money is `bigint` paise end to end. Equal splits use integer division plus a deterministic remainder (earliest joiner first, then member id). `Σ shares = amount` is enforced by a deferred constraint trigger **and** re-checked inside `save_expense`. |
| A 19-digit amount loses precision through JSON | PostgREST serialises `BIGINT` as a JSON number and JavaScript silently rounds it. Every money column is read through a `text`-casting view (`v_expenses`, `v_expense_shares`, `v_settlement_payments`), and the app parses those strings into `bigint`. RPCs never return money. |
| Someone who joined at 15:00 is charged for the 11:00 breakfast | Participation uses **instants**, not dates: half-open window `[joined_at, left_at)` compared against `expense_at`. Same-day but earlier means excluded. |
| A placeholder quietly joins every automatic split | Placeholders have `joined_at = NULL` and appear in no automatic split. They are shown under *“Placeholders — explicit assignment only”* and require an admin to assign them. Claiming a placeholder keeps the same member row, so every historical share and payment stays attached. |
| Two people edit the same expense and one silently overwrites the other | `expenses.version` with compare-and-swap: `UPDATE … WHERE version = expected`. A stale write raises `EXPENSE_CONFLICT` and the UI shows the newer version instead of writing over it. |
| The “minimum settlement” is claimed but is actually greedy | An exact subset DP runs for up to 15 non-zero balances inside a 250 ms budget. Above that, over budget, or if values exceed `Number.MAX_SAFE_INTEGER`, it falls back to deterministic greedy and the UI **says “greedy · not optimal”** with the reason. Never overclaimed. |
| Changing the trip timezone silently moves past expenses to a different day | Day buckets are derived on read from `expense_at` + the trip timezone. There is no stored local-date column to go stale. The timezone itself locks once any expense exists (`TIMEZONE_LOCKED`). |
| Origin/destination copied into `trips` and one copy drifts | `trips` has **no** origin/destination columns. They are derived from the first and last stop by position, and the route can never drop below two stops. |
| A client writes directly to a table and bypasses the rules | Every table is SELECT-only for clients (one policy each, zero INSERT/UPDATE/DELETE policies). All writes go through `SECURITY DEFINER` functions with fixed `search_path = ''`, explicit membership/role checks, and no `EXECUTE` grant to `anon`. |
| Deleting a trip is blocked by a member FK, or history is orphaned | Member-referencing FKs are `NO ACTION DEFERRABLE INITIALLY DEFERRED`: a whole trip cascades cleanly, but a member with financial history cannot be deleted. |

---

## Architecture

A modular monolith with hard dependency directions:

```
src/domain/         pure TypeScript. No React, no Supabase, no I/O.
  money.ts          bigint paise, exact formatting, Indian grouping
  eligibility.ts    instant windows, inclusion reasons
  split.ts          equal + exact splits, deterministic remainders
  balances.ts       paid − consumed ± settlements (Σ net = 0)
  settlement.ts     exact subset DP + greedy fallback + guards
  analytics.ts      category/day aggregates using trip-local dates

src/server/         the only layer that talks to Supabase
  data.ts           one read model per trip (views only)
  actions.ts        server actions → RPCs, typed ActionResult
  errors.ts         token → human copy, no SQL leakage
  schemas.ts        zod validation at the boundary

src/app/            Next.js App Router routes (server components)
src/components/     UI primitives and shared client widgets
supabase/           migrations + local verification probes
```

Money crosses the JSON boundary **only** as a decimal string. `formatPaise` groups digits with
string arithmetic, so even a value larger than `Number.MAX_SAFE_INTEGER` renders exactly. Charts are
the one place a number is required, guarded by `toChartNumber` (and reported if it ever overflows).

### The write path

```
UI form ──► resolveShares() (pure) ──► server action ──► zod ──► RPC
                                                             │
                     membership · role · trip status · live member rows
                     inclusion-reason validation · SUM(shares) = amount
                     version CAS · deferred balance trigger
                                                             ▼
                                                        Postgres
```

The client can preview a split instantly, but the database re-derives and re-validates everything.
The preview is a convenience, never the source of truth.

---

## Demo walkthrough

1. **Start a guest session** — anonymous Supabase Auth, just a display name.
2. **Seed the demo trip** (button on `/trips`). It calls the real RPCs — `create_trip`, `add_stop`
   (including a mid-route insert), `add_placeholder_member`, `save_expense` — so the seed doubles as
   an integration test. It is idempotent; calling it twice returns the same trip.
   The demo has Delhi → Jaipur → Ajmer → Pushkar → Udaipur, three placeholders, and four expenses:
   a fixed stay, a dinner, a ₹999.99 train fare split exactly three ways, and a scooter rental.
3. **Switch identity** — “Add another guest”, join with the invite code, then switch back from the
   header. Two separate anonymous sessions, two rows in `trip_members`, real balances.
4. **Claim a placeholder** — join with the code and pick “That’s me”. Watch the balance change while
   the historical shares stay attached to the same member id.
5. **Try to break it** — edit the same expense from two identities; the second save gets a conflict
   card. Change the trip timezone after an expense exists; it refuses. Try to add a stop past the
   end of the route; positions re-link.

---

## Local setup

### 1. Supabase project

Create a project, then run the migrations in order. Either paste each file from
`supabase/migrations/` into the SQL editor, or use the CLI:

```bash
supabase link --project-ref <ref>
supabase db push
```

Migrations:

| File | Purpose |
| --- | --- |
| `0001_types_and_tables.sql` | enums, 7 tables, money-as-text views |
| `0002_constraints_indexes_triggers.sql` | composite FKs, checks, deferred balance trigger |
| `0003_rls_and_helpers.sql` | membership helpers, SELECT-only policies, anon revokes |
| `0004_rpcs_and_grants.sql` | the whole mutation surface + explicit grants |
| `0005_demo_seed_data.sql` | idempotent demo seed via real RPCs |
| `0006_placeholder_preview.sql` | code-scoped placeholder list for the invite page |
| `0007_route_minimum.sql` | route can never shrink below origin + destination |
| `0008_route_leg_invariant.sql` | the origin never carries an incoming-leg mode |
| `0009_stop_coordinates.sql` | coordinate editing on the stop RPCs + integrity constraints |
| `0010_packing.sql` | shared packing checklist (RLS + version CAS) |
| `0011_polls.sql` | polls with private votes and aggregate results |
| `0012_realtime_publication.sql` | guarded Realtime publication for collaborative tables |

### 2. Enable anonymous sign-ins

Authentication → Providers → **Anonymous sign-ins: ON**. The app uses anonymous sessions so an
evaluator can try multi-user flows without email verification. If it is off, the login screen says
exactly which setting to flip.

### 3. Environment

```bash
cp .env.example .env.local
```

```
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
```

### 4. Run

```bash
npm install
npm run dev
```

---

## Verification

**Domain (pure, no database):** 97 unit tests.

```bash
npm test
```

They cover exact money parsing/formatting at 2^53+1, the 15:00-join vs 11:00-expense case,
half-open leave windows, placeholder exclusion, deterministic equal remainders, exact-split
mismatch reporting, `Σ net = 0`, greedy vs exact transfer counts over 300 random ledgers, all three
settlement fallbacks, and trip-local day bucketing across a UTC/IST boundary.

**Database (real Postgres, real migrations):**

```bash
npm run test:db
```
This creates a scratch database, applies the auth stub plus all eight migrations, seeds the demo
through the RPCs, and then asserts:

- the seed is idempotent, every expense balances, placeholders never appear with `reason = 'auto'`,
  placeholder share snapshots have `member_joined_at IS NULL`;
- route order is `Delhi>Jaipur>Ajmer>Pushkar>Udaipur` after a mid-route insert;
- a placeholder in an automatic split raises `PLACEHOLDER_NOT_AUTO`;
- an unbalanced split raises `SPLIT_MISMATCH`;
- a stale version raises `EXPENSE_CONFLICT` and the newer row survives;
- changing the timezone with expenses raises `TIMEZONE_LOCKED`;
- a direct `INSERT` into `expense_shares` is denied even for a legitimate member;
- an outsider reads zero trips/expenses/shares and cannot call a mutating RPC;
- `anon` has no `EXECUTE` on the mutation surface and no `SELECT` on expenses;
- deleting a member with history fails with `23503`, while deleting a trip cascades with no orphans;
- the route cannot drop below two stops;
- invalid expenses are rejected: empty shares, duplicates, zero/negative amounts, negative shares,
  under- and over-sums, cross-trip members and payers, unknown inclusion reasons;
- join/leave boundaries are exact instants (`[joined_at, left_at)`), overrides require an admin,
  and a false override is normalised to `auto`;
- a placeholder claimed by two users is only claimed once, and claiming preserves the member id,
  every share and the historical payer;
- the deferred balance trigger fires at commit;
- closed trips reject mutations, and the anon/authenticated grant sweeps are clean;
- settlements record, delete, stay inside the trip, and keep `BIGINT` precision;
- the full journey (create → placeholder → hotel → join → before/after expenses → claim → late
  join → settlement) ends with exact balances and a ledger that nets to zero.

**Live project (public API only, exactly like the browser):**

```bash
node --env-file=.env.local scripts/e2e-supabase.mjs
```

Against the deployed Supabase project it creates two anonymous identities, seeds the demo,
claims a placeholder, and asserts: exact string money (₹13,599.99 total), balanced expenses,
placeholder exclusion, route order, stranger RLS isolation, claim-preserves-history, the
instant-based ineligibility rule, the admin requirement for overrides, `EXPENSE_CONFLICT` on a
stale edit, the timezone lock, and denial of direct table writes. It deletes what it created.

Read-only catalog verification of the deployed schema:

```bash
node --env-file=.env.local scripts/db-run.mjs --file supabase/tests/remote/verify.sql
```

---

## Security model

- One SELECT policy per table; **no** client write policies at all.
- Every RPC: `SECURITY DEFINER`, `SET search_path = ''`, fully qualified `public.*` / `auth.uid()`,
  explicit `assert_member` / `assert_admin` / `assert_trip_active`, then `REVOKE … FROM public, anon`
  and `GRANT EXECUTE … TO authenticated`.
- The invite page can show unclaimed placeholders without exposing the member list: a narrow RPC
  returns only `(member_id, display_name)` for one trip, and only if the caller already knows its code.
- Guest identity switching restores that identity’s own refresh token. It grants no extra access —
  RLS decides what each identity can see.

## Known limits

- Exact settlement is exponential; capped at 15 non-zero balances with a 250 ms budget. Above that
  the plan is greedy and labelled as such.
- Anonymous sessions are device-local. Clearing site data loses the identity, not the trip data.
- Currency is INR-first (formatting, grouping); the schema stores a 3-letter currency and the
  formatter falls back to a prefix for others.
- Realtime push is not wired up; balances refresh on navigation and after each write. Every write is
  transactional, so a refresh always shows a consistent ledger.
