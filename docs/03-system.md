# Architecture and protocol v1

## Decisions

One npm project, Node 24, strict TypeScript ESM, Zod 4 wire schemas, React 19 SPA and Vite, plain CSS, Node test runner, ESLint and EditorConfig. One language and lock, no cross-language model generation. React keeps screen state separate from the fetched snapshot. No SSR for a private travel tool, native packaging or global state library. TypeScript avoids a second Python toolchain for small bounded searches. Reconsider Python offline only for future evaluation. DynamoDB conditional writes fit keyed watches without an always-on relational server. Keep timetable joins in memory, never scan DynamoDB for routes. Two entry points in one modular backend keep provider, engine and alert changes testable without microservices or a queue. SAM defines future HTTP and timer bindings. Local development uses injected ports and an isolated sandbox. See 08 for cloud gates.

~~~mermaid
flowchart LR
  A[React on device] -->|JSON| H[Local SAM API or HTTP API]
  H --> D[API Lambda]
  T[Manual tick or EventBridge Scheduler] --> W[Watch Lambda]
  D --> S[(DynamoDB watches and inbox)]
  W --> S
  D --> B[Rail source]
  W --> B
  B --> F[Versioned fictional corridor]
  B -. permitted refresh .-> P[RailCore]
  D --> C[Planner]
  W --> C
  C --> R[Injected assessor]
  W -. optional .-> N[SNS single test inbox]
~~~

## Boundaries

contracts/index.ts is authoritative for names, payloads, operation paths, error vocabulary and pure ports. JSON objects are strict. Never export provider DTOs. Dates are valid Gregorian YYYY-MM-DD IST. Instants are RFC3339 with offset, normalise output to +05:30, compare epochs. Minutes are elapsed, keep seconds until display, floor margin. Prices integer INR paise. Station identity code, run identity number@originDate including leading zeros, call identity run plus seq (increasing, potentially discontinuous). Journey identity ordered run and seq pairs. All nullable fields require explicit null. Request defaults are filled by the client. Same v1 models serve local and future HTTP. Use SL and GN for default class and quota, one adult, arrival sort and two changes. Quiet hours are local minutes after midnight. Default critical bypass off. Station results contain canonical display names. Result includes exactly the referenced runs and stations for its baseline, options and next. Run replies include names for every call. Treat schema changes as coordinated releases.

The web client imports contracts only. The rail module exposes createSource and assess from src/rail/index.ts. The planner exports plan from src/planner/index.ts with injected assess. Both receive immutable values. The runtime manages src/runtime/index.ts composition, HTTP, storage, timers and dispatch. The planner does no I/O. The rail module handles timetable validation and source cache. The runtime manages persistent watch state. The runtime calls source.load once per operation with the injected instant and exact requested refresh IDs. Empty list reads existing coverage only. The runtime passes that World unchanged to the planner or looks up runs/stations itself. Assess takes the full adjacent runs and relevant seqs. The runtime imports createSource, assess and plan only from the two public modules. The runtime passes a reserve callback that returns false when quota is unavailable. Synthetic mode never calls it. Tick.frame is null outside replay. A rejected load means no usable snapshot, map to UNAVAILABLE and retain existing inbox. No hidden global clock, singleton mutable trip or agent-specific schema. Response source is always visible, never mix demo and provider runs in a result.

~~~mermaid
sequenceDiagram
  participant U as Passenger
  participant A as Client
  participant D as API
  participant B as Rail source
  participant C as Planner
  U->>A: Choose day or enter legs
  A->>D: POST plan
  D->>B: load snapshot
  B-->>D: World
  D->>C: plan with assess
  loop Each change
    C->>B: assess from snapshot
    B-->>C: Evidence and slack
  end
  C-->>D: baseline and options
  D-->>A: Validated reply
  U->>A: Follow explicit selection
  A->>D: Create watch with leg references
  D->>C: Revalidate manual selection
  D-->>A: Saved revision
~~~

## Operations

All paths under /v1 as specified in api. The replay harness advances CLOCK separately from public routes. Map scheduled event time to Tick.now and frame null in normal operation. Successful calls return status 200 and exactly the output schema. Failures return Problem. GET parameters are string query fields. POST inputs are JSON. No sensitive URL parameters. Limit body to 16 KiB, no cookies. Require Content-Type application/json on writes. Reject unsupported methods, extra fields, malformed IDs, impossible dates, negative times and unknown references. Verify response schema in tests and at untrusted boundaries.

|Operation|Runtime behaviour|
|---|---|
|stations|Trim, uppercase exact code first then name/alias prefix then substring, code tie, 10 max. Blank rejected.|
|run|Exact dated number, request refresh within budget. Return ordered full run with both scheduled and reported fields. Unknown ID 404.|
|plan|Search uses snapshot only. Manual and recovery refresh requested runs if due. Validate time/order in the planner. Empty options successful with warnings. Existing plan in baseline, including negative slack.|
|follow|Manual revalidation for selected legs from any mode. Save references, policy, preferences, derived initial phase and next due. Reject definitively impossible newly followed trips. No implicit booking.|
|watch|Read by id with latest evaluated baseline, alternative and preferences, last check and latest 30 inbox events newest first. Recompute view from current source without network, no event side effects.|
|edit|Compare revision. Replace preferences and profile together, or stop. Reassess on next tick and reset pending streak on profile change. Stop terminal and cancel outstanding sends. Replanning is read-only. Adopt by confirming new follow then stopping old watch, surface partial failure.|

The client generates random UUIDs for commands and retains across transport retries. The runtime stores command id, canonical request digest and resulting watch id/revision transactionally for 24h. Same id/body returns current resource without second effect, mismatched body 409. Revision conflict reload and reconfirm. Restrict recovery prefix to observed/confirmed current run. Use 400 INVALID for schema, 422 INFEASIBLE for semantic, 404 MISSING, 409 CONFLICT, 429 LIMIT with retryAfterSec, 503 UNAVAILABLE for no snapshot, 500 INTERNAL with opaque request id. 401 UNAUTHORIZED if protected. No leaking upstream bodies. Stale usable data yields 200 with age and warning. The client cancels superseded requests and ignores late replies, retries safe reads once with jitter, never loops on 429.

## Persistence contract

Single table pk/sk strings. Numeric expiresAt is epoch seconds for TTL. Demo only persists fictional records. No raw vendor payloads. Table below defines non-wire fields. Persistent live watches require retention review and redacted projections first.

|pk / sk|Content and access|
|---|---|
|W#id / META|Watch fields except computed view and inbox, latest due epoch, phase state per subject (06), revision, last processed tick, leaseUntil, owner, expiresAt. Strong point read.|
|W#id / E#zero-padded epoch ms#eventId|Notice and dispatch attempts, retryAt, lease, expiry. Query reverse prefix limit 30.|
|CMD#uuid / RESULT|digest, watchId, revision, expiresAt. Point read.|
|CLOCK / STATE|Local SAM replay only. Scenario, frame, virtual now and version. Controlled by test harness, reset table between recordings.|
|BUDGET#provider / window-start|Optional conditional counters per period across processes. No keys or raw data.|

Sparse Due index partition dueKind WATCH or SEND, numeric sort dueAt seconds. Query ≤now, page by LastEvaluatedKey, limit ten per tick each, oldest first. Remove index keys on terminal. Eventual lag acceptable, recheck base item strongly. Local memory adapter reproduces ordering. Lease via conditional UpdateItem on revision, due time and absent/expired lease for 25s. Use wall clock for leases, injected clock for domain decisions. Compute outside transaction. TransactWriteItems checks revision, active state and lease owner on META update, inserts unique notices and outbox attributes atomically. On race discard and reread next tick. Cap 20 events/watch/tick, fold lower priority events into single per-subject summary. Release with new dueAt or let lease expire after crash. Sender conditional claim and status update independent of watch revision. TTL is cleanup only. Hide expired data immediately. Remove stopped/completed watches, commands and notices within demo reset or TTL target 24h after terminal (events individually 24h, active watchdog 7 days maximum). No hard-deletion promise via TTL. Use explicit purge for rights limits. Reconcile missing ticks via overdue query. At scale shard Due, batch shared run lookups and use queue if tick backlog exceeds one period.

## Sources and operational integrity

Only ingest a versioned World after checking references, run uniqueness, chronological scheduled calls across midnight, matching origin day, no missing intermediate scheduled halt times, endpoint nulls and valid stop permissions. Each run carries report time and fetched time separately. Never replace newer reports with older or missing ones. Equal timestamp and identical content means no new evidence. Quarantine contradictions until newer evidence. Actuals take precedence and persist through sparse patches. Distinct confirmed cancellations/skips stick until explicit newer correction. Unknown actual timestamps or future movement beyond 60s clock tolerance get flagged and excluded. Do not turn omitted fields into assertions.

On permitted pilot use in-memory single-flight by provider/run/day, 60s min refetch, discard vendor data at session end or before 1h, whichever first. No dataset creation. The runtime supplies a shared quota reservation port if multiple workers. Count attempts including retries by minute, day and billing period. Use lower of documented, configured and returned limits with 20% headroom. Reserve all windows before I/O, fail closed. Prefer watched connection pairs over browsing. Time out at 2s, at most one jittered retry on transient 5xx with budget. Honour Retry-After, open circuit on quota until reset, 401/403 disable and log code. Three consecutive timeouts open for 5 min then one probe. Return last permitted snapshot with warning, then schedule only. Never silently switch to fictional data.
