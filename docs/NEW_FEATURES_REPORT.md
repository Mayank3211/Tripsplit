# New features report

Four features added on top of the audited TripSplit monolith. Every claim below is backed by a
test or a recorded command; the unverified parts are listed under *Known limitations*.

## Features

### 1. Interactive trip map

- Leaflet + OpenStreetMap tiles (no API key), loaded **client-side only** through
  `dynamic(..., { ssr: false })` so it never runs during SSR.
- Numbered markers in itinerary order, connected by a polyline; clicking a marker shows the stop
  name, arrival/departure in the trip timezone, travel mode and notes.
- Endpoints are highlighted; a single stop gets a fixed zoom instead of `fitBounds` at max zoom.
- Stops without coordinates are listed under the map ("N stops without coordinates") instead of
  being silently dropped. Duplicate coordinates are flagged as a possible copy-paste mistake.
- Coordinates are edited in the existing stop dialog. `0009_stop_coordinates.sql` adds
  `lat`/`lng` parameters to `add_stop`/`update_stop` (dropping the old overloads), plus
  both-or-neither and range constraints.
- Empty state when no stop has coordinates. Responsive height (280 px mobile, 360 px desktop).

### 2. Collaborative packing checklist

- `packing_items` (migration `0010`), six categories, optional assignee, packed flag with
  `packed_by`/`packed_at` audit, per-trip progress and per-category progress.
- Version CAS on every mutation: two members ticking/editing the same item cannot both win; the
  loser gets `PACKING_CONFLICT` with `current_version` and the UI reloads the winner.
- Realtime via `useTripRealtime` (`0012` adds the tables to the publication with a guard; locally
  it is a no-op). The channel is keyed by trip id and removed on unmount; identity switches
  reload the page so nothing survives across identities.
- Empty, filtered-empty and pending states; the trip-level error boundary covers failures.

### 3. Group polls

- `polls`, `poll_options`, `poll_votes` (migration `0011`). Single choice, 2–10 options.
- **One vote per member per poll** is the primary key `(poll_id, member_id)`; the RPC upserts, so
  changing a vote never creates a second row.
- `cast_vote` and `close_poll` both `SELECT … FOR UPDATE` the poll row, so a vote can never land
  in a poll that is being closed concurrently. Closed polls reject new votes and changes.
- Closing is allowed for the poll creator or a trip admin.
- **Vote privacy:** `poll_votes` is readable only by its owner; everyone else sees aggregates from
  `get_poll_results` (counts per option). Realtime deliberately does not publish `poll_votes`.
- Members who left keep their already-cast vote in the tally but cannot vote or change it
  (`MEMBER_LEFT`); the UI explains this.
- Live counts refresh after voting, on poll/option realtime events, and when the tab regains
  focus (vote events are private, so they cannot broadcast counts to others).

### 4. Destination weather

- Open-Meteo (no key), server-side only, one request per unique coordinate (4 dp), 5 s timeout,
  30-minute Next fetch cache, deduplicated across stops.
- Displays max/min temperature, WMO condition, precipitation probability and wind speed per
  itinerary day, in the stop cards.
- Availability is explicit: `no-coordinates`, `beyond-horizon`, `timeout`, `rate-limited`,
  `unavailable`, `malformed`. A day the API did not return is never fabricated.
- Malformed payloads and API error payloads are parsed with Zod and turned into statuses.

## Files changed

Migrations and tests:

- `supabase/migrations/0009_stop_coordinates.sql`
- `supabase/migrations/0010_packing.sql`
- `supabase/migrations/0011_polls.sql`
- `supabase/migrations/0012_realtime_publication.sql`
- `supabase/tests/local/50_packing.sql`, `60_polls.sql`, `70_map.sql`
- `scripts/db-verify.mjs` (runs the new probes)

Application:

- Map: `src/components/trip-map.tsx`, `src/components/trip-map-inner.tsx`,
  `src/domain/route-map.ts`, `src/app/trips/[id]/page.tsx`,
  `src/app/trips/[id]/route-board.tsx` (coordinate fields + weather chips)
- Packing: `src/app/trips/[id]/packing/{page,packing-view}.tsx`, `src/domain/packing.ts`
- Polls: `src/app/trips/[id]/polls/{page,polls-view}.tsx`, `src/domain/polls.ts`
- Realtime: `src/lib/use-trip-realtime.ts`
- Weather: `src/domain/weather.ts`, `src/server/weather.ts`
- Shared: `src/server/actions.ts`, `src/server/schemas.ts`, `src/server/types.ts`,
  `src/domain/types.ts`, `src/components/trip-tabs.tsx`
- Dependencies: `leaflet`, `react-leaflet`, `@types/leaflet` (dev)

## Migrations added

| Migration | Change |
| --- | --- |
| `0009` | stop coordinate constraints; coordinate params on `add_stop`/`update_stop`; old overloads dropped |
| `0010` | `packing_category`, `packing_items`, RLS, 4 RPCs |
| `0011` | `poll_status`, `polls`, `poll_options`, `poll_votes`, RLS, 4 RPCs |
| `0012` | guarded Realtime publication for `packing_items`, `polls`, `poll_options`; replica identity |

None of these has been applied to the production Supabase project (see *Remaining deployment
configuration*).

## RLS policies

| Table | SELECT | Writes |
| --- | --- | --- |
| `packing_items` | trip member | none — RPC only |
| `polls` | trip member | none — RPC only |
| `poll_options` | trip member | none — RPC only |
| `poll_votes` | **own vote only** (`member_id = current_member_id(trip_id)`) | none — RPC only |

`anon` has no privileges on any of them; `authenticated` has SELECT only. Every new RPC is
`SECURITY DEFINER` with `SET search_path = ''`, explicit membership checks, and explicit grants.

## Tests executed and actual results

```
npx tsc --noEmit                     PASS
npx eslint src                      PASS (0 errors, 0 warnings)
npx vitest run                      97 passed (97)   [was 58 before these features]
node scripts/db-verify.mjs          All database checks passed
npx next build                      Compiled successfully
```

Unit tests added: `route-map.spec.ts` (5), `packing.spec.ts` (7), `polls.spec.ts` (5),
`weather.spec.ts` (12), `server/weather.spec.ts` (9) — 38 new, 97 total.

Database integration evidence (notices from the new probe files):

- `50_packing`: RLS read isolation, outsider RPC denial, direct insert denial, packed audit trail,
  stale pack/edit/delete rejected with the winner intact, foreign assignee rejected, closed-trip
  rejection, packed-state consistency, trip cascade.
- `60_polls`: option/question validation, one vote per member, vote change keeps one row,
  cross-poll option rejected, close permissions, privacy (owner sees 1, admin sees 0),
  aggregates correct, closed poll rejects votes, double close rejected, left member cannot vote
  but keeps their tally, non-member isolation, PK blocks duplicate rows.
- `70_map`: coordinate persistence via both RPCs, pair/range rejection, exactly one overload per
  RPC, outsider cannot edit, table constraints hold for privileged writes.

Server actions are thin wrappers over these same RPCs; their inputs are covered by Zod schemas
(shared with the database validations above). No browser test infrastructure exists in the
project, so UI interactions were not automated.

## Known limitations

- **Browser-level UI not automated.** No Playwright/browser harness exists in the repo; the UI was
  verified only by the production build and code review. Manual steps below.
- **Realtime needs the Supabase publication.** `0012` is a no-op locally. On the deployed project
  it must be applied and Realtime enabled.
- **Vote counts for other members** update on poll/option events or when the tab regains focus,
  not instantly on every vote: vote rows are private, so they are deliberately not broadcast.
- **Weather horizon** is the provider's; dates outside it show "not available yet". No retry
  button; re-render or reload retries. Cache is 30 minutes.
- **Map** only draws stops that have coordinates. Coordinates are filled automatically from the
  stop name via Open-Meteo's free geocoder when a stop is created, and the Route tab has a
  "Locate stops" button for existing ones; a failed lookup never blocks the stop and you can enter
  coordinates manually.
- **Packing/polls lists** are grouped/ordered but not virtualised; a "show older polls" cap (20)
  handles poll growth.

## Manual testing instructions

1. Start Supabase with all migrations, set `.env.local`, then `npm run dev`.
2. Open `/trips` → *Try the demo trip*.
3. **Map**: open the demo trip's Route tab. Markers 1–5 are connected. Edit a stop, add
   `26.9124 / 75.7873`, save: a 6th marker appears. Clear both fields: the stop is listed as
   missing.
4. **Packing**: open *Packing*, add "Power bank" (Electronics, assign to a member), tick it. The
   progress bar and "packed by" update. Open a second identity (header switcher → add guest →
   join with the code): the item is visible there too; tick/edit from both and confirm the second
   stale action shows a conflict toast instead of overwriting.
5. **Polls**: create "Where to stay?" with three options. Vote, change the vote (still one row).
   As a plain member, confirm the Close button is absent on someone else's poll; as admin close
   it, then confirm options are disabled. Open a second identity: aggregates match, and no
   individual votes are visible anywhere.
6. **Weather**: on the Route tab, stops with coordinates show day chips. A stop without
   coordinates says so. Dates far in the future show "not available yet".
7. **Isolation**: as a non-member, `/trips/<id>` returns the not-found page, and `/trips/<id>/polls`
   returns nothing.

## Remaining deployment configuration

- Apply migrations `0008`–`0012` to Supabase (they exist only locally; production was not touched
  by design). `0008` predates these features and is still pending too.
- Enable Realtime for the project and confirm `0012` added the three tables to
  `supabase_realtime`.
- Enable anonymous sign-ins (already on for the current project).
- Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` on Vercel.
- No Vercel deployment was performed (out of scope for this task).
