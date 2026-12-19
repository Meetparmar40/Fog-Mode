# Local watch backend

## Current status

The runtime in `src/runtime` integrates the real railway adapter (`src/rail`), planner (`src/planner`), alert engine, SQLite/memory watch store, and loopback HTTP server across all six v1 operations. It keeps no runtime synthetic fallback and never commits raw provider timetables to watch storage.

The runtime and integration test suites run offline using injected doubles or stubbed HTTP transports. Live RailCore checks are opt-in and budget-gated via `src/runtime/provider.ts`. Do not run live requests without explicit approval and remaining provider budget.

## Configuration

Load environment variables from an ignored `.env` (for example with `node --env-file=.env src/runtime/local.ts`). Never commit or print credentials.

|Variable|Required|Purpose|
|---|---|---|
|`FOG_SOURCE`|Yes|Must be `railcore` to enable the provider backend.|
|`FOG_RAILCORE_KEY`|Yes|RailCore API key sent in `X-RailCore-Key` over fixed HTTPS endpoints.|
|`FOG_MAX_PROVIDER_CALLS`|Yes|Cumulative integer cap from `1` to `400` enforced by the local SQLite budget ledger.|
|`FOG_INTERCHANGES`|No|Comma-separated list of up to two station codes used for bounded one-change transfer searches.|
|`FOG_STORE`|No|`sqlite` (default) or `memory` for watch/inbox/command storage.|
|`FOG_PORT`|No|Loopback HTTP port (default `3000`).|

SQLite files remain under ignored `src/runtime/.local/`:
- `provider-budget.sqlite`: shared local rolling-window request ledger and pause state (`attempts`, `pause`).
- `railcore.sqlite`: watches, command idempotency records, and inbox events.

The budget ledger enforces conservative local rolling limits of `48/min`, `80/day`, and `min(FOG_MAX_PROVIDER_CALLS, 400)` per 31 days. It reserves attempts atomically before outbound I/O, rejects redirects, honours `Retry-After` on `429` and `503` responses, pauses when remaining provider quota headers drop to `<= 20%`, and disables further calls after `401`/`403`. It coordinates local processes sharing the same SQLite file only (no cross-host account coordination).

## Exact permissions and caching

`src/runtime/coverage.ts` enforces exact dated station-pair verification (`GET /v1/routes/trains` with `from`, `to`, `date`, `match=station`, `trains=all`):
- Boarding and alighting are permitted only for exact listed station pairs without explicit denials (`board`, `boarding_allowed`, `alight`, `alighting_allowed`) or passing/non-stop calls.
- Multiple segments on the same run are combined only when every reachable `(board, exit)` pair implied by the per-call flags is itself verified; conflicting segments are skipped with a partial-coverage warning.
- Unlisted pairs, passes, and explicit denials are rejected without inferring ticket eligibility.
- Schedules, route listings, and station lookups are cached in memory (`50 min`, `5 min`, `10 min` TTLs).
- Bounded search checks up to four direct candidates plus up to two configured interchanges (`2` legs each) on the requested IST date. Cached overflow schedules beyond the cap can still be parsed when quota is paused without issuing extra `/live` calls.
- `GET /v1/watch` reads the saved endpoint-only view (`savedView`) without calling the provider. When a watch's profile changes via `POST /v1/edit`, reads note that reassessment is pending until the next monitoring check.
- During monitoring failures (expired pair listings, quota pauses, or outages), the worker releases its lease immediately, backs off retries (`1` to `5 min`), preserves `lastChecked` and the saved timestamp, and emits at most one `stale` warning (or `ended` after expiry) without issuing a false all-clear.

## Endpoint status

|Operation|Status and notes|
|---|---|
|`GET /v1/stations`|Uses RailCore `stations/search` (`data.results`), cached for 10 min, max 10 matches.|
|`GET /v1/run`|Fetches schedule and live report through the adapter; cannot independently verify pair eligibility.|
|`POST /v1/plan` (manual)|Verifies exact dated legs and searches bounded onward backups; shifts backup date if delayed arrival crosses midnight.|
|`POST /v1/plan` (search)|Bounded direct + optional interchange search; honestly marks partial/truncated coverage. `maxChanges=2` is capped by the planner.|
|`POST /v1/plan` (recovery)|Station recovery searches onward from confirmed station and `readyAt`. Aboard recovery currently returns baseline only (planner limitation).|
|`POST /v1/follow`|Revalidates dated legs, rejects infeasible/cancelled/skipped trips, stores endpoints and selected backup only.|
|`GET /v1/watch`|Returns saved view and latest 30 inbox notices without provider calls.|
|`POST /v1/edit`|Supports optimistic-locking `update` (resets pending streaks and marks reassessment pending) and terminal `stop`.|

All error replies conform to `Problem`. `429 LIMIT` includes `retryAfterSec` in both the JSON body and the `Retry-After` HTTP header when the reset window is known.

## Offline verification

Run from the repository root (no credentials or network calls):

```powershell
npm.cmd run check
node --test --test-isolation=none tests/integration/railcore.test.ts
```

## Known limitations

- No live monitoring over moving trains, real notification delivery, fare quotes, or calibrated probabilities have been verified.
- Transfer search covers configured interchanges on the requested IST date only; overnight connections arriving after midnight require searching the next day.
- Live watch persistence and endpoint-only caching assume single-user trusted loopback operation. Multi-user deployment requires authentication, watch ownership checks, a shared store, and account-wide quota coordination.
- `src/rail` and `src/planner` own adapter parsing, timeouts, motion projection, aboard recovery, and `maxChanges=2`; see handoff notes for upstream fixes needed there.
