# Feature implementation plan

Four features on top of the existing TripSplit monolith: trip map, packing checklist, group polls and
destination weather. This document is the Phase 1 audit; no code is changed by it.

Everything below was checked against the actual repository (8 migrations, `src/domain`,
`src/server`, `src/app`, `supabase/tests`) - not assumed.

---

## 1. Existing architecture and what can be reused

### Database (`supabase/migrations/0001`–`0008`)

- Tables: `trips`, `trip_members`, `stops`, `expenses`, `expense_shares`, `settlement_payments`,
  `activity_log`.
- Money views (`v_*`) are `security_invoker` and cast `BIGINT` to `TEXT`.
- **Clients are read-only**: one SELECT policy per table, zero write policies. Every mutation is a
  `SECURITY DEFINER` RPC with `SET search_path = ''`, explicit `assert_member` / `assert_admin` /
  `assert_trip_active`, and explicit grants (`authenticated` only, never `anon`/`PUBLIC`).
- Composite member FKs are `NO ACTION DEFERRABLE INITIALLY DEFERRED` so trip deletes cascade but
  members with history cannot be deleted.
- Helpers: `is_trip_member`, `is_trip_admin`, `current_member_id`, `assert_member`, `assert_admin`,
  `assert_trip_active`.
- `stops` already has `lat double precision` and `lng double precision`, **but no RPC accepts them**
  and there are no range/pair constraints. Coordinate editing therefore needs a forward migration.
- `assert_member` / `is_trip_member` **do not look at `left_at`** - a member who left is still a
  member for reads and most RPCs. Polls need an explicit "active member" rule.

### Application

- Pure domain: `money`, `eligibility`, `split`, `balances`, `settlement`, `analytics` (58 unit tests).
- `src/server`: `data.ts` (one request-scoped read model per trip via React `cache`), `actions.ts`
  (server actions → RPC, typed `ActionResult`), `errors.ts` (token → copy, never raw SQL),
  `schemas.ts` (Zod), `session.ts` (request-scoped session).
- UI primitives in `src/components/ui.tsx`: `Button`, `Card`, `Dialog` (bottom sheet on mobile),
  `Field`, `Input`, `Textarea`, `Select`, `Badge`, `Avatar`, `EmptyState`, `Skeleton`.
- Trip shell: `src/app/trips/[id]/layout.tsx` + `trip-tabs.tsx` (Route, Expenses, Balances, Summary,
  Members).
- Identity switcher for anonymous demo sessions; it reloads the page on switch, which already
  guarantees clean client state.
- **No realtime code exists yet** and no map/leaflet dependency is installed.

---

## 2. Required schema changes (forward-only migrations)

### `0009_stop_coordinates.sql` (map)

`stops.lat/lng` exist, so this is about the write path and integrity:

- Constraints on `stops`:
  - `stops_coords_pair check ((lat is null) = (lng is null))` - both or neither.
  - `stops_lat_range check (lat is null or (lat between -90 and 90))`.
  - `stops_lng_range check (lng is null or (lng between -180 and 180))`.
- New `add_stop` / `update_stop` signatures with `p_lat double precision default null`,
  `p_lng double precision default null`.
- **Drop the old overloads explicitly** after creating the new ones (otherwise both stay granted),
  then re-apply the revoke/grant for the new signatures. This is the main migration pitfall.

### `0010_packing.sql`

- Enum `packing_category` (`clothing`, `toiletries`, `documents`, `electronics`, `medicines`,
  `essentials`).
- Table `packing_items`:
  `id`, `trip_id`, `title`, `category`, `assigned_member_id`, `is_packed`, `packed_by`,
  `packed_at`, `created_by_member`, `version`, `created_at`, `updated_at`.
- Checks: title length 1–120, `version >= 1`, packed-state consistency
  (`is_packed` ⇔ `packed_by`/`packed_at` present).
- Uniques/FKs: `unique (id, trip_id)`; trip FK cascade; `(assigned_member_id, trip_id)`,
  `(packed_by, trip_id)`, `(created_by_member, trip_id)` → `trip_members(id, trip_id)`
  `DEFERRABLE INITIALLY DEFERRED` (same pattern as expenses).
- Indexes: `(trip_id, category)`, `(trip_id, created_at)`.
- RLS: one SELECT policy for trip members; no write policies (writes via RPC).

### `0011_polls.sql`

- Enum `poll_status` (`open`, `closed`).
- `polls`: `id`, `trip_id`, `question`, `status`, `created_by_member`, `closed_by_member`,
  `closed_at`, `version`, timestamps; `unique (id, trip_id)`.
- `poll_options`: `id`, `poll_id`, `trip_id`, `label`, `position`; `unique (id, poll_id)`,
  `unique (poll_id, position)`, FK `(poll_id, trip_id)` cascade.
- `poll_votes`: `poll_id`, `member_id`, `option_id`, `trip_id`, timestamps.
  **PK `(poll_id, member_id)`** is the database-level duplicate-vote guarantee.
  FK `(option_id, poll_id)` → `poll_options(id, poll_id)`;
  FK `(member_id, trip_id)` → `trip_members(id, trip_id)` deferred.
- RLS: `polls` and `poll_options` readable by trip members; **`poll_votes` readable only by the
  voter** (`member_id = current_member_id(trip_id)`) so individual votes are never exposed.
  Aggregates come from an RPC.

### `0012_realtime_publication.sql`

- Guarded `alter publication supabase_realtime add table ...` for `packing_items`, `polls`,
  `poll_options` (not `poll_votes` - see privacy note).
- The publication does not exist in the local stub, so the migration must check
  `pg_publication` first; on Supabase it enables Realtime, locally it is a no-op.

No financial tables or functions are touched by any migration.

---

## 3. RLS policies

| Table | SELECT | INSERT/UPDATE/DELETE |
| --- | --- | --- |
| `packing_items` | trip member | none (RPC only) |
| `polls` | trip member | none (RPC only) |
| `poll_options` | trip member | none (RPC only) |
| `poll_votes` | **own vote only** | none (RPC only) |

Grants follow the existing rule: `authenticated` only, never `anon` or `PUBLIC`. Every new RPC is
`SECURITY DEFINER`, `SET search_path = ''`, and re-verifies membership itself.

---

## 4. API / service design

### Map

- Reuse `stops` and `add_stop`/`update_stop`; no new tables.
- Pure domain `src/domain/route-map.ts`: `mapPoints(stops)` → ordered `{id, name, lat, lng}` skipping
  stops without coordinates, plus `missingCoordinateCount` and bounds. Unit-tested.
- UI: `src/components/trip-map.tsx` (client wrapper) dynamically imports `trip-map-inner.tsx` with
  `ssr: false`. Leaflet needs `window`, so it must never render on the server.
  Numbered `divIcon` markers (avoids Leaflet's bundler-broken default icon assets), a `Polyline`
  in itinerary order, popups with name/dates/notes/mode, and OSM tiles (no key).
- Coordinate editing: two optional inputs in the existing stop dialog; validated by Zod
  (both-or-neither, ranges) and by the DB constraints.

### Packing

- RPCs: `add_packing_item`, `update_packing_item(item, title, category, assignee, expected_version)`,
  `set_packing_item_packed(item, packed, expected_version)`,
  `delete_packing_item(item, expected_version)`.
- Concurrency: `version` CAS exactly like `save_expense`; a stale write raises `PACKING_CONFLICT`
  with `current_version` in the detail. The loser's change is never applied.
- Assignment is validated against live `trip_members` rows of the same trip.
- Activity log entries for add / pack / unpack / delete.
- Pure domain `src/domain/packing.ts`: progress, per-category grouping, sorting, packed filter.

### Polls

- RPCs: `create_poll(trip_id, question, options text[])`, `cast_vote(poll_id, option_id)`,
  `close_poll(poll_id)`.
- `cast_vote`: assert member **and** active (`left_at is null`), lock the poll row
  (`FOR UPDATE`), reject `closed`, verify the option belongs to the poll, then
  `insert ... on conflict (poll_id, member_id) do update` (one vote per member, changeable).
- `close_poll`: creator or admin; locks the poll row, so a concurrent close/vote pair is
  serialised - whichever gets the lock first wins, and no vote lands in a closed poll.
- Results privacy: RPC `get_poll_results(p_trip_id)` returns **aggregates only**
  (`poll_id, option_id, vote_count, total_votes, participant_count`), never who voted.
- Leaving behaviour (documented and enforced): votes already cast are **kept** (deleting them would
  silently rewrite results), but a member who left can no longer vote or change a vote; the
  participation denominator counts active members only.
- Pure domain `src/domain/polls.ts`: option validation (2–10, trimmed, unique), percentages
  (integer math via `percentOf`), participation.

### Weather

- No database change, no API key. Open-Meteo (`api.open-meteo.com/v1/forecast`).
- Pure domain `src/domain/weather.ts`: Zod schema for the response, WMO code → label/icon,
  per-stop day extraction, explicit availability states
  (`ok | no-coordinates | beyond-horizon | timeout | rate-limited | unavailable | malformed`).
- Server `src/server/weather.ts`: dedupe coordinates (rounded to 4 dp), one request per unique
  coordinate covering the trip date range, `Promise.allSettled`, `AbortSignal.timeout(5000)`,
  Next fetch cache `{ next: { revalidate: 1800 } }` so renders within 30 min reuse the response.
- The route page fetches once and passes the data to the map and the stop list; no client-side
  fetching, so no request storm.
- Never fabricate: a date outside the returned horizon is shown as "Forecast not available yet".

---

## 5. UI design and navigation

`trip-tabs.tsx` gains two tabs (horizontal scroll already handles mobile):

```
Route · Packing · Polls · Expenses · Balances · Summary · Members
```

- **Route**: map card on top (Leaflet, ~280 px, OSM attribution), then the existing timeline with a
  compact weather chip per stop. Stops without coordinates appear in a small list under the map with
  a "Add coordinates" hint. Empty state when no stop has coordinates.
- **Packing** (`/trips/[id]/packing`): progress bar (packed/total), category sections, add dialog,
  rows with a checkbox, assignee avatar, "added by", "packed by", edit/delete menu.
- **Polls** (`/trips/[id]/polls`): poll cards with options as buttons, result bars + percentages after
  voting/closure, "you voted" marker, close button for creator/admin, create dialog.
- **Weather**: chips inside stop cards and map popups; a "forecast unavailable" line with the reason.
- All new screens use the existing `Card`/`Dialog`/`EmptyState`/`Skeleton` primitives and add
  `loading.tsx` where a route can suspend.

---

## 6. Dependencies

| Package | Where | Why |
| --- | --- | --- |
| `leaflet` | runtime | map rendering |
| `react-leaflet` | runtime | React bindings |
| `@types/leaflet` | dev | types |

Nothing else: Realtime ships with `@supabase/supabase-js`, weather is `fetch`, polls/packing are
plain SQL + RPC. Leaflet CSS is imported by the dynamically-loaded client module only.

---

## 7. Tests required

### Unit (Vitest, pure)

- `route-map.spec.ts`: order preserved, missing coordinates skipped, duplicates flagged, bounds.
- `packing.spec.ts`: progress with empty/partial/full lists, category grouping, stable ordering,
  packed filtering.
- `polls.spec.ts`: option validation (min/max/duplicates/blank/long), percentages with integer math,
  participation, zero votes.
- `weather.spec.ts`: WMO mapping, day extraction, horizon gaps → `beyond-horizon`, malformed payload,
  negative temperatures, precipitation nulls.
- `schemas.spec.ts`: coordinates (both-or-neither, range), packing input, poll input.

### Database integration (local Postgres, all migrations)

- `50_packing.sql`: non-member sees zero rows and cannot call RPCs; direct insert denied; version
  CAS (two editors, loser gets `PACKING_CONFLICT` and the winner's row survives); assignee from
  another trip rejected; packed-state consistency; trip delete cascades without orphaning.
- `60_polls.sql`: duplicate vote impossible (PK, concurrent upsert path); vote change works; closed
  poll rejects insert and change; non-creator non-admin cannot close; creator/admin can; option from
  another poll rejected; non-member cannot read or vote; **B sees only B's vote**; aggregates expose
  counts but no identity; left member cannot vote but their vote stays counted.
- `70_map.sql`: coordinate pair constraint, range constraints, `add_stop`/`update_stop` persist
  coordinates, invalid coordinates rejected, old RPC overloads are gone.
- Concurrency: the poll close/vote race is serialised by `FOR UPDATE`; a two-connection Node test is
  planned where the harness allows it, otherwise the lock is documented with a sequential proof.

### Server actions / API

- Zod schema tests for every new input, and `describeError` coverage for the new tokens
  (`PACKING_CONFLICT`, `POLL_CLOSED`, `POLL_CONFLICT`, `INVALID_OPTION`, ...).
- The RPC-level database tests are the API tests: they call the same functions the server actions call.

### UI

- The existing infrastructure has no browser harness, so no automated UI tests are added.
  Manual test scripts are documented in the final report instead.

### Realtime

- No automated harness. Verified manually with two identities; the subscription is keyed on
  `tripId` and cleaned up on unmount and identity switch (which reloads the page).

---

## 8. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Leaflet touches `window` during SSR | client-only wrapper + `dynamic(..., { ssr: false })` |
| Leaflet default marker icons break under bundlers | numbered `divIcon` only |
| Old/new RPC overloads both remain granted | explicit `drop function` of the old signatures in `0009` |
| Realtime publication missing locally | guarded migration checking `pg_publication` |
| Vote privacy vs "live" counts | `poll_votes` RLS = own vote; aggregates via RPC; no vote realtime events |
| Weather horizon/rate limits | per-coordinate dedupe, 30 min cache, explicit unavailable states |
| Left members still count as members (`assert_member` ignores `left_at`) | polls check `left_at is null` explicitly; documented |
| Large lists | packing grouped by category with a packed filter; polls ordered and capped; indexes on trip_id |
| Adding 2 tabs crowds mobile | existing horizontal scroll nav |
| Deadline pressure | correctness-first order below; each feature lands with its own tests and commit |

---

## 9. Implementation order

1. **Plan** (this document).
2. **Coordinates + map**: `0009`, domain `route-map`, stop dialog fields, Leaflet card, `70_map.sql`.
3. **Packing**: `0010`, domain, actions, UI, `50_packing.sql`, realtime hook + `0012`.
4. **Polls**: `0011`, domain, actions, UI, `60_polls.sql`.
5. **Weather**: domain + server fetch + UI chips, unit tests with mocked fetch.
6. **Verify**: typecheck, lint, unit suite, `test:db`, production build.
7. **Report**: `docs/NEW_FEATURES_REPORT.md` with evidence and manual test steps.

Each step ends with a commit only after its tests are green. No production database is touched and
`.env.local` is not modified.
