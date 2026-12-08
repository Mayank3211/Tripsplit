# TripSplit

**Plan the route. Split the bill. Settle in two transfers.**

A collaborative trip planner: a multi-stop route on a map, people who join and leave mid-trip,
expenses split to the paise, live balances, a settlement plan that states honestly whether it is
provably minimal, a shared packing checklist, group polls and per-stop weather.

Built for **GDG IIT Patna × Hack2Skill — PromptWars**.

- **Live app:** https://tripsplit-hazel-one.vercel.app/
- **No mocking:** every screen reads real rows through row-level security and every write is a
  database function.

---

## What you can do

- **Route & map** — add, rename, reorder and delete stops; origin and destination are always the
  first and last stop. Stops with coordinates appear on an OpenStreetMap map in itinerary order.
- **Expenses & balances** — log who paid what, split equally or by exact amounts, with people and
  placeholders. Every expense is balanced to the paise; balances are `paid − consumed ± settlements`.
- **Settle up** — the exact minimum-transfer plan for up to 15 non-zero balances, with a labelled
  greedy fallback and a record of payments actually made.
- **Packing** — a shared checklist by category, assignable to members, with packed/unpacked audit
  and live updates.
- **Polls** — single-choice group votes (destination, hotel, activity…), one vote per member,
  changeable while open, with anonymous aggregate results.
- **Weather** — an Open-Meteo forecast for each stop's dates, shown honestly when it is unavailable.
- **Members & identities** — placeholders that can be claimed later, admins, left members, and a
  demo identity switcher built on separate anonymous sessions.

---

## Stack: what, why, and what it replaces

| Layer | What we use | Why this | Alternative and why not |
| --- | --- | --- | --- |
| Framework | **Next.js 15 (App Router)** | React Server Components keep money math, session handling and SQL access on the server; server actions remove hand-written API routes; route-level `loading`/`error` boundaries give good UX for free; it deploys natively to Vercel. | A client SPA + separate API doubles the surface (and would ship the anon key to the browser anyway, just with more glue). The older Pages Router has no server actions or RSC. |
| Language | **TypeScript, strict** | `bigint` money, discriminated `ActionResult` unions and Zod-inferred boundary types turn whole classes of bugs into compile errors. | Plain JS cannot express "this is paise, not rupees" and loses bigint safety. |
| Styling / UI | **Tailwind v4** + hand-written primitives (`Button`, `Dialog`, `Card`, `Field`…) | Zero runtime CSS, tiny CSS output, and a bottom-sheet dialog that works on mobile without a heavy component library. shadcn-style: the components are ours to read and change. | A heavyweight UI kit adds runtime JS and a design we would fight. |
| Database | **Supabase Postgres** | The rules that matter here are relational: composite foreign keys, check constraints, deferred triggers, transactions and row-level security. All of it is enforced where it cannot be bypassed. | A document store cannot express `SUM(shares) = amount` or one-vote-per-member as a key, and would push every invariant into application code. |
| Auth | **Supabase anonymous sessions** (with a display name) | A judge can try the multi-user flow in seconds, no email verification. It is still a real JWT, so RLS behaves exactly as it would for a registered account. | Magic links add an email round-trip for no security benefit here. No auth at all makes "collaborative" undemonstrable. |
| Realtime | **Supabase Realtime** (`postgres_changes`) | Packing items and poll changes arrive without polling, and RLS is applied to each delivered row. | Polling burns quota and is always stale. A custom websocket server is extra infrastructure for the same result. |
| Access control | **RLS + `SECURITY DEFINER` RPCs** | Two independent layers: clients have no write path at all, and even if a grant were wrong, RLS still decides row visibility. | Trusting the client or a single "isAdmin" check in the UI is how group apps leak other groups' data. |
| Money | **`bigint` paise** | Exact integer arithmetic; no floating point anywhere near a ledger. Serialized as decimal **strings** at the JSON boundary because PostgREST would turn `BIGINT` into a lossy JS number. | JavaScript `number` silently loses paise above 2^53 and accumulates rounding errors even below it. |
| Map | **Leaflet + OpenStreetMap tiles** | Free, no API key, tiny API, dynamically imported so it never runs during SSR. | Google Maps needs a key and billing; Mapbox needs a token. |
| Weather / geocoding | **Open-Meteo** | Free, no key, per-coordinate daily forecast and place lookup. | Paid weather APIs add a secret to manage for the same demo value. |
| Tests | **Vitest** + real-Postgres probe suites | Fast pure tests for domain math, and the *actual* migrations + RLS + constraints exercised in Postgres rather than mocks. | Mocked "database" tests cannot prove that RLS or a composite FK actually works. |
| Deployment | **Vercel** | First-class Next.js hosting; environment variables stay server-side. | Self-hosting adds ops work with no product benefit. |

---

## The things that usually break, and how they are handled here

| Failure mode | How TripSplit avoids it |
| --- | --- |
| ₹999.99 split three ways shows ₹333.33 × 3 = ₹999.99 but the ledger is off by a paise | Money is `bigint` paise end to end. Equal splits use integer division plus a deterministic remainder (earliest joiner first, then member id). `Σ shares = amount` is enforced by a deferred constraint trigger **and** re-checked inside `save_expense`. |
| A 19-digit amount loses precision through JSON | PostgREST serialises `BIGINT` as a JSON number and JavaScript silently rounds it. Every money column is read through a `text`-casting view (`v_expenses`, `v_expense_shares`, `v_settlement_payments`), and the app parses those strings into `bigint`. RPCs never return money. |
| Someone who joined at 15:00 is charged for the 11:00 breakfast | Participation uses **instants**, not dates: half-open window `[joined_at, left_at)` compared against `expense_at`. Same-day but earlier means excluded. |
| A placeholder quietly joins every automatic split | Placeholders have `joined_at = NULL` and appear in no automatic split. They are shown under *“Placeholders — explicit assignment only”* and require an admin to assign them. Claiming a placeholder keeps the same member row, so every historical share and payment stays attached. |
| Two people edit the same expense and one silently overwrites the other | `expenses.version` with compare-and-swap: `UPDATE … WHERE version = expected`. A stale write raises `EXPENSE_CONFLICT` and the UI shows the newer version instead of writing over it. Packing items use the same pattern. |
| The “minimum settlement” is claimed but is actually greedy | An exact subset DP runs for up to 15 non-zero balances inside a 250 ms budget. Above that, over budget, or if values exceed `Number.MAX_SAFE_INTEGER`, it falls back to deterministic greedy and the UI **says “greedy · not optimal”** with the reason. Never overclaimed. |
| Changing the trip timezone silently moves past expenses to a different day | Day buckets are derived on read from `expense_at` + the trip timezone. There is no stored local-date column to go stale. The timezone itself locks once any expense exists (`TIMEZONE_LOCKED`). |
| Origin/destination copied into `trips` and one copy drifts | `trips` has **no** origin/destination columns. They are derived from the first and last stop by position, and the route can never drop below two stops. |
| A client writes directly to a table and bypasses the rules | Every table is SELECT-only for clients (one policy each, zero INSERT/UPDATE/DELETE policies). All writes go through `SECURITY DEFINER` functions with fixed `search_path = ''`, explicit membership/role checks, and no `EXECUTE` grant to `anon`. |
| Deleting a trip is blocked by a member FK, or history is orphaned | Member-referencing FKs are `NO ACTION DEFERRABLE INITIALLY DEFERRED`: a whole trip cascades cleanly, but a member with financial history cannot be deleted. |
| A poll vote is duplicated by a double-tap, or lands while the poll is being closed | One vote per member is the **primary key** `(poll_id, member_id)` and the RPC upserts. Voting and closing both lock the poll row with `SELECT … FOR UPDATE`, so they cannot interleave. |
| Poll results leak who voted for what | `poll_votes` is readable only by its owner; everyone else gets aggregate counts from a `SECURITY DEFINER` function. Realtime does not publish vote rows. |
| A map breaks server rendering | Leaflet is imported only in a client component via `dynamic(..., { ssr: false })`; the map wrapper renders an empty state instead of loading map code when no stop has coordinates. |
| Weather is shown for dates the provider does not cover | Forecast days are matched to the stop's date window; anything missing is labelled “not available yet”. Timeouts, 429s and malformed payloads become explicit statuses, never fake numbers. |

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
  route-map.ts      ordered map points, missing coordinates, duplicate detection
  packing.ts        checklist progress, grouping, filters
  polls.ts          option tallies, percentages, participation
  weather.ts        Open-Meteo parsing, WMO codes, availability states

src/server/         the only layer that talks to Supabase
  data.ts           one read model per trip, deduped per request
  actions.ts        server actions → RPCs, typed ActionResult
  errors.ts         token → human copy, no SQL leakage
  schemas.ts        zod validation at the boundary
  session.ts        request-scoped session (anonymous or real)
  weather.ts        cached, timeout-guarded Open-Meteo client
  geocode.ts        cached, timeout-guarded place lookup

src/app/            Next.js App Router routes (server components)
src/components/     UI primitives, map, identity switcher, tabs
src/lib/            Supabase clients, formatting, realtime hook
supabase/           migrations + local/remote verification probes
docs/               audit, optimization and feature reports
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
3. **Locate the stops** on the Route tab: coordinates are geocoded from the stop names (or entered
   by hand), and the map draws the itinerary with numbered markers.
4. **Switch identity** — “Add another guest”, join with the invite code, then switch back from the
   header. Two separate anonymous sessions, two rows in `trip_members`, real balances.
5. **Claim a placeholder** — join with the code and pick “That’s me”. Watch the balance change while
   the historical shares stay attached to the same member id.
6. **Packing & polls** — tick an item from one identity and watch the other update; create a poll,
   vote, change the vote, close it as admin.
7. **Try to break it** — edit the same expense from two identities; the second save gets a conflict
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

The anon key is public by design; RLS is what protects the data. Never put the `service_role` key
or a database connection string in the browser bundle.

### 4. Run

```bash
npm install
npm run dev
```

---

## Verification

**Domain and server logic (pure, no database):** 102 unit tests.

```bash
npm test
```

They cover exact money parsing/formatting at 2^53+1, the 15:00-join vs 11:00-expense case,
half-open leave windows, placeholder exclusion, deterministic equal remainders, exact-split
mismatch reporting, `Σ net = 0`, greedy vs exact transfer counts over 300 random ledgers, all three
settlement fallbacks, 15-vs-16 participant limits, the 250 ms budget guard, trip-local day bucketing
across multiple timezones and midnight boundaries, map point ordering and duplicate coordinates,
packing progress/grouping, poll tallies and participation, and weather parsing with unavailable,
malformed and horizon-limited responses.

**Database (real Postgres, real migrations):**

```bash
npm run test:db
```

This creates a scratch database, applies the auth stub plus all twelve migrations, seeds the demo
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
- the route cannot drop below two stops, and its origin never carries a travel mode;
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
  join → settlement) ends with exact balances and a ledger that nets to zero;
- coordinates persist through the stop RPCs, invalid pairs/ranges are rejected, and the old RPC
  overloads are gone;
- packing: member-only reads, outsider RPC denial, direct-write denial, stale CAS loses and the
  winner survives, foreign assignee rejected, packed audit consistency, trip cascade;
- polls: validation, one vote per member, vote change, cross-poll option rejected, close permissions,
  vote privacy (owner sees 1, admin sees 0), aggregates counted, closed polls reject votes,
  double close rejected, left member cannot vote but keeps their tally, non-member isolation, and
  the primary key blocking duplicate rows.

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
- Poll votes are readable only by their owner; aggregates are returned by a definer function.
- The service-role key is never used by the app and never shipped to the browser.

## Known limits

- Exact settlement is exponential; capped at 15 non-zero balances with a 250 ms budget. Above that
  the plan is greedy and labelled as such.
- Anonymous sessions are device-local. Clearing site data loses the identity, not the trip data.
- Currency is INR-first (formatting, grouping); the schema stores a 3-letter currency and the
  formatter falls back to a prefix for others.
- Realtime covers packing items and poll/option changes. Vote counts for other members refresh when
  the tab regains focus, because individual vote rows are private and are not broadcast.
- Weather is limited to the provider's forecast horizon; beyond it the UI says so instead of guessing.
- Place geocoding is best-effort (free Open-Meteo geocoder); a failed lookup never blocks a stop and
  coordinates can always be entered manually.
- The map draws only stops with coordinates, and does not geocode automatically on the server for
  existing stops unless “Locate stops” is pressed.

## Docs

- `docs/EDGE_CASE_AUDIT.md` — requirement-by-requirement audit with evidence.
- `docs/OPTIMIZATION_REPORT.md` — measured performance work.
- `docs/FEATURE_IMPLEMENTATION_PLAN.md` — design for map, packing, polls and weather.
- `docs/NEW_FEATURES_REPORT.md` — what was built, tested and what remains.
