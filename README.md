# Fog Mode

A Winter Hacks project for Indian Railways connections. When reports go quiet, show the time left to change, what is uncertain and the next service worth checking.

**Working local prototype.** The rail, planner, runtime and web modules run together on a simulated trip. Live RailCore data is opt-in, see [the runtime guide](src/runtime/README.md). The same trip runs on local AWS Lambda containers and DynamoDB Local, see [infra](infra/README.md). Nothing is deployed, and no credentials or passenger data are included.

## See it

~~~sh
npm ci --ignore-scripts
npm run demo
~~~

Open http://127.0.0.1:5173, choose "Use the simulated trip", then press Enter in the terminal to move the clock. `npm run demo -- --auto 12` moves it every 12 seconds. Nothing leaves your computer. Trains and places are invented.

For real trains, copy .env.example to .env, set FOG_SOURCE=railcore, FOG_RAILCORE_KEY and FOG_MAX_PROVIDER_CALLS, then run `npm run live`. Planning and following one trip used 8 calls in our check, and the backend spends more while it monitors. It stops at the cap.

## Start

Use Node 24.16 and npm 11 from the project root. On Windows use npm.cmd if script execution is restricted.

~~~sh
npm ci --ignore-scripts
npm run check
~~~

The baseline was checked against the available offline npm cache on Windows. ESLint 9 is deprecated. Review supported tooling and dependency advisories online before any public deployment. The install skips dependency lifecycle scripts. The baseline needs none. No environment file required. npm run build compiles contracts and tests to dist. npm run lint checks boundaries and style, npm run format applies ESLint fixes, npm run format:check checks style and whitespace, npm test runs Node contract tests. npm run dev starts type checking in watch mode. npm run web serves the page on port 5173 against a backend on FOG_PORT (default 3000), and npm run web:build writes it to dist/web. npm run test:ui uses the page in an installed Chrome, set FOG_CHROME if it is somewhere unusual. npm run test:aws and npm run demo:aws need Docker and the SAM CLI. Keep local settings out of Git.

Read the [repository guidance](AGENTS.md) before making changes.

## Specification map

1. [Product scope, personas and acceptance ledger](docs/01-product.md)
2. [Rules, data sources, licensing and experiment](docs/02-evidence.md)
3. [System, protocol, persistence and failure handling](docs/03-system.md) and [authoritative schemas](contracts/index.ts)
4. [Routing, price, eligibility and recovery](docs/04-routing.md)
5. [Prediction, movement and evaluation](docs/05-risk.md)
6. [Notifications and delivery](docs/06-alerts.md)
7. [Interaction, wireframes and accessibility](docs/07-experience.md)
8. [Local AWS demonstration, cost and optional deployment](docs/08-aws.md)
9. [Testing, integration, demo script and unresolved issues](docs/09-delivery.md)
10. [Submission draft and recording plan](docs/10-submission.md)

Start with the fictional incident. Review licensing before using any real data. Record actual SAM execution for judging. Credit AI tools and dependencies in the writeup. The team controls publication and licensing.
