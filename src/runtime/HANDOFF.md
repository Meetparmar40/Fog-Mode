# Fog Mode backend handoff

## Resume here

The user wants the real RailCore MVP working across all six API operations. Finish the runtime integration, verify each endpoint and planned behaviour, fix our issues, and give a short structured list of remaining issues for the railway developer with causes and requested changes. Ask before major decisions. The user is switching models mid-task.

**No more RailCore calls are authorised.** The user granted 10 and then 12 additional requests. All 22 were spent, including timeouts. Do not start the live server, run live smoke scripts, reset the ledger or raise the budget without new explicit approval. Never print or commit credentials. The key is in the ignored root .env. A duplicate value in tracked .env.example was cleared and the template matched Git again. Do not read the secret for context.

## Repository and boundaries

Workspace M:\Coding\Winter Hack. Last observed main at ac91732, including the merged rail-planner branch and previous backend commit 6129053. This integration is **uncommitted**, including new untracked files. Use git status --short --untracked-files=all and inspect new files directly. Do not reset, clean, overwrite or assume git diff includes new files. No push requested for this integration. The sandbox previously denied Git index and branch writes.

Read AGENTS.md, contracts/index.ts, docs/03-system.md, docs/06-alerts.md, src/runtime/index.ts, coverage.ts, provider.ts and tests/integration/railcore.test.ts. The root README and src/runtime/README.md contain older baseline or synthetic-only instructions. Update the runtime README before handoff.

- We own src/runtime, tests/runtime and tests/integration. Keep the backend local and hosting-neutral. Another teammate owns deployment. No AWS, UI or new dependencies.
- Developer 1 owns src/rail and src/planner. The user explicitly approved changes to contracts/index.ts and src/rail/index.ts only beyond our areas. No other engine files changed. Coordinate any further cross-boundary changes.
- User approved exact dated station-pair listings plus explicit restrictions for board/alight. Never infer ticket eligibility. Reject unlisted pairs, passes and explicit denials. The public run endpoint cannot independently verify a pair.

## Changes already in the working tree

- Added optional transport and permission callbacks to SourceOptions and optional coverage input and station lookup to RailSource. Public railway factory wires the existing railCoreSource. The real assessor and planner are imported by local.ts. No synthetic fallback at runtime.
- src/runtime/provider.ts supplies authenticated GET to four fixed RailCore paths, redirect rejection and an SQLite ledger under ignored src/runtime/.local/provider-budget.sqlite. Attempts include retries. Current conservative caps are 48/minute, 80/day and min(configured cap,400) per rolling 31 days. The local ledger is shared by local processes only. No account-wide cloud coordination. The HTTP transport charges before I/O, while reserve is a preflight.
- src/runtime/coverage.ts fetches station search data.results, exact routes/trains with from, to, date, match=station and trains=all, then schedules and live reports via the adapter. Resolves origin date from departure day and overnight dwell. Manual legs and backup services use exact dated listings. Search is bounded to four direct candidates, optional FOG_INTERCHANGES of at most two station codes, and limited onward candidates. Coverage is partial. Raw schedules and listings are cached in memory. Only selected endpoints and backup are persisted with the watch.
- src/runtime/index.ts accepts live watches, passes plan inputs to coverage and serves saved watches without provider calls. src/runtime/sqlite.ts separates railcore storage. Removed tests/integration/replay.ts and replaced our scripted planner/assessor doubles with the actual engine on Developer 1's offline regression fixture. Keep test fixtures for offline coverage. New tests/integration/live.ts is opt-in and consumes real requests. Never run it under the spent budget.
- Local entry point after future approval requires FOG_SOURCE=railcore, FOG_RAILCORE_KEY and a positive FOG_MAX_PROVIDER_CALLS. The cap is cumulative, including prior smoke calls. Node 24 supports --env-file=.env. Do not start it just to test locally. Use offline tests.

## Evidence so far

Before integration 79 tests passed. At the last full check, 82 tests passed including all six HTTP endpoints through a real loopback server, the real rail adapter, assessor, planner and worker with invented provider HTTP responses. Build, lint and format passed then. **The last cache/truncation patch went in after that run and is unverified.**

Authenticated checks used the local HTTP handler with real provider data and an in-memory watch store for 2026-12-21. No raw responses saved. First attempt paired 12009 terminating at ADI with 12957 departing SBIB. The 422 was correct and the test was changed to transfer at BRC between 12009 and 12931. Early station mismatch rejection now avoids wasted pair lookups.

|Operation|Observed result|
|---|---|
|GET /v1/stations|200, ten matches for ADI. Official OpenAPI uses data.results.|
|GET /v1/run|200, schedules parsed. Some future service live responses returned 200 scheduled without a movement report. Later live requests hit the adapter's 2-second timeout, surfaced as live unavailable. No moving train verified.|
|POST /v1/plan manual|200, one change assessed using real schedules. No backup verified on this limited run.|
|POST /v1/plan search|Final real search hit 429 LIMIT at the local budget. Offline search passes. Cache fix pending verification. Station recovery tested offline. Aboard recovery only returns a baseline.|
|POST /v1/follow|200 with validated real dated legs.|
|GET /v1/watch|200, saved view.|
|POST /v1/edit|200 for preference update and stop.|

No live monitoring over moving trains, real notification delivery, fare accuracy or calibrated probabilities verified. Actual route queries took up to about 2.8 seconds. Runtime route and schedule timeout is now 8s. The adapter's live timeout remains 2s in src/rail/request.ts.

## Next steps, offline only

1. Add a regression in tests/integration/railcore.test.ts reproducing a verified cached run beyond the first four listing rows after quota exhaustion. Assert no extra outbound calls, a valid cached option, partial/truncated flags and no unrelated permissions. Also test 429 Retry-After, explicit denials, cold starts, 404, live outage and no duplicate alerts. The last patch adds memo.has and cached candidates beyond the cap. Review whether preflight can block already cached schedule parsing and whether the adapter refreshes too many extras.
2. Review degraded monitoring. If pair listings expire and quota is exhausted, worker errors currently leave a lease until timeout and may skip stale notices. Never issue a false all-clear from old data. Check changed-profile watch reads, cancellation handling, and whether combining per-call flags across several verified pairs could admit an unlisted segment. Validate date coverage for transfer and recovery. Preserve honest partial results.
3. Update src/runtime/README.md to remove obsolete replay startup and synthetic-only instructions. Document environment variable names without values, limits, exact permissions, endpoint status, and limitations. Keep Developer 1 and infrastructure files isolated.
4. Run npm.cmd run check, git diff --check and git status --short --untracked-files=all. No dependency installation needed here. Confirm ignored credentials and local DB files remain excluded. Run targeted tests with node --test --test-isolation=none tests/integration/railcore.test.ts. Real calls require new approval.
5. Give Developer 1 concise evidence. src/planner/index.ts explicitly skips aboard recovery and truncates maxChanges=2 to one transfer. src/rail/request.ts uses a hard 2-second timeout, observed twice at about 2000 ms. Ask for a configurable timeout and typed errors. src/rail/railcore.ts maps COMPLETED to unknown and platforms to expected only. Verify whether motion data reaches the risk engine, as the adapter does not currently populate Evidence.motion. tests/rail/railcore-smoke.ts looks for data.stations instead of data.results. Distinguish confirmed problems from unverified gaps.

References checked include [RailCore OpenAPI](https://railcore.tech/railcore-developer-api-v1.openapi.yaml), [journey search](https://railcore.tech/docs/api/journey-search), [API terms](https://railcore.tech/legal/api-terms) and [pricing](https://railcore.tech/pricing). Keep private keys out of Git and chat.
