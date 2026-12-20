# Fog Mode • product and acceptance ledger

19 December 2026 • India • event prototype •. A traveller needs to know whether there is still time to change trains, what the evidence is and which departure to check next. Optimise for that decision in winter disruption. Fog is the context, not a weather or safety forecast. Advice never constitutes permission to board.

## Delivery decisions

All F rows are confirmed product requirements. P0 is the minimum end-to-end recording, P1 completes the confirmed breadth on the supported corridor. Keep any unfinished P1 visible in the writeup. Data gates apply at either priority. The same flows run on explicitly fictional data until access is cleared. No assumption of nationwide routing, ticket sales, passenger accounts or continuous GPS. Initial release is a single passenger on a private device. A shared public service needs separate identity and isolation work.

The reference journeys below are acceptance tests. Read 02 for input rights, 03 for API flows, 04–06 for rules and failure tests, 07 for interaction.

|ID / priority|Passenger goal and input|Required result and acceptance probe|
|---|---|---|
|F1 P0|Meera has tickets and knows two numbers. Find stations by name/code, swap endpoints, choose boarding day and inspect a run.|Show exact code first, distinguish namesakes, include ordered calls, elapsed time, day offsets, platforms with basis, signed delay and report age. From a midnight boarding select yesterday's originating run. No report keeps the timetable. A pass cannot be selected.|
|F2 P0|Meera enters both legs herself or chooses a direct or one-change plan.|Validate ordered calls, same interchange, dates and train identities. Keep a tight existing change with warning. Show departures, arrivals, wait, required minutes and margin. Reject disconnected legs with the field to fix. Direct has no catch score.|
|F3 P1|Imran has no direct service and compares up to three changes, money and time.|On a graph reachable only via four runs return all three changes when requested, full elapsed time, each risk and fare coverage. Cheapest known first, missing price never zero. State search limits when empty or truncated.|
|F4 P0|Meera needs more walking time with luggage. Change extra minutes or boarding buffer.|Reassess every interchange with time ranges and reasons. A later inbound or longer walk alone cannot improve margin. Unknown platform costs more. Duplicate and stale reports cannot manufacture certainty.|
|F5 P1|Imran wants the probability of each connection.|For supported evidence return a labelled estimate with interval and support. Without calibration return a risk band and explicit unavailable reason. Exercise numerical path with synthetic examples only until validated. Never show made-up odds.|
|F6 P0|Meera follows her selected trip and wants a warning during patchy updates.|Save settings, refresh after reload, show warning once with next candidate or explicit absence. New evidence can reverse it. Stop ends processing. Tests cover every event in 06 including failure.|
|F7 P0|Meera may miss the next train.|Keep current plan visible. Find next feasible departure there, show new arrival, lost time and ticket check. If already departed, exclude. No implicit rebooking.|
|F8 P1|Imran is aboard and wants a faster or cheaper way home.|With confirmed progress, compare earlier and later halts, staying aboard and up to two further trains. Exclude passed and skipped calls. Rank known incremental estimates separately from unknowns. Require explicit adoption.|
|F9 P1|A passenger chooses how much interruption to allow.|Persist quiet hours, event choices and minimum severity. Inbox remains readable on email failure. Demonstrate simulated dispatch, retry, cancellation, stale data, recovery and trip end.|

## Added choices

* P0 differentiators are a deterministic incident replay, visible evidence clock and a “what changed” explanation. These require no live quota, make threshold behaviour testable and directly address judging. Personal minutes need a single control. Include a simple “how much later can I arrive?” deadline derived from departure minus required time.
* P1 differentiators are progress confirmation and a comparison against staying aboard. Adaptive polling saves scarce calls. Include a read-only last view in memory while disconnected. No persistent offline provider copy.
* Later only — multilingual text after usability tests, offline authorised schedules, expiring sharing links after identity controls, journey history by consent, accessible station paths after surveys, historical models with licensed outcomes. Defer chat, PNR, maps, weather synthesis and destination alarms. Extra dependencies do little to improve the central decision now.

## Quality gates for implementation

Measure 30 warm local runs on a documented laptop, 100 dated runs × 20 calls, ≤10 watches, synthetic data. p95 station results under 200 ms, plan under 2 s, inbox under 500 ms excluding provider fetch. Return partial coverage on budget. Target durable event by next successful tick plus 30 s after criteria met, visible within another 30 s foreground. No guaranteed lead time or email delivery. Simulate one missed tick, offline recovery and simultaneous updates. At 360 CSS px and 200% zoom preserve priority text and keyboard operation, meet WCAG 2.2 AA target. No raw keys, coordinates of passengers or ticket details in logs. Acceptance requires reproducible fixtures, local no-cloud tests and evidence of actual AWS tooling in video.
