# Frontend setup and development

This guide is for running, understanding and changing the Fog Mode web client. It describes the frontend that exists in this repository today, not every screen in the product design.

For the full local, AWS and optional live-data setup, start with [00-setup.md](./00-setup.md). The user-facing scope is in [01-product.md](./01-product.md), the frontend interaction rules and current delivery status are in [07-experience.md](./07-experience.md), and the operation and architecture boundary is in [03-system.md](./03-system.md).

## What is in the frontend now

Fog Mode is a React single-page application served by Vite. It helps a passenger enter two dated trains, inspect a transfer, follow the trip, and see an updated warning or possible next train. The page consumes the existing typed v1 operations; it does not calculate train risk or contact a railway provider itself.

Implemented screens and behavior:

- **Plan (default):** station-to-station route search (`GET /v1/stations`, `POST /v1/plan` mode `search`) with combobox autocomplete, swap endpoints, IST boarding day, max changes (0–2), sort, earliest/fewest badges, fare coverage (`Fare unknown` when null), coverage warnings, and expandable route details with extra walking and boarding reserve controls.
- **Enter my trains & Look up a train:** manual 1–3 train entry (`mode: 'manual'`) including direct trips and the simulated 90001 → 90002 incident, plus standalone run lookup (`GET /v1/run`).
- **Following:** transfer verdict, scale timeline strip, evidence and report ages, extra walking and boarding reserve edits, **Compare alternatives** (`mode: 'station'` and `mode: 'aboard'`), safe replacement preserving both watch IDs on stop failure, expandable journey/probability breakdown, stop list modal, and stop confirmation.
- **Inbox & alert settings:** date-grouped alert history with unread badge and delivery status, severity floor, quiet hours with critical bypass, per-kind alert toggles, and email opt-in status.
- **Responsive and keyboard behavior:** bottom tab bar on mobile, left rail at 768px+, 40/60 split at 1024px+, native form controls, visible focus, live status messages, and layouts tested at narrow and desktop widths.

Backend-gated limits are surfaced honestly in the UI rather than mocked: `discovery.ts` currently searches direct and one-change routes only, `mode: 'aboard'` returns a not-implemented warning, live RailCore search only checks direct trains plus up to two `FOG_INTERCHANGES` hubs, fare quotes are empty, catch probabilities return `null` with an unavailable reason, and email delivery requires a configured publisher. See [07-experience.md](./07-experience.md) for the full delivery summary.

## Prerequisites

- Git
- Node.js 24 (the repository setup currently documents 24.16)
- npm 11

Install dependencies from the repository root:

```sh
npm ci --ignore-scripts
```

Use the repository's existing lockfile and install command. Do not install a second copy of React, Vite or the API schemas for the frontend. `--ignore-scripts` is the project baseline; its dependencies do not need install lifecycle scripts.

## Choose how to run it

### Recommended: the offline simulated trip

```sh
npm run demo
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173), choose **Use the simulated trip**, then **Find these trains** and **Follow this trip**. Trains and stations in this experience are fictional. No account, key, AWS service or external railway request is needed.

The browser uses the actual runtime, planner, assessor and alert engine against a scripted source and clock. After the trip is followed, press Enter in the terminal to advance the incident one frame. The terminal prints the replay time. Press `q` then Enter to stop and clean up the local servers. For hands-free playback, use:

```sh
npm run demo -- --auto 12
```

The number is seconds between replay frames. Restart `npm run demo` to reset the scenario. This command is the best way to check a UI change against changing evidence rather than just a static page.

### Vite alone, against a backend you started separately

```sh
npm run web
```

This serves the frontend on `127.0.0.1:5173`. It proxies `/v1` requests to `127.0.0.1:3000` by default; it does **not** start a backend or seed a trip. If the API is listening on another local port, set `FOG_PORT` before starting Vite, for example:

```sh
FOG_PORT=3010 npm run web
```

On PowerShell, set the environment variable with `$env:FOG_PORT = '3010'` in that terminal before running `npm run web`. The backend must use the same port. For a ready-to-use backend and frontend together, use `npm run demo` instead.

### Optional: live RailCore data

`npm run live` starts the local runtime (port `3000`) and Vite (port `5173`) together. It requires the separately configured, ignored `.env` file and a RailCore key. Follow these steps carefully:

1. Stop any running `npm run demo` server first (`q` then Enter in that terminal) so port `5173` is free.
2. Copy `.env.example` to `.env` if you have not already, and configure `FOG_SOURCE=railcore`, `FOG_RAILCORE_KEY`, and `FOG_MAX_PROVIDER_CALLS` (integer `1–400`, rolling 31-day cap across all calls on this machine). Optionally set `FOG_INTERCHANGES` (up to two station codes, comma-separated) to let live route search check 1-change hub connections in addition to direct trains.
3. Run:

```sh
npm run live
```

4. Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Every station search, route search, train lookup, and followed-trip refresh can consume quota. The local ledger is stored in `src/runtime/.local/provider-budget.sqlite` (git-ignored, integer timestamps only — no keys or raw data). When the rolling cap is reached, the backend returns `HTTP 429 LIMIT` and the UI displays the retry window in minutes, hours, or days.

> **Security:** Do not put a provider key in a `VITE_*` variable, frontend source, browser storage, URL, screenshot or commit: Vite variables are delivered to browser code. Do not inspect or copy an existing `.env` to prepare a guide or example. Follow [00-setup.md](./00-setup.md) and [the runtime configuration guide](../src/runtime/README.md) to create and manage local configuration yourself. Use the synthetic demo for ordinary UI work and tests.

### Switching between Demo and Live

|Mode|Command|Stations available|Uses quota?|
|---|---|---|---|
|Simulated demo|`npm run demo` (or `-- --auto 12`)|`SNW`, `BKR`, `KPJ`, `TLN`, `MDV` on `2026-12-20` only|No|
|Live RailCore|`npm run live`|Real Indian Railways stations via RailCore|Yes|

In demo mode, typing real station names such as `pune` returns no matches because `"source": "synthetic"` only contains the 5 fictional stations. At demo frame 0 (`10:00`), train `90001` has already departed `SNW` (`09:00`), so use **Try simulated search (KPJ → MDV)** for station discovery or **Enter my trains → Use the simulated trip** for the full `90001 → 90002` delay incident.

## How requests and state flow

```text
React screen (Plan / Following / Inbox)
  -> src/web/api.ts and src/web/client.ts
  -> typed /v1 request through Vite's local proxy
  -> src/runtime orchestration
  -> rail source, planner, assessor and watch store
  -> schema-validated reply rendered by React
```

The client uses the public operations declared in [contracts/index.ts](../contracts/index.ts). `api.ts` derives input and reply types from those operation definitions, validates successful replies and turns typed `Problem` errors into passenger-facing messages (including formatting long `429 LIMIT` retry windows in minutes, hours, or days). GET reads may be attempted once more after a network failure; writes are not blindly retried. A write command keeps its command ID so a user retry can be idempotent.

`App.tsx` restores the saved watch ID and polls it every 30 seconds in normal mode, or every 1.5 seconds in the simulated demo. It also checks again when the page becomes visible or connectivity returns. A late reply cannot replace a newer watch revision. If the connection drops, the last rendered view stays visible and the page marks it as offline; after 15 minutes without contact it withdraws a reassuring verdict. When replacing an active watch, the client creates the new watch first and then stops the old one, keeping both IDs visible with a retry action if stopping the old watch fails.

The browser's local storage contains only the opaque watch ID and last-seen alert ID, not a local copy of trip details. On reload, the client asks the runtime for the watch again. If storage is unavailable or cleared, the page still works but will not restore the trip. Stopping a watch clears these browser keys. The backend and provider have separate storage and retention behavior; see [03-system.md](./03-system.md) and [the runtime guide](../src/runtime/README.md).

## Frontend source map

|File|Responsibility|
|---|---|
|[src/web/main.tsx](../src/web/main.tsx)|Mounts the React application.|
|[src/web/App.tsx](../src/web/App.tsx)|Persistent top strip, responsive Plan / Following / Inbox nav, watch restoration, polling, and safe replacement flow.|
|[src/web/Plan.tsx](../src/web/Plan.tsx)|Default MakeMyTrip-style hero search card, entry tabs, server-sorted pills, filter chips, results layout, and buffer controls.|
|[src/web/StationPicker.tsx](../src/web/StationPicker.tsx)|Labelled station combobox using `GET /v1/stations` (250 ms debounce, abort on new input, keyboard navigation).|
|[src/web/RouteCard.tsx](../src/web/RouteCard.tsx)|Horizontal flight/train-style itinerary card with duration/layover track, risk-colored stop dots, fare status, and actions.|
|[src/web/RouteDetail.tsx](../src/web/RouteDetail.tsx)|Expandable leg-by-leg and change-by-change breakdown, scheduled vs expected/actual times, platform basis, report ages, reasons, and F5 probability/unavailable note.|
|[src/web/Setup.tsx](../src/web/Setup.tsx)|Manual 1–3 train entry (`mode: 'manual'`), stop selectors, direct trip support, preview, and follow action.|
|[src/web/RunLookup.tsx](../src/web/RunLookup.tsx)|Standalone F1 train lookup (`GET /v1/run`) with full call table and unselectable pass/skipped stops.|
|[src/web/Following.tsx](../src/web/Following.tsx)|Verdict, evidence, alerts, extra-walking and boarding-reserve edits, recovery toggle, settings, and stop confirmation.|
|[src/web/RecoveryPanel.tsx](../src/web/RecoveryPanel.tsx)|F7/F8 Compare alternatives panel (`mode: 'station'` and honest `mode: 'aboard'` limit display) with pinned baseline.|
|[src/web/Inbox.tsx](../src/web/Inbox.tsx)|Date-grouped alert history with unread badge count, severity icon+label, delivery status, and historical alert jump.|
|[src/web/Verdict.tsx](../src/web/Verdict.tsx)|Accessible verdict display, scale timeline strip, and extra-walking / boarding-reserve steppers.|
|[src/web/Stops.tsx](../src/web/Stops.tsx)|Dialog with the selected train's ordered stop list and times.|
|[src/web/Settings.tsx](../src/web/Settings.tsx)|Severity floor, quiet hours, critical bypass, per-kind alert toggles, and email opt-in status.|
|[src/web/api.ts](../src/web/api.ts)|Typed transport, response validation, errors, and human-readable explanations (including minute/hour/day `LIMIT` windows).|
|[src/web/client.ts](../src/web/client.ts)|Client instance, demo flag, browser persistence, and idempotent command IDs.|
|[src/web/view.ts](../src/web/view.ts)|Pure presentation text and display helpers (`itineraryCard`, `sortMeta`, fares, probabilities, inbox grouping, IST parsing).|
|[src/web/style.css](../src/web/style.css)|Responsive layout, MakeMyTrip-style hero/cards, WCAG contrast palette, 44 px targets, focus rings, and reduced-motion styles.|
|[src/web/vite.config.ts](../src/web/vite.config.ts)|Loopback-only Vite server, build output, and `/v1` proxy.|
|[tests/web/](../tests/web)|Client, presentation, replay, and headless Chrome browser tests.|

The frontend is a Vite application rooted in `src/web`; its build output is `dist/web`. The Vite development server only serves browser assets and forwards `/v1`. It is not a new server-side application and it must not import runtime, AWS, provider or planner internals.

## Current backend gaps surfaced by the UI

The frontend renders backend responses honestly and does not mock missing server capabilities:

|Feature|Current backend status|UI behavior|
|---|---|---|
|2-change (3-train) route search (F3)|`src/planner/discovery.ts` implements direct and 1-change only|Shows `Partial coverage` badge and the backend warning|
|Live multi-change coverage|`src/runtime/coverage.ts` checks direct + up to 2 `FOG_INTERCHANGES` hubs on the requested day|Shows backend coverage warnings|
|On-board recovery (`mode: 'aboard'`, F8)|`src/planner/index.ts` returns baseline only with a not-implemented warning|Displays the warning and keeps the current plan pinned|
|Fares / quotes (F3)|`coverage.ts` returns `quotes: []`; fixtures have no quotes|Shows `Fare unknown` (never `₹0`)|
|Calibrated catch probabilities (F5)|`src/rail/assess.ts` returns `probability: null` with `probabilityNote`|Shows `Unavailable — <probabilityNote>`|
|Email delivery (F9)|Requires a configured `publish` adapter (SNS/test sink)|Shows `In-app only` (`disabled`) or actual delivery status|

## Making a frontend change

1. **Check the requirement and current behavior.** Use the F ledger in [01-product.md](./01-product.md) and the implementation status in [07-experience.md](./07-experience.md). Read [04-routing.md](./04-routing.md), [05-risk.md](./05-risk.md) or [06-alerts.md](./06-alerts.md) when a change touches those domain decisions.
2. **Keep the contract authoritative.** Use the existing operation and Zod-derived types from `contracts/index.ts`; do not recreate wire payloads in the browser. A public contract change is a coordinated producer-and-consumer change and needs the decision, schema tests and rollout work described in [03-system.md](./03-system.md).
3. **Keep presentation separate from policy.** Screens can format server results and show uncertainty, but must not calculate risk, infer eligibility, hide unknown prices, or make localised time-string comparisons. Pure copy and view transformations belong in `view.ts`; request behavior belongs in the client/API layer.
4. **Preserve the module boundary.** The client calls typed v1 operations and imports public contract definitions only. It must not import sibling internals, compose runtime modules, access a railway provider, or add a server to the browser.
5. **Follow repository conventions.** Strict TypeScript ESM, explicit relative `.ts` imports, type-only imports, no `any`, no enums or parameter properties, two spaces, single quotes and no statement terminators. React components use `.tsx`. Keep dependency additions in the single root manifest and lockfile, after reviewing alternatives, licensing, install impact and runtime/security effects.
6. **Test both the behavior and the layout.** Use a deterministic replay or typed test doubles. Include relevant empty, stale, offline, malformed, duplicate or missing-data behavior. Do not report a browser or AWS test as run unless that command actually ran.
7. **Update docs when behavior ships.** Keep the implemented-scope summary in [07-experience.md](./07-experience.md) and any directly affected domain specification consistent with the delivered behavior.

## Validation commands

Run the smallest applicable check while iterating, then the repository check before handoff:

|Command|What it verifies|
|---|---|
|`npm run build`|Strict TypeScript compilation of contracts, source and tests.|
|`npm run format:check`|ESLint formatting rules and whitespace.|
|`npm test`|Offline Node tests, including contract, API-client and pure view tests.|
|`npm run check`|Build, format check and all offline Node tests. This is the required baseline before handoff.|
|`npm run web:build`|Vite production build into `dist/web`; it does not build or deploy a backend.|
|`npm run test:ui`|Headless Chrome browser suite against a real local simulated runtime. Chrome is required; set `FOG_CHROME` to its executable path if it is not found automatically.|

`npm test` intentionally does not run the browser suite. `npm run test:ui` builds and serves an isolated page and scripted backend itself, so do not start `npm run demo` at the same time. It checks the incident flow, alert dismissal/reload, walking-time preview and save, quiet hours, errors, offline recovery, stop flow, keyboard interaction, layout, contrast, target sizes, text enlargement and reduced motion. To save screenshots during this browser suite, set `FOG_SHOTS` to a directory. Treat screenshots as test outputs and do not commit them unless they are specifically requested.

For AWS-container testing use [the AWS setup in 00-setup.md](./00-setup.md) and `npm run test:aws`. It is separate from frontend validation and is not required for ordinary UI work.

## Accessibility and content checks

- Keep all fields labelled and errors associated with the relevant control. Put keyboard focus on the first invalid field when a form cannot proceed.
- Keep keyboard focus visible, restore focus after closing the stop dialog, and use status announcements sparingly. Critical alert banners may use `role="alert"`; ordinary updates should not interrupt.
- Do not convey severity by color alone. Keep text and icon labels, minimum 44px targets, readable contrast and a usable layout at narrow widths and enlarged text.
- Respect reduced-motion preferences. Do not hide critical evidence or controls behind hover-only behavior.
- Keep time formatting in the view helpers and based on parsed instants in IST. Show the date when a time crosses midnight.
- Label simulated data clearly. A stale feed is uncertainty, not evidence that a train is on time. A suggested next train is not permission to board or confirmation that a ticket is valid.

The automated browser suite provides useful layout and interaction coverage, but it does not substitute for manual screen-reader testing, user research, or a complete WCAG conformance audit.

## Troubleshooting

|Symptom|Likely cause and action|
|---|---|
|`npm ci` rejects the Node version|Use Node 24 and npm 11; this repository's setup documentation calls for Node 24.16.|
|Page loads but says it cannot reach Fog Mode|The frontend is running without a backend, or the `/v1` proxy points at the wrong port. Prefer `npm run demo`, or start the backend and set `FOG_PORT` consistently.|
|`Port 5173 is already in use`|Another Vite/demo process owns the fixed UI port. Stop that process before starting another frontend command.|
|`EADDRINUSE` on port 3000|Another local backend owns the default API port. Stop it or configure a different `FOG_PORT` for both the backend and Vite proxy.|
|The demo's replay clock does not advance|Keep the `npm run demo` terminal open and press Enter there. Restart the command to reset the replay.|
|No train is found in the simulated trip|The sample train numbers are only present in the simulated dataset. Choose **Enter my trains → Use the simulated trip** to fill the expected two trains and dates.|
|Real stations like `pune` return no matches|You are running `npm run demo` (`source: "synthetic"`), which only contains `SNW`, `BKR`, `KPJ`, `TLN`, and `MDV`. Stop the demo (`q` + Enter) and run `npm run live`.|
|"Railway lookups are used up for now. Try again in X days."|The local rolling 31-day cap in `FOG_MAX_PROVIDER_CALLS` was reached (tracked in `src/runtime/.local/provider-budget.sqlite`). If your RailCore plan permits more calls, raise `FOG_MAX_PROVIDER_CALLS` (up to `400`) in `.env` and restart `npm run live`.|
|`npm run test:ui` cannot find Chrome|Install/use Chrome or set `FOG_CHROME` to its executable path. The browser suite is not part of `npm run check`.|
|A trip is not restored after reload|The watch is restored by ID from browser storage and the runtime. Check that the backend is still running and that local storage is enabled; otherwise enter the trip again.|

