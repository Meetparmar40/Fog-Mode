# Integration and demonstration

## Deadline plan

[Event and judging](https://www.wemakedevs.org/aws/winter) and [rules](https://www.wemakedevs.org/aws/winter/rules). Work starts within the event, Thu Dec 17 08:00 IST. Event says midnight Sunday Dec 20, 2026. Check live form cutoff immediately and target 20:00 IST Sunday or at least two hours before displayed cutoff, whichever earlier. Each teammate must be 18+, a university student in India, individually registered and checked in. Four registered eligible students, one team each, one submission. Verify university status on AWS Builder Center now, especially for interview eligibility. Keep genuine commit history within event dates. Public repository, licensed credits, original work, list every AI coding tool including Codex in writeup. Team retains rights. No unlicensed data.

Run npm ci --ignore-scripts and npm run check. Validate the two-leg journey against the shared incident, then rehearse it in SAM. Prioritise the core warning and backup service before recording. Reserve time for a signed-out check of the submission links.

## Canonical rehearsal (authored fiction only)

Use fictional codes ORG → W → X → Y → END, IST on 2026-12-20. Number 90001 departs ORG 09:00, W 09:50, X arrives 10:20 platform 2 and departs 10:22, Y arrives 10:50. 90002 X 10:55 platform 4 to END 12:40. 90003 X 11:12 to END 13:05, announced platform 4. Other nonterminal calls use two minutes dwell. Set seq 1..n, permissions true for relevant halts, synthetic and announced labels, no actual departure at X. Profile extra 0, reserve 5. Complete missing details with synthetic values. Refresh all active trains on every new frame except frame 3. For frames 0-5, use prediction basis for both future times. Use the new scheduled departure only on frames 6-7. No real timetable assertions.

|Frame / clock|Input and expected evidence|
|---|---|
|0 / 10:00|Fresh predicted 10:20, 10:55, no incident. +18 slack, conservative +10. Follow and show safe.|
|1 / 10:06|New inbound ETA 10:29. Both reports fresh, watch pending +9.|
|2 / 10:08|Both new, unchanged predictions. Warning once, next 11:12. Duplicate tick identical.|
|3 / 10:24|No newer reports since 10:08. Low evidence, stale warning, odds withheld. No assertion of a stop.|
|4 / 10:36|Fresh inbound 10:42, outbound still 10:55. −4, critical immediately. Later train still feasible.|
|5 / 10:38|Fresh inbound 10:42, outbound now 11:05. +6, no immediate all-clear.|
|6–7 / 10:40 and 10:44|Confirmed arrival 10:40, fresh outbound 11:20, +23. Conservative uses scheduled floor, so explicitly revise departure schedule to 11:20 by confirmed rescheduling in both frames. Two qualifying observations recover. Verify original recommendation is superseded.|

Each frame is a decision checkpoint. Run due ticks between frames using last observations when testing cadence. For isolated transition tests invoke evaluation directly. Additional variants include hold in 05, platform flip, outbound cancelled, no backup, unavailable fare, next-day start, 3-leg only and earlier/later exits. Do not mix fictional and observed data. Track test evidence by F id and frame.

## Tests and submission

Every PR runs clean install, build, format check, lint and tests. Add Node tests for positive and malformed payloads, domain edges and acceptance tables. Add black-box schema tests for every operation and persistence race, browser checks per 07. Before recording, measure latency environment and p95, notice counts, no-cloud mode and synthetic labels. No network dependency in normal tests. Treat failure to show actual AWS use, leaked secrets, double alerts, unlabelled simulations, false guarantees and broken fresh checkout as recording blockers.

Video target 2:40. Open with two legs and changing platforms (25s), advance stale reports and explain margin (30s), show SAM invoke, DynamoDB transition and duplicate suppression (40s), compare later train, price unknown and eligibility (30s), show new evidence and recovery (20s), finish with limitations and AWS summary (15s). Show local vs simulated clearly. Upload public or unlisted YouTube, verify signed out. Short writeup covers problem, implementation, AWS role, limitations, licences and AI tools. Submit once after team checks. No upload or submission authorised by this scaffold.

## Open risks

Check actual form, student eligibility, container support and account credit details. Check pilot terms, student grant, measured freshness, station walks and licensed calendar before live use. Benchmark graph caps and verify fare semantics. Test legibility and platform ambiguity. No historical corpus, live coverage, fares, accessibility routing, calibrated passenger odds, email receipt or production authentication assured. If live access is denied retain synthetic demo. If time is short show working P0 and label remaining scope.
