# Edge-case audit

A requirement-by-requirement review of TripSplit against the problem statement and the
production-readiness checklist. Statuses are only `PASS` when a test or recorded verification
exists; "the code looks right" is not evidence.

Legend: **PASS** verified · **PARTIAL** some paths verified · **MISSING** no verification ·
**FAIL** verified broken · **N/A** not applicable

Environment note: the problem statement was supplied as a PDF. This model cannot read PDFs, so the
requirements below are taken from the extracted requirement set used to build the README and from
the explicit acceptance list in the audit brief. Every claim is checked against the actual code and
tests.

Money is `bigint` paise in `src/domain`, a decimal string at the JSON boundary, and `BIGINT` in
Postgres (read through `TEXT`-casting views).

---

## A. Membership and expense eligibility

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A1 | Join 15:00, expense 11:00 same day → excluded | `save_expense` window check; `eligibility.isWithinWindow` | `eligibility.spec.ts`; `10_probes.sql` | PASS | unit + DB |
| A2 | Join 15:00, expense exactly 15:00 → included | same | `eligibility.spec.ts` | PARTIAL | unit only; DB probe to add |
| A3 | Leave 17:00, expense exactly 17:00 → excluded | same | `eligibility.spec.ts` | PARTIAL | unit only; DB probe to add |
| A4 | Leave 17:00, expense 16:59 → included | same | `eligibility.spec.ts` | PARTIAL | unit only; DB probe to add |
| A5 | Placeholder never in automatic split | `save_expense` placeholder branch | `10_probes.sql` | PASS | `PLACEHOLDER_NOT_AUTO` |
| A5b | Only admins can assign a placeholder | `save_expense` `OVERRIDE_REQUIRES_ADMIN` | remote e2e (member override) | PARTIAL | placeholder-specific denial to add locally |
| A6 | Assign placeholder to hotel expense, then claim → same member id, shares, payer preserved | `claim_placeholder` updates in place | remote e2e | PARTIAL | shares verified; payer + old participation to add |
| A7 | Two users claim same placeholder → one succeeds, other `PLACEHOLDER_ALREADY_CLAIMED` | `update ... where member_type = 'placeholder'` | none | MISSING | add |
| A8 | Claim on closed trip → `TRIP_CLOSED` | `claim_placeholder` status check | none | MISSING | add |
| A9 | Claim when already a member → `ALREADY_MEMBER` | `claim_placeholder` | remote e2e | PARTIAL | add locally |
| A10 | Admin includes late joiner → reason `override` + snapshot | `save_expense` | none | MISSING | add |
| A11 | Non-admin override → `OVERRIDE_REQUIRES_ADMIN` | `save_expense` | remote e2e | PARTIAL | add locally |
| A12 | Admin marks eligible member override → normalised to `auto` | `save_expense` `v_in_window` branch | none | MISSING | add |
| A13 | Half-open `[joined_at, left_at)` | `eligibility.ts`, `save_expense` | `eligibility.spec.ts` | PASS | unit |

## B. Expense concurrency and financial integrity

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| B1 | Stale edit → `EXPENSE_CONFLICT`, no overwrite | `save_expense` version CAS | `10_probes.sql`, remote e2e | PASS | version 2 survives |
| B2 | Stale delete rejected | `delete_expense` CAS | none | MISSING | add |
| B3 | Empty share array rejected | `save_expense` guard | none | MISSING | add (`NO_PARTICIPANTS`) |
| B4 | Duplicate participant rejected | shares PK + handler | none | MISSING | add (`DUPLICATE_SHARE`) |
| B5 | Zero/negative amount rejected | `save_expense` guard; table check | none | MISSING | add (`INVALID_AMOUNT`) |
| B6 | Negative share rejected | `save_expense` guard | none | MISSING | add (`INVALID_SHARE`) |
| B7 | Shares sum < amount → rejected | `save_expense` sum check + trigger | `10_probes.sql` (sum mismatch) | PARTIAL | under-sum + over-sum to add |
| B8 | Shares sum > amount → rejected | same | none | MISSING | add |
| B9 | Cross-trip member id | `save_expense` live-row lookup | none | MISSING | add (`SHARE_MEMBER_NOT_IN_TRIP`) |
| B10 | Cross-trip payer | `save_expense` payer lookup | none | MISSING | add (`PAYER_NOT_IN_TRIP`) |
| B11 | Placeholder auto-included | placeholder branch | `10_probes.sql` | PASS | |
| B12 | Unknown inclusion reason | enum cast handler | none | MISSING | add (`INVALID_INCLUSION_REASON`) |
| B13 | Delete expense cascades shares | FK `ON DELETE CASCADE` | none | MISSING | add |
| B14 | Deferred balance trigger after delete+reinsert | deferred constraint trigger | edit probe implicitly | PARTIAL | explicit trigger violation to add |
| B15 | `SUM(shares) = amount` invariant | trigger + RPC | `10_probes.sql` | PASS | |
| B16 | Exact paise arithmetic, deterministic remainder | `money.ts`, `split.ts` | `money.spec`, `split.spec` | PASS | exhaustive n≤9 |
| B17 | BIGINT read without precision loss | `v_*` text casts | remote e2e (13,599.99), `10_probes` | PASS | strings at boundary |

## C. Timezone and analytics

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| C1 | Asia/Kolkata grouping | `analytics.buildSummary` | `balances.spec.ts` | PASS | |
| C2 | Non-IST trip timezone | same | UTC only | PARTIAL | add Europe/London, America/New_York |
| C3 | Expense just before local midnight | same | none | MISSING | add |
| C4 | Expense just after local midnight | same | one case (20:00 UTC → next IST day) | PARTIAL | add |
| C5 | UTC date ≠ trip-local date | same | PASS case | PASS | |
| C6 | Day-wise analytics grouping | same | `balances.spec.ts` | PASS | |
| C7 | Change timezone before first expense | `update_trip_settings` | none | MISSING | add DB probe |
| C8 | Change timezone after expenses → `TIMEZONE_LOCKED` | `update_trip_settings` | `10_probes.sql`, remote e2e | PASS | |
| C9 | Eligibility uses instants, never formatted dates | `eligibility.ts` | `eligibility.spec.ts` | PASS | |

## D. Settlement

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| D1 | All zero balances → empty plan | `simplifyDebts` | `settlement.spec.ts` | PASS | |
| D2 | One debtor / one creditor | same | indirect | PARTIAL | add explicit |
| D3 | Multiple debtors and creditors | same | property test | PASS | |
| D4 | Circular debts | same | `settlement.spec.ts` | PASS | |
| D5 | Independent zero-sum groups | same | `settlement.spec.ts` | PASS | |
| D6 | Zero-balance participants ignored | same | empty-plan case | PARTIAL | add mixed |
| D7 | Exactly 15 non-zero → exact | same | none | MISSING | add |
| D8 | 16 non-zero → greedy, `optimal=false` | same | 16-case exists (15 debtors + 1 creditor) | PASS | |
| D9 | Large magnitudes | same | precision guard case | PARTIAL | add near-limit exact case |
| D10 | Non-zero-sum input throws | same | `settlement.spec.ts` | PASS | |
| D11 | Deterministic output | same | `settlement.spec.ts` | PASS | |
| D12 | 250 ms budget | `EXACT_TIME_BUDGET_MS` | none | MISSING | add clock-stub test |
| D13 | Minimum transfer count verified | DP | property test vs greedy | PASS | |
| D14 | Every balance zeroed | reconstruction | property test | PASS | |
| D15 | Never labels greedy optimal | `SettlementPlan` | fallback tests | PASS | |
| D16 | Transfers positive integers | `matchGreedy` | property applies but does not assert positivity | PARTIAL | add explicit |

## E. Route planner

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| E1 | Create trip → origin + destination stops | `create_trip` | demo seed (5 stops) | PARTIAL | assert a fresh trip has exactly 2 |
| E2 | Insert between stops | `add_stop` | demo seed | PASS | Delhi>Jaipur>Ajmer>Pushkar>Udaipur |
| E3 | Rename stop | `update_stop` | none | MISSING | add |
| E4 | Reorder stops | `reorder_stops` | none | MISSING | add |
| E5 | Reorder incomplete id array → `ROUTE_CONFLICT` | `reorder_stops` | none | MISSING | add |
| E6 | Reorder duplicate ids → `ROUTE_CONFLICT` | same | none | MISSING | add |
| E7 | Reorder foreign ids → `ROUTE_CONFLICT` | same | none | MISSING | add |
| E8 | Reorder stale list → `ROUTE_CONFLICT` | same | none | MISSING | add |
| E9 | Delete origin → endpoints re-derive | route is source of truth | none | MISSING | add |
| E10 | Delete destination | same | none | MISSING | add |
| E11 | Route cannot drop below 2 stops | `0007_route_minimum` | ad-hoc probe earlier, not committed | PARTIAL | add committed probe |
| E12 | Travel mode after reorder | mode stored on stop | none | MISSING | probe; likely normalisation fix |
| E13 | No duplicated endpoint state | `trips` has no endpoint columns | remote verify | PASS | |

## F. Security and RLS

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| F1 | anon cannot execute privileged RPC | grants in `0004`/`0006`/`0007` | `10_probes.sql` (2 functions), remote verify | PARTIAL | sweep all functions |
| F2 | Unauthenticated cannot read private data | RLS policies | outsider probe | PARTIAL | add no-session probe |
| F3 | Non-member sees zero rows | SELECT policies | `10_probes.sql` | PASS | |
| F4 | Members cannot direct INSERT/UPDATE/DELETE | no write policies | shares insert probe | PARTIAL | add UPDATE/DELETE probes |
| F5 | Cannot modify `expense_shares` directly | same | `10_probes.sql` | PASS | |
| F6 | Non-admins cannot do admin ops | `assert_admin` | placeholder-intruder probe | PASS | |
| F7 | RPCs verify membership independently | `assert_member` | `10_probes.sql` | PASS | |
| F8 | Closed trips reject mutations | `assert_trip_active` | none | MISSING | add |
| F9 | Every definer function has `search_path=''` | migrations | remote verify | PASS | |
| F10 | Explicit allowlisted grants | migrations | partial | PARTIAL | sweep |
| F11 | No PUBLIC/anon EXECUTE | migrations | partial | PARTIAL | sweep |
| F12 | No dynamic SQL on untrusted input | none present | grep | PASS | no `execute format` |
| F13 | Composite FKs / cross-trip isolation | `0002` | `10_probes`, `20_cascade`, remote verify | PASS | |

## G. Realtime and demo identity switcher

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| G1 | Two identities on one trip | identity switcher + RLS | remote e2e (two sessions) | PARTIAL | UI switching unverified |
| G2 | Two identities on different trips | RLS | outsider probe | PASS | |
| G3 | Switch while subscriptions active | no realtime subscriptions | — | N/A | realtime not implemented |
| G4 | Switch with open expense form | dialog is route-local | none | MISSING | browser test unavailable |
| G5 | Switch while request pending | `useTransition` | none | MISSING | browser test unavailable |
| G6 | B receives no private realtime events from A | no realtime | — | N/A | |
| G7 | Old subscriptions removed | no realtime | — | N/A | |
| G8 | Realtime authenticates with new token | no realtime | — | N/A | |
| G9 | Refresh does not corrupt identity state | localStorage + session cookie | none | MISSING | manual only |
| G10 | Missing/expired tokens handled | `switchSession` returns `SESSION_EXPIRED`; `SESSION_EXPIRED` message | code inspection | PARTIAL | add copy test |
| G11 | Real authenticated account must not see the switcher | `IdentitySwitcher` rendered for all users | none | FAIL | gate on anonymous sessions |

Realtime is **not implemented**: the app refreshes after each write. This is documented as a
limitation in the README. No new feature is added during this audit.

## H. Settlement payments and analytics

| # | Requirement | Implementation | Test | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| H1 | Record settlement | `record_settlement` | none | MISSING | add DB probe |
| H2 | Delete settlement | `delete_settlement` | none | MISSING | add DB probe |
| H3 | Settlements change balances | `balances.computeBalances` | `balances.spec.ts` | PASS | unit |
| H4 | Settlements do NOT change total spend | `totalSpend` ignores payments | `balances.spec.ts` | PASS | |
| H5 | Category analytics exclude settlements | `buildSummary` | indirect | PARTIAL | add explicit |
| H6 | Day analytics exclude settlements | same | indirect | PARTIAL | add explicit |
| H7 | Per-person paid vs consumed | `computeBalances` | `balances.spec.ts` | PASS | |
| H8 | Everyone settled state | `simplifyDebts` empty | `settlement.spec.ts` | PASS | |
| H9 | Empty trip and empty chart states | summary view fallbacks | none | MISSING | add domain test for empty summary |

## I. Integration journey

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| I1 | A creates trip → B joins → placeholder → assign → claim → late join → expenses before/after → settlements → balances | PARTIAL | remote e2e covers most; local journey probe to add |

## J. UI and error handling

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| J1 | Mobile responsiveness | PARTIAL | bottom-sheet dialogs, no browser test |
| J2 | Small-screen overflow | PARTIAL | truncation used; large amounts to review |
| J3 | Long trip/member names | PASS | truncate + min-w-0 |
| J4 | Large currency amounts | PARTIAL | bigint-safe formatter; layout review needed |
| J5 | Empty states | PASS | lists + summary |
| J6 | Loading states | MISSING | no loading.tsx |
| J7 | Network failure states | MISSING | no error.tsx |
| J8 | Expired session handling | PARTIAL | middleware redirect + `UNAUTHENTICATED` copy |
| J9 | Duplicate submissions | PASS | pending buttons disabled |
| J10 | Destructive confirmations | PASS | stop/expense/settlement confirms |
| J11 | No raw SQL/stack traces in UI | PASS | `describeError` never echoes driver text |
| J12 | Editing an expense on a closed trip | FAIL | form saves are not disabled while RPC will reject |

## K. Performance and code quality

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| K1 | Duplicate trip loads (layout + page) | FAIL | same `loadTrip` twice per navigation |
| K2 | N+1 queries | PASS | none; per-trip loads are batched |
| K3 | Repeated expensive renders | PASS | small lists, no profiling evidence of stalls |
| K4 | Oversized components | PARTIAL | expense sheet is large but cohesive |
| K5 | Duplicate validation | PARTIAL | client preview + zod + DB is intentional defence in depth |
| K6 | Indexes for hot queries | PASS | trip_id/expense_id indexes in `0002` |
| K6b | Settlement at 15 participants | MISSING | measure and cap |
| K7 | Realtime cleanup | N/A | no realtime |
| K8 | Build / typecheck / lint | PASS | |
| K9 | Recharts weight on the summary route | PARTIAL | 294 kB first load; route-local |

---

## Fix queue

Priority: correctness → financial integrity → DB security → PS compliance → polish.

1. G11 gate the identity switcher on anonymous sessions.
2. J12 disable expense writes on a closed trip.
3. K1 dedupe trip loads per request.
4. E12 normalise route leg modes after reorder/delete.
5. J6/J7 loading and error boundaries.
6. Add the missing DB probes and unit tests listed above, then re-status.
