# AWS, run locally

template.yaml describes the HTTP API, two Lambda functions, the DynamoDB table and a one-minute schedule that is off by default. It has been run locally with the SAM CLI and DynamoDB Local. **Nothing has been deployed.**

You need Docker (or Colima) and the [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html). No AWS account. Step-by-step instructions are in [the setup guide](../docs/00-setup.md). The scripts pass fake credentials, hide your real AWS profile from every child process and refuse a cloud table address.

~~~sh
npm run demo:aws   # the page at http://127.0.0.1:5173, served by Lambda containers
npm run test:aws   # store races, then the whole incident through API and Watch functions
sam validate --lint -t infra/template.yaml
~~~

In demo:aws, Enter runs `sam local invoke WatchFunction` and moves the clock. `r` repeats the tick without moving it, which shows that no alert is sent twice. With Colima, set `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock`. The first run downloads about 2 GB of images.

Only the simulated trip runs here. Live data would need a managed key and a quota shared between functions. The API requires signed requests in the cloud, so a public page needs sign-in and per-owner checks before any deployment. See docs/08-aws.md.
