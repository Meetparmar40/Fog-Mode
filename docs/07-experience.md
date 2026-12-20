# Passenger experience

Mobile-first responsive web, English, one active watch on this device. People on a moving train should see the next decision before route detail. F1–F9 link to 01. Use the typed HTTP operations in 03. No derived risk, sorting or local polling of providers.

## Delivered first version

src/web covers F2, F4, F6 and F7, the quiet hours and severity part of F9, and F1 as a stop list. Two screens, no tabs: enter two trains, then follow the trip. The change is drawn to scale as walk, reserve and spare time, runs past the departure line when short, and turns to fog when reports stop. All wording lives in src/web/view.ts and is tested against the real engine in tests/web.

* A margin is never shown while the band is unknown. At 10:24 in the incident the engine falls back to the timetable and its margin rises from 9 to 14, which would look like good news.
* A risk alert stands until the server sends recovered for the same change. Until then a better number reads "not settled" or "checking again".
* The all-clear never repeats a backup, although the notice still carries one.
* After 15 minutes without contact, or when the server marks a saved trip stale, a reassuring headline is withdrawn.
* Live /v1/run replies mark every stop as unverified, so stop choices fall back to timetabled halts and the planner decides.
* While the answer is unknown, the page shows what the last two trains lost on the same stretch. It is labelled a clue and never changes a number.
* src/runtime/replay.ts renames the fictional stations and moves the backup to 11:40, arriving 13:33. The canonical incident in 09 is unchanged.

Not built: route search, probabilities, changing plans on board, email, per-kind alert choices and three-train entry. The rest of this page remains the full design.

## Flows and layout

Persistent top strip Fog Mode, DEMO / source, last checked, connection indicator. Bottom tabs Plan, Following, Inbox with unread count. Settings via Following. Separate “Enter my trains” from discovery. A route drawer can occupy desktop right column. Browser back restores search, filters, selection and focus. On replacement preserve both watch ids until the old one stops. Keep opaque watch id and last seen event locally, trip details in memory only. Restore via watch on reload. Clear id after stop with confirmation.

~~~text
PLAN                         FOLLOWING • DEMO        RECOVER
[From name / code ]          Change at X             [Keep current] 12:40
       ⇅ Swap                8 min left after walk   +8 min margin • watch
[To name / code   ]          Allow 17 min [Edit]     Sort [Arrival ▾]
[Boarding day IST ]          Arr 10:20 → Dep 10:45   ───────────────────
[Find routes]                P2 → P4 • check board   Change earlier at W
[Enter my trains]            Last report 3 min ago   12:20 • 20 min sooner
                             [Compare alternatives]  Fare unknown
09:00 → 12:40 • 1 change     [Stops] [Alert settings] Check new ticket
A ─── X · 25m ─── B          ─────────────────────   [Inspect] [Follow]
Watch • +8 min               Next option C 11:12
[Details] [Follow]           Ticket check needed
~~~

* Plan form uses labelled comboboxes, 250ms debounce, abort old request, code plus name, date with explicit local day, sort arrival/cost/reliability, max changes 0–2. Keep manual mode with two editable number + originating date fields and call selectors populated by run. Default leg two starts at leg one exit. Add third or remove to one. Show next-day date before submit and distinguish origin date from boarding. Run lookup also accessible alone from Plan. Reject duplicate endpoints inline, focus first error.
* Option list shows first/last times, date +1/+2, elapsed, count, worst risk, known fare coverage, truncation and warnings. Detail uses vertical ordered list Leg → Change → Leg, expand all calls with scheduled beside expected/actual and signed minutes, crossed-out cancelled stops still labelled. Never select pass. Each change shows wait, base walk, extra, reserve, slack, deadline, platform basis, reason, both report ages, source and stress range. Round display times to clock minute IST with dates across midnight. Label simulated intervals prominently. Null probability says why. Use “No changes” on direct. Allow extra minutes and boarding reserve edits before following.
* Following leads with next change, warning, latest evidence and candidate. Secondary actions adjust policy/preferences, open run, confirm progress or stop. Explicitly choose current leg and last passed call, or “I am at station” plus ready time. Recovery pins original, shows proposed exit, time delta, additional fare, boarding and ticket warnings before confirmation. Confirm replacement, show both ids if stop fails and retry. No booking button. Inbox groups by trip and date with severity, generated time, cause, next action and channel status. Open old alerts into current view with historical timestamp.
* Loading skeleton preserves last known facts and announces refresh once. No stations suggests checking spelling, unsupported date suggests changing day, no path shows coverage limits and wider constraints, no watch links to manual entry. Invalid input persists. 409 reload before retry. Offline freeze last view with observed time and disable mutations. Stale banner “Last report 18 min ago. Check station displays.” Reconnect refresh once. 429 show retry time, 503 show unavailable, no silent switch. No forecast rendered as actual.

## Visual system and tests

Use system sans, tabular times, 16/24 body, 14/20 metadata, 24/30 heading and 32/38 decision. Paper #F7FAFC, white surfaces, ink #102438, link #1248A0, safe #116044, warning #784500, critical #A21D32 on white. Label plus icon plus text for severity. 4px scale, 16px gutters, 12px radius, visible 3px focus ring. At 768px use rail navigation plus content, at 1024px list and detail 40/60 with 1200px max. Never hide critical evidence behind hover. Minimum 44px targets. Native controls, named regions, arrow/escape support, focus restoration, polite status updates, assertive only for new critical alerts, reduced motion. Verify contrast and reflow against [WCAG 2.2](https://www.w3.org/TR/WCAG22/). Test at 360, 768 and 1280, text zoom, keyboard and screen reader. With mocked api messages exercise every empty/error state, stale reversal, midnight date, unknown fare and stopped watch. User test task — identify how long is left, why and which ticket needs checking in 10 seconds.
