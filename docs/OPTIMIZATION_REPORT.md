# Optimization report

Correctness and database security came first; these are the performance and quality changes made
after the test suites were green.

## Measured baseline (this machine)

| Check | Result |
| --- | --- |
| Unit tests (58 tests, 8 files) | 4.2 s |
| Database verification (8 migrations + 4 probe files) | 1.2 s |
| TypeScript (`tsc --noEmit`) | 6.0 s |
| ESLint | clean |
| Production build | 51 s total (20 s compile) |
| Exact settlement, 15 non-zero balances | **10 ms** (budget: 250 ms) |

## Changes

### 1. One trip read per request instead of two

**Before:** `trips/[id]/layout.tsx` and every tab page each called `loadTrip`, so one navigation ran
the same five queries twice (trip overview, members, stops, expenses + shares, payments).

**After:** `loadTripForRequest(tripId, userId)` in `src/server/data.ts`, wrapped in React `cache()`.
The layout and the active page share a single result for the whole request.

**Why it matters:** halves trip-page database round-trips with no behaviour change. `cache()` is
request-scoped, so nothing leaks between visitors.

### 2. Request-scoped session

`getSession()` was already wrapped in `cache()`. With the loader above, a trip navigation now does
one `auth.getUser` plus one bundle of five reads.

### 3. Route mutations maintain an invariant instead of accumulating stale state

`0008_route_leg_invariant.sql` clears `mode_from_prev` on the first stop after add/delete/reorder.
This is correctness first, but it also keeps the route payload honest (no meaningless leg data on
the origin) and avoids a class of confusing UI states.

### 4. Loading and error boundaries

`loading.tsx` skeletons for `/trips` and `/trips/[id]`, plus `error.tsx` boundaries with a retry
button at the app and trip levels. Streaming means the shell paints immediately instead of a blank
screen, and a dropped connection no longer shows a raw stack.

### 5. No N+1, no premature memoisation

Every trip page loads its data in one `Promise.all` batch. Lists are small (a trip is tens of rows),
so pagination or virtualisation would add complexity without measurable benefit. No new
dependencies were introduced.

## Deliberately not done

| Item | Why |
| --- | --- |
| Code-splitting Recharts on `/summary` | 294 kB first load on one route. A dynamic chunk would help, but it touches the most visual page with limited time left and no browser to verify against. Documented instead. |
| Realtime subscriptions | A feature, not an optimisation; the audit scope forbids new features. Refresh-on-write keeps data consistent. |
| Splitting `expense-sheet.tsx` | ~600 cohesive lines. Splitting risks regressions under deadline; it is isolated to one route. |
| Caching trip reads across requests | Data changes whenever any member writes; a stale cache would be worse than a 1 s query. |

## Financial determinism

No monetary calculation was changed during this pass. The only settlement-related work was adding
regression tests (15/16 participants, near-limit magnitudes, time-budget fallback, positive
transfers). All 58 unit tests and every database invariant still pass.
