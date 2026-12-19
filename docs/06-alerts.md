# Watch lifecycle (F6, F7, F9)

A traveller following a selected journey needs an actionable warning before the last practical change. Each successful tick consumes a Watch, consistent World, manual baseline and the planner's next option. It produces versioned subject state and zero or more Notices. Advisory only. No alert proves a passenger missed or boarded a train.

~~~mermaid
sequenceDiagram
  participant T as Scheduler or replay
  participant D as Worker
  participant DB as DynamoDB
  participant P as Source and planner
  participant N as SNS or test sink
  T->>D: Tick now
  D->>DB: Query overdue and claim
  D->>P: Load pair and recompute
  P-->>D: Bands, evidence, next departure
  D->>DB: Atomic revision + transitions + inbox
  D->>DB: Claim due sends and check still active
  D->>N: Publish minimal opt-in summary
  N-->>D: Accepted or error
  D->>DB: Save outcome or next attempt
~~~

## Time and state

Follow now, evaluate immediately, then schedule earliest of reminder, due retry (separate SEND), upcoming event, expiry or adaptive refresh. One shared tick/minute in real operation. More than 2h before departure check at T−120 or sooner for reminder. Otherwise every 15 min, 5 min within 60 min of next monitored departure/arrival, 1 min within 20 min or while elevated. Monitor both sides of next change, later changes from snapshot until relevant. Cache/coalesce identical run IDs. Two runs every minute consume 120 calls/hour, exceeding RailCore free daily cap. For replay use one forced due check per scripted frame with normal evidence deduplication. Default replay. In pilot conserve quota by checking every 5 min near change if necessary and reporting actual cadence. Reevaluate aging on every due tick even without new reports.

Lifecycle active → stopped by user or complete at verified destination arrival. At scheduled end +6h without usable continuation close as expired with monitoring-ended notice, never claim arrival. Maximum 7 days. No repetition after terminal. Keep latest 30 notices. Watch.view is recomputed on read, never advance streaks on reads. Historical notice actions use saved title and action text even if a referenced alternative run is absent from the latest view. A past transfer with departure and ambiguous outcome requests confirmation once, suppress predictive repeats for that change. Stop or follow remaining legs to resume after uncertain boarding. No stop implies no automatic journey changes.

Per subject (run/call or adjacent leg IDs) persist stable band, pending band, count, firstSeen, last evidence fingerprint (pair of report instants and event facts), last notified delay/platform/option, occurrence counter, lastNoticeAt per kind, lastFresh, resolved flag. Tick retries and old reports cannot advance streaks. New qualifying evidence means monotonic timestamps, at least one strictly newer, ≥60s since prior qualifying observation. Contradiction resets pending. Time-based stale/reminder thresholds cross once even without reports. On follow initialise comparison fields, check hard events and near-deadline conditions immediately.

|Kind|Trigger and default severity|
|---|---|
|reminder|Once crossing 60 min before first boarding while still future. Info, include date and check status.|
|delay|Fresh effective delay ≥15 min and ≥10 worse than last notified or first qualifying. Warning. Compare arrival at change or departure at boarding.|
|risk|Watch on two qualifying observations within 90 min of transfer. Warning. High on two within 120 min. Critical. Persist pending until window, require current fresh evidence.|
|risk urgent exception|Immediate critical on fresh negative slack with ≤20 min to departure, or warning if possible hold/unknown and deadline within 15 min or past while departure unconfirmed and still relevant. Say “may be tight, verify now”.|
|missed|Hard missed timing (05) immediately critical, show next train or no verified option. Phrase as service facts.|
|cancelled / diverted|Confirmed run cancellation or removed stop immediate critical. Unresolved diversion warning, suppress confident routing.|
|platform|New announced platform differing from prior announced or expected within 60 min immediate warning, critical within 10. Provisional changes update screen only. Verify boards.|
|stale|Running or due within 30 min, report crosses >15 min or no report for 15 min of monitoring in that window. Warning once per outage. Never interpret as on time.|
|recovered|Two fresh observations ≥3 min apart with slack ≥20 and conservative ≥10 after elevated band, or two fresh reports after outage without risk. Info with current margin.|
|alternative|During elevated state, a different feasible next service appears or improves destination arrival ≥10 min vs last suggestion. Info, with ticket caveat.|
|ended|Once on complete/expired, info in inbox only.|

Always recompute alternatives on risk, missed, diversion and cancellation. For disrupted inbound with no feasible exit, direct user to replan with confirmed station. Group same-tick causes per subject, highest severity wins then cancellation, diversion, missed, platform, risk, stale, delay, recovered, alternative, reminder, ended. Preserve secondary reasons and combined next suggestion. Same kind/subject cooldown 20 min and unchanged facts never repeat. Bypass for escalation, different confirmed platform, hard exception or new outage after recovery. Unknown cannot clear risk. A lower band needs two fresh samples spanning ≥3 min, high exits only at ≥5 slack, watch exits via recovery threshold. While pending show current evidence and last warning separately.

## Preferences and delivery

Mandatory in-app history for all generated events. Preferences govern interruption and optional email only. Default warning+, all kinds, no quiet period, email off. In IST quiet interval [start,end) including midnight wrap suppress all interruptions except explicitly enabled critical bypass. Equal hours disable quiet time. Muted kinds and severity floor still apply. No delayed burst. Foreground client polls every 30s, dedupes event IDs, shows one accessible banner with inbox link for eligible new notices. Background delivery without opt-in email unavailable.

Stable ID = watchId/subject/kind/occurrence. Store notice with generatedAt, severity, facts, optional next, evidence age and interruption eligibility. The runtime renders plain-language title and action, the client escapes text. Transaction is the source of truth (03). Email disabled unless single confirmed test subscriber in isolated stack and explicit consent. No shared passenger topic. Body contains severity and instruction to reopen, no trip details. Local sink simulates delivery. Recheck stop, latest preferences, superseded risk and deadline before publish. Retry transient publish failures after 1, 3, 9 min with jitter up to 20s, then failed. Permanent failures fail immediately. Drop superseded or >15 min old sends. Record accepted only on SNS acknowledgement. Downstream receipt unknown. Crash after publish may duplicate. In-flight sends cannot be recalled. Inbox survives failure.

## Verification

Fake clock tests for each row including disabled preference, midnight, watch/high oscillation, same payload twice, recovery thresholds, quiet bypass, hard override, no next, missed tick, out-of-order, concurrent edits, lease expiry, publish crash and retry exhaustion. Assert exact notice count, IDs, severity, evidence age and candidate change. Replay with same initial state must yield same transitions. Redact logs to opaque event ids, duration and codes.
