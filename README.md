# Fog Mode

A Winter Hacks project for Indian Railways connections. When reports go quiet, show the time left to change, what is uncertain and the next service worth checking.

**Planning baseline.** Only specifications, v1 contracts, tooling and contract tests exist. No app, credentials, live calls, AWS stack or passenger data. The committed development path requires no AWS account.

## Start

Use Node 24.16 and npm 11 from the project root. On Windows use npm.cmd if script execution is restricted.

~~~sh
npm ci --ignore-scripts
npm run check
~~~

The baseline was checked against the available offline npm cache on Windows. ESLint 9 is deprecated. Review supported tooling and dependency advisories online before any public deployment. The install skips dependency lifecycle scripts. The baseline needs none. No environment file required. npm run build compiles contracts and tests to dist. npm run lint checks boundaries and style, npm run format applies ESLint fixes, npm run format:check checks style and whitespace, npm test runs Node contract tests. npm run dev starts type checking in watch mode. No web server yet. The SPA and AWS builds enter the workflow after adding the first entry points. Keep local settings out of Git.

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

Start with the fictional incident. Review licensing before using any real data. Record actual SAM execution for judging. Credit AI tools and dependencies in the writeup. The team controls publication and licensing.
