# AWS, run locally

template.yaml describes the HTTP API, two Lambda functions, the DynamoDB table and a one-minute schedule that is off by default. It has been run locally with the SAM CLI and DynamoDB Local. This template is for local rehearsal. The deployed sandbox uses a separate template below.

You need Docker (or Colima) and the [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html). No AWS account. Step-by-step instructions are in [the setup guide](../docs/00-setup.md). The scripts pass fake credentials, hide your real AWS profile from every child process and refuse a cloud table address.

~~~sh
npm run demo:aws   # the page at http://127.0.0.1:5173, served by Lambda containers
npm run test:aws   # store races, then the whole incident through API and Watch functions
sam validate --lint -t infra/template.yaml
~~~

In demo:aws, Enter runs `sam local invoke WatchFunction` and moves the clock. `r` repeats the tick without moving it, which shows that no alert is sent twice. With Colima, set `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock`. The first run downloads about 2 GB of images.

Only the simulated trip runs here. Live data would need a managed key and a quota shared between functions. The API requires signed requests in the cloud, so a public page needs sign-in and per-owner checks before any deployment. See docs/08-aws.md.

## Private AWS sandbox

Use `fog-mode-sandbox` in `us-east-1` for the signed API and worker. The `fog-mode-sandbox-artifacts` stack in `assets.yaml` owns a private bucket for packages and the standalone preview. No public site, provider key or email subscription is needed.

### Interactive passenger app

Use Node 24, the locked dependencies and AWS CLI v2. Sign in with a short-lived developer profile that can describe the two stacks, read `passenger/index.html` from the artifacts bucket and invoke the six API routes. Set AWS_PROFILE consistently for the CLI and Node SDK. Run `npm run sandbox:open`, then open http://127.0.0.1:5187/ on the same computer. Stop the launcher with Ctrl+C. Restart it after updating the object.

Try simulated search from KPJ to MDV or enter the simulated 90001 and 90002 trip. The sandbox serves the same named fictional stations as the local demo. The schedule stays off outside a rehearsal, so the incident stays at its first observation. A follow writes a test record to DynamoDB. Stop following after the test.

For an approved update, `npm run build:passenger` bundles the current React app in simulated mode without reading .env files. Upload only `dist/passenger/index.html` as `passenger/index.html` with private, no-store caching to the artifacts bucket. Keep S3 public access blocked. Check that the API and worker use the same story source. The earlier captured replay below remains independent.

### View the rehearsal

With the AWS CLI signed in to the intended account, run `./infra/open-preview.ps1` from PowerShell. It opens a five-minute signed S3 link to the HTML object. Keep the link private. Offline, use `npm run build:sandbox` and open `dist/preview/index.html`. Both show saved fictional responses only. The browser does not mutate the deployed database.

The optional `preview.yaml` defines a separate private S3 origin behind CloudFront with a trusted viewer key group. The initial attempt rolled back because AWS requires account verification. The fallback uses the artifacts bucket directly. No distribution or viewer key is required for this fallback.

### Build and verify

From the repository root with Node 24 and npm 11, run the following commands.

~~~sh
npm ci --ignore-scripts
npm run check
npm run build:sandbox
sam validate --lint --template-file infra/sandbox.yaml
sam build --template-file infra/sandbox.yaml
~~~

The build bundles both handlers and the pinned DynamoDB SDK into `dist/cloud/cloud.js` before SAM copies it. Keep local test files in ignored `infra/local`. Stage the SAM output under the private bucket's `runtime/` prefix. The separately uploaded browser file is `preview/index.html` with content type text/html and cache control private, no-store. Never upload the whole build directory as a site.

For an approved sandbox change, review a CloudFormation change set in the intended account and region before execution. Check the table and Due index are active, TTL uses expiresAt, the two log groups retain three days, and the topic has zero subscriptions. Monitor billing separately. Removing the stack deletes the test table and logs.

Sign requests to the ApiUrl output for execute-api in us-east-1 using a short-lived developer identity with scoped invoke rights. Check all six v1 operations and verify unsigned calls fail. Use a new fictional watch and repeat the same command ID to check idempotency. Check duplicate worker invocations against the same frame. Following already evaluates that frame, so a repeat should process zero watches.

For a bounded rehearsal set both RehearsalStart and RehearsalEnd to UTC timestamps with milliseconds such as `2026-12-20T06:00:00.000Z`, with the end eight minutes later. Allow for deployment time. Verify the watch revision advances on a later frame and the inbox is durable. Restore both parameters to empty strings, verify the schedule is DISABLED and stop test watches using their latest revisions. Never enable real sends during rehearsal.

Before removing the artifacts stack, empty only its own reviewed test objects after retiring dependent functions. See [operations](../docs/08-aws.md).

### Sandbox evidence, 20 December 2026

- F1/F2/F4 signed station, run and plan requests succeeded. An unsigned station lookup returned 403 and a malformed plan returned 400. The fictional plan had 18 minutes spare.
- F6/F9 repeating the follow command returned the same watch. The scheduled worker advanced the watch to revision 3 with one inbox notice. Repeating the same tick processed zero additional watches and left the saved view unchanged. The stop edit succeeded. The rehearsal did not send an email.
- F7 the offline incident tests cover the later train. Edge replay checks passed at 360, 768 and 1280 CSS pixels, including keyboard advance, stale and critical frames, recovery, extra walking time and a text enlargement check. Screenshots are generated locally under `dist/preview-*.png`. This is not a full accessibility audit.
- The private HTML object returned 200 for a signed GET and 403 for anonymous access. CloudFront distribution creation was blocked by account verification. No public browser integration or live provider tests were performed.
- Build tools include esbuild 0.27.2 (MIT, previously transitive). The SDK client 3.1194.0 (Apache-2.0) is bundled for consistent runtime behavior. Zod 4.6.7 (MIT) replaces 4.3.6 following the production dependency audit. Codex assisted implementation and testing.
