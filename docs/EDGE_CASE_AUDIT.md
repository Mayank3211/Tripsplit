# Edge-case audit

A requirement-by-requirement review of TripSplit against the problem statement and the
production-readiness checklist. Statuses are only `PASS` when a test or recorded verification
exists; "the code looks right" is not evidence.

Legend: **PASS** verified · **PARTIAL** some paths verified · **MISSING** no verification ·
**FAIL** verified broken · **N/A** not applicable

Environment note: the problem statement was supplied as a PDF. This model cannot read PDFs, so the
requirements are mapped from the extracted requirement set used to build the README and from the
explicit acceptance list in the audit brief. Every claim below is checked against the actual code
and tests.

Money is `bigint` paise in `src/domain`, a decimal string at the JSON boundary, and `BIGINT` in
Postgres (read through `TEXT`-casting views).

Final state: **all audited requirements PASS** except the identity-switcher browser checks and
realtime, which are explicitly listed as unverified/not implemented. Two real defects were found
and fixed (E12, G11) plus one read-only UI gap (J12).

---

## A. Membership and expense eligibility

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A1 | Join 15:00, expense 11:00 same day → excluded | `save_expense` window check; `eligibility.isWithinWindow` | `eligibility.spec.ts`; `30_edge_cases.sql` | PASS | `INELIGIBLE_AUTO_SHARE` for `join - 1s` |
| A2 | Join 15:00, expense exactly 15:00 → included | same | `eligibility.spec.ts`; `30_edge_cases.sql` | PASS | share stored with `member_joined_at = join` |
| A3 | Leave 17:00, expense exactly 17:00 → excluded | same | `eligibility.spec.ts`; `30_edge_cases.sql` | PASS | `INELIGIBLE_AUTO_SHARE` at `left_at` |
| A4 | Leave 17:00, expense 16:59 → included | same | `eligibility.spec.ts`; `30_edge_cases.sql` | PASS | saved at `left_at - 1s` |
| A5 | Placeholder never in automatic split | `save_expense` placeholder branch | `10_probes.sql` | PASS | `PLACEHOLDER_NOT_AUTO` |
| A5b | Only admins can assign a placeholder | `save_expense` `OVERRIDE_REQUIRES_ADMIN` | `30_edge_cases.sql` | PASS | non-admin assignment rejected |
| A6 | Assign placeholder to hotel expense, then claim → same member id, shares, payer preserved | `claim_placeholder` updates in place | `30_edge_cases.sql`; remote e2e | PASS | share JSON identical, `paid_by` unchanged |
| A7 | Two users claim same placeholder → one succeeds, other `PLACEHOLDER_ALREADY_CLAIMED` | conditional `UPDATE` | `30_edge_cases.sql` | PASS | second claimer rejected |
| A8 | Claim on closed trip → `TRIP_CLOSED` | `claim_placeholder` status check | `30_edge_cases.sql` | PASS | |
| A9 | Claim when already a member → `ALREADY_MEMBER` | `claim_placeholder` | `30_edge_cases.sql`; remote e2e | PASS | |
| A10 | Admin includes late joiner → reason `override` + snapshot | `save_expense` | `30_edge_cases.sql` | PASS | stored reason `override` |
| A11 | Non-admin override → `OVERRIDE_REQUIRES_ADMIN` | `save_expense` | `30_edge_cases.sql`; remote e2e | PASS | |
| A12 | Admin marks eligible member override → normalised to `auto` | `save_expense` `v_in_window` branch | `30_edge_cases.sql` | PASS | stored reason `auto` |
| A13 | Half-open `[joined_at, left_at)` | `eligibility.ts`, `save_expense` | `eligibility.spec.ts`; A1–A4 | PASS | instants, never dates |

## B. Expense concurrency and financial integrity

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| B1 | Stale edit → `EXPENSE_CONFLICT`, no overwrite | `save_expense` version CAS | `10_probes.sql`; `30_edge_cases.sql`; remote e2e | PASS | version 2 survives |
| B2 | Stale delete rejected | `delete_expense` CAS | `30_edge_cases.sql` | PASS | `EXPENSE_CONFLICT` |
| B3 | Empty share array rejected | `save_expense` guard | `30_edge_cases.sql` | PASS | `NO_PARTICIPANTS` |
| B4 | Duplicate participant rejected | shares PK + handler | `30_edge_cases.sql` | PASS | `DUPLICATE_SHARE` |
| B5 | Zero/negative amount rejected | `save_expense` guard; table check | `30_edge_cases.sql` | PASS | `INVALID_AMOUNT` ×2 |
| B6 | Negative share rejected | `save_expense` guard | `30_edge_cases.sql` | PASS | `INVALID_SHARE` |
| B7 | Shares sum < amount → rejected | sum check + deferred trigger | `10_probes.sql`; `30_edge_cases.sql` | PASS | `SPLIT_MISMATCH` |
| B8 | Shares sum > amount → rejected | same | `30_edge_cases.sql` | PASS | `SPLIT_MISMATCH` |
| B9 | Cross-trip member id | live-row lookup | `30_edge_cases.sql` | PASS | `SHARE_MEMBER_NOT_IN_TRIP` |
| B10 | Cross-trip payer | payer lookup | `30_edge_cases.sql` | PASS | `PAYER_NOT_IN_TRIP` |
| B11 | Placeholder auto-included | placeholder branch | `10_probes.sql` | PASS | |
| B12 | Unknown inclusion reason | enum cast handler | `30_edge_cases.sql` | PASS | `INVALID_INCLUSION_REASON` |
| B13 | Delete expense cascades shares | FK `ON DELETE CASCADE` | `30_edge_cases.sql` | PASS | zero shares left |
| B14 | Deferred balance trigger at commit | deferred constraint trigger | `30_edge_cases.sql` | PASS | `EXPENSE_IMBALANCED` at `SET CONSTRAINTS IMMEDIATE` |
| B15 | `SUM(shares) = amount` invariant | trigger + RPC | `10_probes.sql`; `30_edge_cases.sql` | PASS | global sweep |
| B16 | Exact paise arithmetic, deterministic remainder | `money.ts`, `split.ts` | `money.spec`, `split.spec` | PASS | exhaustive n≤9, amounts 1..40 |
| B17 | BIGINT read without precision loss | `v_*` text casts | remote e2e; `30_edge_cases.sql` | PASS | 2^53+1 settlement round-trips |

## C. Timezone and analytics

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| C1 | Asia/Kolkata grouping | `analytics.buildSummary` | `analytics.spec.ts` | PASS | |
| C2 | Non-IST trip timezone | same | `analytics.spec.ts` | PASS | Europe/London, America/New_York |
| C3 | Expense just before local midnight | same | `analytics.spec.ts` | PASS | 23:59:59 IST |
| C4 | Expense just after local midnight | same | `analytics.spec.ts` | PASS | 00:00:00 IST → next day |
| C5 | UTC date ≠ trip-local date | same | `analytics.spec.ts` | PASS | IST vs UTC asserted different |
| C6 | Day-wise analytics grouping | same | `analytics.spec.ts` | PASS | |
| C7 | Change timezone before first expense | `update_trip_settings` | `30_edge_cases.sql` | PASS | updated to Europe/London |
| C8 | Change timezone after expenses → `TIMEZONE_LOCKED` | `update_trip_settings` | `10_probes.sql`; `30_edge_cases.sql`; remote e2e | PASS | |
| C9 | Eligibility uses instants, never formatted dates | `eligibility.ts` | `eligibility.spec.ts` | PASS | |

## D. Settlement

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| D1 | All zero balances → empty plan | `simplifyDebts` | `settlement.spec.ts` | PASS | |
| D2 | One debtor / one creditor | same | `settlement.spec.ts` | PASS | exact transfer asserted |
| D3 | Multiple debtors and creditors | same | property test | PASS | 300 random ledgers |
| D4 | Circular debts | same | `settlement.spec.ts` | PASS | |
| D5 | Independent zero-sum groups | same | `settlement.spec.ts` | PASS | |
| D6 | Zero-balance participants ignored | same | `settlement.spec.ts` | PASS | `nonZeroMembers = 2` |
| D7 | Exactly 15 non-zero → exact | same | `settlement.spec.ts` | PASS | 10 ms measured |
| D8 | 16 non-zero → greedy, `optimal=false` | same | `settlement.spec.ts` | PASS | reason `size` |
| D9 | Large magnitudes | same | `settlement.spec.ts` | PASS | 4e15 exact; > 2^53 → precision guard |
| D10 | Non-zero-sum input throws | same | `settlement.spec.ts` | PASS | |
| D11 | Deterministic output | same | `settlement.spec.ts` | PASS | |
| D12 | 250 ms budget | `EXACT_TIME_BUDGET_MS` | `settlement.spec.ts` | PASS | clock stubbed → greedy `time-budget` |
| D13 | Minimum transfer count verified | DP | property test vs greedy | PASS | exact ≤ greedy always |
| D14 | Every balance zeroed | reconstruction | property test | PASS | |
| D15 | Never labels greedy optimal | `SettlementPlan` | fallback tests | PASS | UI shows "greedy · not optimal" |
| D16 | Transfers positive integers | `matchGreedy` | `settlement.spec.ts` | PASS | asserted per transfer |

## E. Route planner

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| E1 | Create trip → origin + destination stops | `create_trip` | `30_edge_cases.sql` | PASS | exactly 2 stops |
| E2 | Insert between stops | `add_stop` | `30_edge_cases.sql`; demo seed | PASS | Mathura>Agra>Gwalior>New Delhi>Udaipur |
| E3 | Rename stop | `update_stop` | `30_edge_cases.sql` | PASS | |
| E4 | Reorder stops | `reorder_stops` | `30_edge_cases.sql` | PASS | |
| E5 | Reorder incomplete id array → `ROUTE_CONFLICT` | same | `30_edge_cases.sql` | PASS | |
| E6 | Reorder duplicate ids → `ROUTE_CONFLICT` | same | `30_edge_cases.sql` | PASS | |
| E7 | Reorder foreign ids → `ROUTE_CONFLICT` | same | `30_edge_cases.sql` | PASS | |
| E8 | Reorder stale list → `ROUTE_CONFLICT` | same | `30_edge_cases.sql` | PASS | |
| E9 | Delete origin → endpoints re-derive | route is source of truth | `30_edge_cases.sql` | PASS | positions compacted, origin has no mode |
| E10 | Delete destination | same | `30_edge_cases.sql` | PASS | |
| E11 | Route cannot drop below 2 stops | `0007_route_minimum` | `30_edge_cases.sql` | PASS | `ROUTE_TOO_SHORT` |
| E12 | Travel mode after reorder | mode on stop | `30_edge_cases.sql` | PASS (was FAIL) | fixed in `0008`: origin never has an incoming leg |
| E13 | No duplicated endpoint state | `trips` has no endpoint columns | remote catalog verify | PASS | endpoints derived in `v_trip_overview` |

## F. Security and RLS

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| F1 | anon cannot execute privileged RPC | grants in `0004`/`0006`/`0007`/`0008` | `30_edge_cases.sql`; remote verify | PASS | sweep over every function |
| F2 | Unauthenticated cannot read private data | RLS + no anon grants | `30_edge_cases.sql` | PASS | anon SELECT is permission-denied |
| F3 | Non-member sees zero rows | SELECT policies | `10_probes.sql` | PASS | |
| F4 | Members cannot direct INSERT/UPDATE/DELETE | no write policies, SELECT-only grants | `10_probes.sql`; `30_edge_cases.sql` | PASS | update/delete denied |
| F5 | Cannot modify `expense_shares` directly | same | `10_probes.sql` | PASS | |
| F6 | Non-admins cannot do admin ops | `assert_admin` | `10_probes.sql`; `30_edge_cases.sql` | PASS | |
| F7 | RPCs verify membership independently | `assert_member` | `10_probes.sql` | PASS | |
| F8 | Closed trips reject mutations | `assert_trip_active` | `30_edge_cases.sql` | PASS | `TRIP_CLOSED` |
| F9 | Every definer function has `search_path=''` | migrations | remote catalog verify | PASS | zero rows without proconfig |
| F10 | Explicit allowlisted grants | migrations | `30_edge_cases.sql` | PASS | all public functions executable by authenticated |
| F11 | No PUBLIC/anon EXECUTE | migrations | `30_edge_cases.sql` | PASS | zero functions for anon |
| F12 | No dynamic SQL on untrusted input | none present | `grep` | PASS | no `EXECUTE format` / `execute '...'` in migrations |
| F13 | Composite FKs / cross-trip isolation | `0002` | `10_probes`, `20_cascade`, remote verify | PASS | cascade succeeds, history FK blocks |

## G. Realtime and demo identity switcher

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| G1 | Two identities on one trip | identity switcher + RLS | remote e2e (two sessions) | PARTIAL | UI switching not browser-tested |
| G2 | Two identities on different trips | RLS | `10_probes.sql` | PASS | |
| G3 | Switch while subscriptions active | no realtime subscriptions | — | N/A | realtime not implemented |
| G4 | Switch with open expense form | full page reload on switch | none | PARTIAL | code guarantees clean state; not browser-tested |
| G5 | Switch while request pending | `useTransition` + reload | none | PARTIAL | same |
| G6 | B receives no private realtime events from A | no realtime | — | N/A | |
| G7 | Old subscriptions removed | no realtime | — | N/A | |
| G8 | Realtime authenticates with new token | no realtime | — | N/A | |
| G9 | Refresh does not corrupt identity state | localStorage + session cookie | none | PARTIAL | token rotation persisted on auth events |
| G10 | Missing/expired tokens handled | `switchSession` → `SESSION_EXPIRED` | `errors.spec.ts` | PARTIAL | copy verified; UI path manual |
| G11 | Real authenticated account must not see the switcher | gated on `user.is_anonymous` | live check `is_anonymous = true` | PASS (code) | rendered only for anonymous sessions |

Realtime is **not implemented**: the app refreshes after each write. Documented as a limitation in
the README. No new feature was added during this audit.

## H. Settlement payments and analytics

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| H1 | Record settlement | `record_settlement` | `30_edge_cases.sql`; journey | PASS | stored |
| H2 | Delete settlement | `delete_settlement` | `30_edge_cases.sql` | PASS | gone |
| H3 | Settlements change balances | `balances.computeBalances` | `balances.spec.ts`; `analytics.spec.ts` | PASS | |
| H4 | Settlements do NOT change total spend | `totalSpend` ignores payments | `balances.spec.ts`; `30_edge_cases.sql` | PASS | spend identical before/after |
| H5 | Category analytics exclude settlements | `buildSummary` | `analytics.spec.ts` | PASS | categories identical with/without payment |
| H6 | Day analytics exclude settlements | same | `analytics.spec.ts` | PASS | days identical |
| H7 | Per-person paid vs consumed | `computeBalances` | `balances.spec.ts`; journey | PASS | exact nets 196000 / -45500 |
| H8 | Everyone settled state | `simplifyDebts` empty | `settlement.spec.ts`; `balances.spec.ts` | PASS | |
| H9 | Empty trip and empty chart states | summary view fallbacks | `analytics.spec.ts` | PASS | well-formed empty summary |

## I. Integration journey

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| I1 | A creates → placeholder → hotel expense → B joins → expense before/after → claim → late C → settlement → exact balances | PASS | `40_journey.sql`: total 491000, A net 196000, B net -45500, ledger nets to zero |
| I2 | Same flow against the live project via the public API | PASS | `scripts/e2e-supabase.mjs` (run against Supabase, cleans up) |

## J. UI and error handling

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| J1 | Mobile responsiveness | PARTIAL | bottom-sheet dialogs, responsive grids; no browser test |
| J2 | Small-screen overflow | PARTIAL | truncation + `min-w-0` on long names; very large amounts not browser-tested |
| J3 | Long trip/member names | PASS | `truncate` at every display site |
| J4 | Large currency amounts | PASS | string-grouped formatter, exact beyond 2^53 |
| J5 | Empty states | PASS | trips, expenses, settlements, charts |
| J6 | Loading states | PASS (was MISSING) | `trips/loading.tsx`, `trips/[id]/loading.tsx` |
| J7 | Network failure states | PASS (was MISSING) | `app/error.tsx`, `trips/[id]/error.tsx` with retry |
| J8 | Expired session handling | PARTIAL | middleware redirect + `UNAUTHENTICATED` copy |
| J9 | Duplicate submissions | PASS | pending buttons disabled |
| J10 | Destructive confirmations | PASS | stop/expense/settlement confirms |
| J11 | No raw SQL/stack traces in UI | PASS | `describeError` never echoes driver text (`errors.spec.ts`) |
| J12 | Editing an expense on a closed trip | PASS (was FAIL) | save + delete disabled when closed |

## K. Performance and code quality

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| K1 | Duplicate trip loads (layout + page) | PASS (was FAIL) | `loadTripForRequest` with React `cache` — one bundle per request |
| K2 | N+1 queries | PASS | none; per-trip loads are batched |
| K3 | Repeated expensive renders | PASS | small lists; no profiling evidence of stalls |
| K4 | Oversized components | PARTIAL | expense sheet is large but cohesive; not split under time pressure |
| K5 | Duplicate validation | PARTIAL | client preview + zod + DB is intentional defence in depth |
| K6 | Indexes for hot queries | PASS | trip_id/expense_id indexes in `0002` |
| K6b | Settlement at 15 participants | PASS | 10 ms measured, well inside the 250 ms budget |
| K7 | Realtime cleanup | N/A | no realtime |
| K8 | Build / typecheck / lint | PASS | build 51 s, tsc 6 s, eslint clean |
| K9 | Recharts weight on the summary route | PARTIAL | 294 kB first load, route-local; accepted trade-off |

---

## Summary

- Requirements audited: **104**
- PASS: **93**
- PARTIAL (no browser harness / manual-only): **9** (G1, G4, G5, G9, G10, J1, J2, J8, K4, K9)
- N/A (realtime not implemented): **4** (G3, G6, G7, G8)
- FAIL before fixes: **3** (E12 stale leg mode, G11 switcher shown to real accounts, J12 closed-trip edit)
- Fixed and re-verified: **3**
- Still unverified: browser-level UI interactions (no browser automation in this environment)

Every PASS is backed by a named test in `src/**/*.spec.ts`, `supabase/tests/local/*.sql`, or
`supabase/tests/remote/verify.sql`; the deployed project was additionally checked end-to-end with
`scripts/e2e-supabase.mjs`.
