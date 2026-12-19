# Local watch backend

## Implementation status and cleanup checklist

This checkpoint covers the local backend for F6, F7 and F9. The runtime accepts all six v1 operations, validates requests and delegates journey calculations to the rail and planner interfaces. It saves watches, preferences and inbox history, checks revisions, deduplicates commands, evaluates alert transitions and retries transient delivery failures. SQLite preserves state across restarts. Monitoring resumes when the process starts again.

The standalone replay demonstrates a warning, stale reports, a critical connection risk, a suggested backup and recovery. It uses scripted predictions. Live data, route discovery and delivery to a real device have not been verified.

|Temporary piece|When and how to replace it|
|---|---|
|[Scripted responses](../../tests/runtime/scenario.ts) and [manual replay](../../tests/integration/replay.ts)|Once the rail and planner modules export their public functions, use [local.ts](local.ts) for integrated runs. Keep these fixtures in tests for regression checks. Exclude them from deployment.|
|Synthetic source and disabled provider quota in local.ts|After the data provider and usage rights are approved, inject the authorised source and a real quota reservation function. Review the synthetic-only checks in [index.ts](index.ts) and the cached lastView together before storing live information.|
|Local SQLite file or memory store|Keep both for development. For multiple instances, inject a shared Store and rerun restart, concurrent edit and duplicate-delivery tests. Never commit the local database.|
|In-process polling and loopback HTTP|If hosting supplies a scheduler, turn off local polling and invoke monitor from that scheduler. Connect the HTTP adapter behind authentication and watch ownership checks before public access.|
|In-app delivery and test publishers|For external alerts, add a consent-aware publisher and recipient mapping. Replace simulated acknowledgements in the deployed configuration only. Keep failure and retry tests.|

Before retiring the standalone demo as the main development entry point, run the same incident through the integrated engine. Verify one warning per transition, a valid alternative, recovery and a restart with no duplicate inbox entry. Keep [the shared contracts](../../contracts/index.ts) unchanged unless all consumers agree to a migration.

Run commands from the repository root with Node 24.16 and installed dependencies. No credentials, cloud tools, network data or package changes required.

## Try the backend now

~~~sh
npm run check
node tests/integration/replay.ts
~~~

Open the printed watch URL. Press Enter in the terminal to advance the simulation, then refresh the browser. The first frame starts safe, the second new observation triggers a warning, the feed goes stale, a critical alert suggests train 90003, and two good observations confirm recovery. Use q then Enter to quit. Relaunch to resume the default SQLite watch. In PowerShell use the following for a fresh disposable run.

~~~powershell
$env:FOG_STORE = 'memory'
node tests/integration/replay.ts
Remove-Item Env:FOG_STORE
~~~

The scenario in tests/runtime/scenario.ts supplies fixed port replies only for the documented fictional pair. It never computes routes, risk or new predictions for a changed profile. Its clock advances manually. The local server binds 127.0.0.1 on FOG_PORT (default 3000). Default web origins are localhost and 127.0.0.1 on port 5173 via HTTP. SQLite files and sidecars stay in the ignored src/runtime/.local folder. The demo and integrated server have separate databases. Monitoring pauses while the process is stopped. The next tick evaluates overdue records without fabricating intervening updates.

## Integration boundary

After the public exports exist, run `node src/runtime/local.ts` or build and run `node dist/src/runtime/local.js`. This uses the current IST clock, one-minute polling and the synthetic engine. It never silently falls back to test doubles.

* src/rail/index.ts supplies createSource and assess. src/planner/index.ts supplies plan. Only the entry point local.ts loads these files. Implementations must follow [the shared types](../../contracts/index.ts). Pure tests inject these dependencies. No edits to either engine are needed to test the runtime.
* GET /v1/stations?q=X and GET /v1/run?runId=90001@2026-12-20 read a validated snapshot. POST /v1/plan delegates search, manual and recovery requests to the planner.
* POST /v1/follow creates a watch. GET /v1/watch?id=UUID returns its current view and inbox. POST /v1/edit updates preferences or stops the watch. Send JSON, retain commandId across retries, and use the latest revision. Reload and reconfirm on 409. An unavailable source may return the last simulated view with its original timestamp and a warning.
* See [protocol](../../docs/03-system.md) and [alert policy](../../docs/06-alerts.md). Watch persistence is deliberately restricted to synthetic data. Do not enable vendor caching until the retention rules and permissions have been reviewed.

## Hosting handoff

The present scope is a single trusted local passenger. The AWS design in docs/08-aws.md is a proposal. No provider or hosting topology is selected by this module. Use createBackend in host.ts to compose the following ports.

|Port|Local implementation|Replacement point|
|---|---|---|
|RailSource, Planner, Assess|Scripted replay or public engine exports|Inject the same contract implementations|
|Store|FOG_STORE=sqlite by default or memory|Supply a Store in createBackend. Commit watch revision, notices and command atomically. Enforce version checks and unique IDs across processes. Return detached records.|
|HTTP|listen on loopback|Map trusted gateway requests to backend.http with an explicit origin allowlist. It returns statusCode, headers and body.|
|Scheduler|startPolling or manual frames|Call backend.monitor once per minute with an RFC3339 now and frame null. Use one scheduler.|
|Publisher|Absent by default, in-app notices only|Optionally supply publish returning accepted, retry or failed. Single-subscriber test scope only. Pending alerts are rechecked against current preferences before dispatch.|

The internal version guards leases and writes. The visible revision changes on edits and successful evaluations. Store times are epoch milliseconds. Expired rows are hidden on reads and cleaned during monitoring. Synthetic snapshots in local storage exist to keep the inbox usable during a data outage. A send acknowledged by the publisher is not proof of receipt. A crash after dispatch can duplicate a send.

## Future mobile support

[DB Navigator](https://www.bahn.de/service/fahrplaene/digitale-reisebegleitung) supports saved trips and travel updates. [Where is my Train](https://play.google.com/store/apps/details?id=com.whereismytrain.android) describes offline features and alarms. These are user-visible benchmarks. SQLite is our local implementation choice.

Clients should retain the opaque watch id and last seen notice id, fetch on resume, and deduplicate by notice id. A mobile app can reuse the same JSON API. Closing a client leaves the backend running. A server shutdown pauses monitoring. Authenticated ownership, device registration, per-device revocation, push permissions and background delivery need separate design before any public or multi-user deployment. No device push or real emails are sent here.
