# Set up and run Fog Mode

Pick what you need. Each option builds on the first section.

|I want to|Command|Also needs|Key or account|
|---|---|---|---|
|See the simulated trip|`npm run demo`|Nothing|None|
|Show it on AWS, for the video|`npm run demo:aws`|Docker, SAM CLI|None|
|Follow real trains|`npm run live`|A `.env` file|RailCore key|
|Check my changes|`npm run check`|Nothing|None|

## 1. Install once

You need Git, Node 24.16 and npm 11. Check with `node -v`. Node 22 or older will not work.

**macOS or Linux** with [nvm](https://github.com/nvm-sh/nvm):

~~~sh
git clone https://github.com/Meetparmar40/Fog-Mode.git
cd Fog-Mode
nvm install        # reads .nvmrc
nvm use
npm ci --ignore-scripts
~~~

**Windows**: install Node 24 from [nodejs.org](https://nodejs.org/en/download), then run the `git clone`, `cd` and `npm ci` lines in PowerShell. If scripts are blocked, type `npm.cmd` instead of `npm`.

Run `nvm use` again in every new terminal. After pulling new commits, run `npm ci --ignore-scripts` again.

## 2. Simulated trip

~~~sh
npm run demo
~~~

1. Open http://127.0.0.1:5173.
2. Choose **Use the simulated trip**, **Find these trains**, then **Follow this trip**. Do this before moving the clock.
3. Press Enter in the terminal to move the clock. There are 8 moments, from 10:00 to 10:44.
4. Type `q` then Enter to quit. Restart to play it again.

For hands-free playback, `npm run demo -- --auto 12` moves the clock every 12 seconds. It works offline, and trains and places are invented.

## 3. The same trip on AWS, locally

This runs the real Lambda functions in containers with DynamoDB Local. It uses fake credentials, hides your AWS profile and deploys nothing.

**macOS**

~~~sh
brew install aws-sam-cli colima docker
colima start --activate=false
export DOCKER_HOST=unix://$HOME/.colima/default/docker.sock
npm run demo:aws
~~~

With Docker Desktop, skip Colima: open Docker Desktop and run only the last line. Set `DOCKER_HOST` again in each new terminal. Run `colima stop` when finished.

**Linux**: install [Docker Engine](https://docs.docker.com/engine/install/) and the [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), then `npm run demo:aws`.

**Windows**: use WSL2 with Docker Desktop and follow the Linux steps inside WSL. This has not been tested.

The first start downloads about 2 GB, so do it well before recording. Wait for "Open http://127.0.0.1:5173", then follow the trip as above.

|Key|What happens|
|---|---|
|Enter|Runs `sam local invoke WatchFunction` and moves the clock|
|`r` then Enter|Repeats the check without moving the clock. The saved alert count should not change|
|`q` then Enter|Stops everything and removes the table|

The recording plan is in [10-submission.md](10-submission.md).

## 4. Real trains

Live mode spends RailCore quota. Check your plan's limits and price first.

~~~sh
cp .env.example .env
~~~

On Windows use `copy .env.example .env`. Keep both files. Edit **`.env` only**:

~~~text
FOG_SOURCE=railcore
FOG_RAILCORE_KEY=your key
FOG_MAX_PROVIDER_CALLS=40
~~~

|Setting|Meaning|
|---|---|
|`FOG_SOURCE`|Must be exactly `railcore`|
|`FOG_RAILCORE_KEY`|From your [RailCore](https://railcore.tech) account. Git ignores `.env`, so it stays on your computer|
|`FOG_MAX_PROVIDER_CALLS`|1 to 400. Counts every call in the last 31 days, not per run. The app also stops at 80 a day|
|`FOG_INTERCHANGES`|Optional. Up to two station codes, only for route search through the API|
|`FOG_STORE`|Optional. `sqlite` keeps trips after a restart, `memory` forgets them|
|`FOG_PORT`|Optional. Backend port, default 3000|

`FOG_DELIVERY`, `FOG_DYNAMODB_ENDPOINT` and `FOG_TABLE` are not used by live mode. Leave them as they are.

~~~sh
npm run live
~~~

Open http://127.0.0.1:5173 and enter two trains that share a station. In our check, planning and following one trip used 8 calls. The backend checks followed trips once a minute near departure and arrival, so it keeps spending until you choose **Stop following** or press Ctrl+C. The count is kept in `src/runtime/.local`, separately on each computer, so teammates sharing a key must split the quota between them.

Share the key privately. Never paste it into a commit, issue, chat or screenshot. If it leaks, replace it in your RailCore account.

## 5. Check your changes

|Command|Checks|Needs|
|---|---|---|
|`npm run check`|Types, style and all offline tests. Run before every push|Nothing|
|`npm run test:ui`|The page in a real browser, about a minute|Chrome. Set `FOG_CHROME` to its path if it is not found|
|`npm run test:aws`|Both Lambda functions and the DynamoDB store|Section 3|

Smaller commands: `npm run format` fixes style, `npm run dev` watches types, `npm run web:build` writes the page to `dist/web`, and `npm run web` serves the page against a backend you started yourself.

## If something goes wrong

|You see|Do this|
|---|---|
|`Unsupported engine`, or `.ts` files fail to load|Wrong Node version. Run `nvm use`, then `node -v`|
|`Port 5173 is already in use` or `EADDRINUSE`|Another demo is running. Quit it. For 3000 in live mode, set `FOG_PORT`. The AWS demo always needs 3000|
|`No train 90001 found` in live mode|90001 and 90002 exist only in the demos|
|`Set FOG_SOURCE=railcore`|Fix the spelling in `.env`|
|"Railway lookups are used up for now"|The cap was reached. Raise `FOG_MAX_PROVIDER_CALLS` if your plan allows, then restart|
|"The railway feed isn't answering"|Wrong key, or RailCore is down. Check the key, restart, then try again|
|"Can't reach Fog Mode"|The backend stopped. Look at the terminal and restart the command|
|`Docker is not running`|Start Colima or Docker Desktop. With Colima, set `DOCKER_HOST` as in section 3|
|`docker-credential-desktop` not found|Left over from Docker Desktop. Remove the `credsStore` line from `~/.docker/config.json`|
|`spawn sam ENOENT`|The SAM CLI is not installed or not on your PATH|
|The simulated trip is already past 10:00|Quit and restart the demo, then follow the trip before pressing Enter|
