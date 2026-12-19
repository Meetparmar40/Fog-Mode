# Evidence and access decisions

Desk review on 19 Dec 2026. Links point to provider documentation, examples or public listings. No authenticated calls, accuracy measurements, accounts, student upgrades or contracts obtained. Coverage, actual headers, field nullability, upstream permissions and uptime remain unverified. Recheck before enabling an adapter.

## Rules and baseline

[Winter Hacks](https://www.wemakedevs.org/aws/winter) lists Fog Mode, its four suggested services, local options including SAM CLI, and 17 Dec 08:00 through 20 Dec midnight IST. The [rulebook](https://www.wemakedevs.org/aws/winter/rules) requires AWS use shown in the demo. No named quartet mandated. Local and deployed builds both count. See 09 for submission gates.

[NTES](https://play.google.com/store/apps/details?id=cris.icms.ntes) sets expectations for running status, station boards, exceptions, schedules and train pairs. [Where is my Train](https://play.google.com/store/apps/details?id=com.whereismytrain.android) supports offline use and alarms. Borrow quick number lookup and a readable stop list. Device tower tracking is outside a web prototype. [RailRadar planning](https://railradar.in/docs/journey-plan) already tackles changes, so demonstrate the response to uncertain progress and the timing of recovery advice.

## Shortlist

**First pilot — RailCore for on-demand evidence.** [Pricing](https://railcore.tech/pricing) shows free 500/month, 100/day, 60/min, excluding PNR and seat availability. Starter ₹699/month, 40,000/month, 120/min. It still advertises six months of Starter free by emailing from a college address or supplying a public repo link. Approval and timing unknown. No reliance on this offer. [API terms](https://railcore.tech/legal/api-terms) restrict free use to personal/evaluation, allow bounded caching (live ≤24h, reference ≤30 days), require fetched time and prohibit bulk collection, rebuilding datasets and raw redistribution. Confirm public demo rights first. Use synthetic data in repo and recordings by default. No paid plan.

Relative to https://ir.railcore.tech with server-only X-RailCore-Key, all GET.
* [Live](https://railcore.tech/docs/api/live-train) /v1/trains/{train_number}/live?date=YYYY-MM-DD uses origin day IST. next_stop is a halt, approaching_station_code can be a pass. Optional distance_to_approaching_station_km, speed_kmph and speed_basis are estimates. Inspect last_reported_at and freshness separately from fetch. Ten-second feed cache statement says nothing about actual report cadence. Map stations[].timing_basis, eta/etd, actuals, platform_number, stop_type, cancellation and official_notice. No dependable historical residual distribution established.
* [Schedule](https://railcore.tech/docs/api/train-schedule) /v1/trains/{train_number}/schedule and [between](https://railcore.tech/developers/irctc-api) /v1/routes/trains?from=…&to=…&date=… appear in official examples (search-indexed, direct pages inconsistently accessible). Verify exact station matching and day convention with a midnight sample. [Docs](https://railcore.tech/docs) show /v1/stations/search. [Station board](https://railcore.tech/docs/api/live-station-board) /v1/stations/{station_code}/live has 4/8h forward windows and platform basis. No fare or availability dependency.

**Second pilot — RailRadar for richer movement and optional context.** [Endpoint index](https://railradar.in/docs), [pricing](https://railradar.in/pricing) and [limits](https://railradar.in/docs/rate-limits) advertise 500/month and 30/min free, Developer ₹999/month plus GST for 30,000 at 120/min. [Quickstart](https://railradar.in/docs/quickstart) example implies 100/10 and warns rejected 429s count. Treat 100/month and 10/min as ceilings until dashboard and headers agree. Requires mobile activation. [Terms](https://railradar.in/terms) permit in-app display, restrict resale, bulk redistribution and competing data services. Obtain retention and derived-use clarification before storing. Independent crowdsourced sources can miss low-ridership runs.
* At https://api.railradar.in GET [ /v1/trains/{number}/live](https://railradar.in/docs/live-train-status) documents passenger GPS fusion, lastUpdatedAt, delay, ETA, platform, optional currentLocation.segmentProgress and speedKmh. Verify measurement age separately. Refresh cannot conjure new GPS. No guaranteed frequency, distance precision or labelled stops.
* Index confirms GET /v1/trains/{number}, /v1/trains/between/{from}/{to}, /v1/stations/{code}/live, /v1/trains/{number}/delay, /v1/trains/exceptions, /v1/trains/{number}/fare and /seats under that run path. Detailed delay page inaccessible. Confirm plan, date, class, quota, price units and station coverage. No booking inferred.
* POST [/v1/journeys/plan](https://railradar.in/docs/journey-plan) supports 2–6 input stops and transfer constraints. Examples contain connectionProbability without adequate calibration evidence for our use. POST [/v1/journeys/overlay](https://railradar.in/docs/journey-overlay) documents train-station historical delay, sample counts, punctuality and exception signals. Summary means cannot recover joint residuals. Benchmark only.

## Other leads

|Source|Evidence and decision|
|---|---|
|[CRIS/NTES](https://enquiry.indianrail.gov.in/) and [IRCTC TIES](https://contents.irctc.co.in/en/TIES_Policy.pdf)|Use public enquiry manually to cross-check. Formal provider integration exists. No open hackathon live API entitlement established. No page automation, private clients or assumption a reseller is authorised.|
|[Qrail](https://www.qrail.in/developers)|Search-indexed page only, direct retrieval failed. Lists free timetable/pairs 100/day, Pro running/board ₹1,999/year 10k/day, Business fare/availability ₹4,999/year 50k/day. Example embeds key in path. Terms, cadence, timestamps, ETA and history unclear. Avoid key logging and defer.|
|[Government timetable](https://data.gov.in/catalog/indian-railways-train-time-table)|Potential static seed. Could not establish recent service calendar, file version or specific reuse conditions. Require dated resource, licence, attribution, weekday and holiday tests before import. Never infer live operation.|
|Community dumps and wrappers|Reject undated or scraped copies absent chain of rights. Use authored synthetic calendar for routing. No source reviewed establishes reliable platform walking times or boarding rights.|

## Data dependency ledger

|Capability|External input|Local work / degraded path|
|---|---|---|
|F1 lookup, day and stops|Station aliases, dated calendar, ordered calls, origin date, platforms, live report|Index approved corridor, fold names, match by sequence, day and signed delays. Missing service day means unsupported.|
|F2–3 connections, manual entry and price|Same plus board/alight flags, complete local timetable, optional comparable fare quotes|Join by station, validate calls, sum known quotes only. Pair endpoints alone miss transfers.|
|F4–5 feasibility|Both runs, movement, report age, exceptions, optional licensed outcomes and station surveys|Compute transfer allowances, ranges, reliability and calibrated estimates if eligible. Missing inputs widen or suppress.|
|F6,9 watch, platform, stale and changes|Fresh snapshots, clock, optional confirmed email sink|Own state history, settings, dedupe, inbox. Silence means unknown.|
|F7–8 recovery|Future halts, destination, exceptions, alternative schedules, prices and availability|Confirm progress with user, recompute suffix, all boarding unverified.|
|Replay, explanation, offline view|None beyond above|Fictional scenarios and volatile last view. Future navigation needs audited maps, sharing needs consent and revocation.|

## Low-cost experiment after permission

First validate one origin-day and one overnight sample per provider, including missing fields, repeated responses, timezone, platform provenance and status. Then preselect 4 runs across busy/sparse corridors and short/long segments. Pair calls within 30 seconds at scheduled arrival minus 60, 30, 15 and 5 minutes plus one outcome check (20 calls/provider plus probes). Record independent station-observer actuals with consent where possible. Mark manual NTES comparisons as potentially correlated. Compare coverage including failures, report-age median/p90, changes per poll, impossible jumps, platform agreement, cancellation lag, signed error, MAE and p90 absolute ETA error against scheduled and last-delay baselines by horizon. Exclude unresolved outcomes from error denominator, report counts separately. Aggregate within permitted retention and discard records. Pilot detects integration problems only. Require permission and larger held-out samples for 05. No auto-failover that mixes incompatible reports.
