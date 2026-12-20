# Fog Mode

A Winter Hacks project for Indian Railways connections. When reports go quiet, show the time left to change, what is uncertain and the next service worth checking.

**Working local prototype.** The rail, planner, runtime and web modules run together on a simulated trip. Live RailCore data is opt-in, see [the runtime guide](src/runtime/README.md). The same trip runs on local AWS Lambda containers and DynamoDB Local, see [infra](infra/README.md). No credentials or passenger data are included.

## Quick start

You need Node 24.16 and npm 11.

~~~sh
git clone https://github.com/Meetparmar40/Fog-Mode.git
cd Fog-Mode
npm ci --ignore-scripts
npm run demo
~~~

Open http://127.0.0.1:5173, choose "Use the simulated trip", find the trains and follow the trip. Then press Enter in the terminal to move the clock. Trains and places are invented, and no key or account is needed.

The [private AWS sandbox](infra/README.md#private-aws-sandbox) also runs the interactive passenger app. With the AWS CLI signed in, run `npm run sandbox:open` and open http://127.0.0.1:5187/. It loads the current private S3 build and calls the signed sandbox API. The separate `npm run demo` workflow remains offline.

**[Full setup guide](docs/00-setup.md)**: Windows and macOS steps, the AWS demo, real trains with a RailCore key, tests and common problems.

For frontend-specific workflows, module boundaries, UI testing and accessibility checks, see the **[frontend setup and development guide](docs/11-frontend-setup.md)**.

Run `npm run check` before every push, and read the [repository guidance](AGENTS.md) before making changes. ESLint 9 is deprecated, so review tooling and advisories before any public deployment.

## Specification map

0. [Setup](docs/00-setup.md)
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
11. [Frontend setup and development](docs/11-frontend-setup.md)

Start with the fictional incident. Review licensing before using any real data. Record actual SAM execution for judging. Credit AI tools and dependencies in the writeup. The team controls publication and licensing.
