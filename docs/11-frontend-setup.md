# Frontend setup and development

This guide is for running, understanding and changing the Fog Mode web client. It describes the frontend that exists in this repository today, not every screen in the product design.

For the full local, AWS and optional live-data setup, start with [00-setup.md](./00-setup.md). The user-facing scope is in [01-product.md](./01-product.md), the frontend interaction rules and current delivery status are in [07-experience.md](./07-experience.md), and the operation and architecture boundary is in [03-system.md](./03-system.md).

## What is in the frontend now

Fog Mode is a React single-page application served by Vite. It helps a passenger enter two dated trains, inspect a transfer, follow the trip, and see an updated warning or possible next train. The page consumes the existing typed v1 operations; it does not calculate train risk or contact a railway provider itself.

Implemented screens and behavior:

- **Trip setup:** enter two train numbers and their origin dates, find the dated runs, choose where to board, change and alight, and review the transfer before following it.
- **Transfer assessment:** show the server's assessment, evidence time and transfer strip; preview extra walking time before following.
- **Following:** refresh the saved watch, show its current verdict and evidence, list alerts, inspect each train's stops, change extra walking time and alert preferences, or stop following.
- **Uncertainty and recovery guidance:** do not turn a silent or stale train into a reassuring answer; show a potential next train when the server provides one, with arrival-time comparison and a ticket-check reminder.
- **Responsive and keyboard behavior:** native form controls, visible focus, live status messages, a modal stop list and layouts tested at narrow and desktop widths.

The interface is intentionally smaller than the full F1–F9 scope. In particular, it does not yet provide station-based route discovery, fare comparison, three-train entry, probabilities, user-confirmed progress and aboard recovery, email delivery, or a full tabbed navigation model. See the “Delivered first version” and “Not built” sections of [07-experience.md](./07-experience.md) before treating a designed flow as an implemented one.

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

`npm run live` starts the local runtime and Vite together. It requires the separately configured, ignored `.env` file and a RailCore key. Every provider request can consume quota, and following a live trip continues to consume requests while it is monitored.

Do not put a provider key in a `VITE_*` variable, frontend source, browser storage, URL, screenshot or commit: Vite variables are delivered to browser code. Do not inspect or copy an existing `.env` to prepare a guide or example. Follow [00-setup.md](./00-setup.md) and [the runtime configuration guide](../src/runtime/README.md) to create and manage local configuration yourself. Use the synthetic demo for ordinary UI work and tests.

## How requests and state flow

```text
React screen
  -> src/web/api.ts and src/web/client.ts
  -> typed /v1 request through Vite's local proxy
  -> src/runtime orchestration
  -> rail source, planner, assessor and watch store
  -> schema-validated reply rendered by React
```

The client uses the public operations declared in [contracts/index.ts](../contracts/index.ts). `api.ts` derives input and reply types from those operation definitions, validates successful replies and turns typed `Problem` errors into passenger-facing messages. GET reads may be attempted once more after a network failure; writes are not blindly retried. A write command keeps its command ID so a user retry can be idempotent.

`App.tsx` restores the saved watch ID and polls it every 30 seconds in normal mode, or every 1.5 seconds in the simulated demo. It also checks again when the page becomes visible or connectivity returns. A late reply cannot replace a newer watch revision. If the connection drops, the last rendered view stays visible and the page marks it as offline; after 15 minutes without contact it withdraws a reassuring verdict.

The browser's local storage contains the watch ID and dismissed-notice ID, not a local copy of trip details. On reload, the client asks the runtime for the watch again. If storage is unavailable or cleared, the page still works but will not restore the trip. Stopping a watch clears these browser keys. The backend and provider have separate storage and retention behavior; see [03-system.md](./03-system.md) and [the runtime guide](../src/runtime/README.md).

## Frontend source map

|File|Responsibility|
|---|---|
|[src/web/main.tsx](../src/web/main.tsx)|Mounts the React application.|
|[src/web/App.tsx](../src/web/App.tsx)|Chooses setup or following view; restores and refreshes the active watch.|
|[src/web/Setup.tsx](../src/web/Setup.tsx)|Two-run form, run lookup, stop choices, plan preview and follow action.|
|[src/web/Following.tsx](../src/web/Following.tsx)|Verdict, evidence, alerts, profile edits, settings and stop action.|
|[src/web/Verdict.tsx](../src/web/Verdict.tsx)|Accessible verdict display, timeline strip and extra-walking-time control.|
|[src/web/Stops.tsx](../src/web/Stops.tsx)|Dialog with the selected train's ordered stop list and times.|
|[src/web/Settings.tsx](../src/web/Settings.tsx)|Minimum interrupting severity and quiet-hour controls.|
|[src/web/api.ts](../src/web/api.ts)|Typed transport, response validation, errors and user-readable explanations.|
|[src/web/client.ts](../src/web/client.ts)|Client instance, demo flag, browser persistence and idempotent command IDs.|
|[src/web/view.ts](../src/web/view.ts)|Pure presentation text and display helpers. Risk and plan decisions remain server-side.|
|[src/web/style.css](../src/web/style.css)|Responsive layout, palette, typography, focus and reduced-motion styles.|
|[src/web/vite.config.ts](../src/web/vite.config.ts)|Loopback-only Vite server, build output and `/v1` proxy.|
|[tests/web/](../tests/web)|Client, presentation, replay and browser tests.|

The frontend is a Vite application rooted in `src/web`; its build output is `dist/web`. The Vite development server only serves browser assets and forwards `/v1`. It is not a new server-side application and it must not import runtime, AWS, provider or planner internals.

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
|No train is found in the simulated trip|The sample train numbers are only present in the simulated dataset. Choose **Use the simulated trip** to fill the expected two trains and dates.|
|`npm run test:ui` cannot find Chrome|Install/use Chrome or set `FOG_CHROME` to its executable path. The browser suite is not part of `npm run check`.|
|A trip is not restored after reload|The watch is restored by ID from browser storage and the runtime. Check that the backend is still running and that local storage is enabled; otherwise enter the trip again.|

