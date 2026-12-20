# Submission draft

Draft for the team to edit and submit. Check every claim against the recording.

## Writeup

**Problem.** Meera is taking two trains home in December. Her first train is late, then its updates stop. Status apps keep showing the old arrival time. She needs to know whether she can still change trains, and what to do if she can't.

**What we built.** Enter both trains and Fog Mode shows the time left after walking between platforms and a small reserve. It warns when the change gets tight and names the next train. When updates stop it says "We can't tell right now" instead of repeating old good news, gives the time she must arrive by, and shows what the last two trains lost on the same stretch. That clue never changes the answer. A warning stands until two good reports clear it, so alerts don't flicker. Fixed rules make every decision. No AI model is used in the app.

**Where AWS fits.** API Gateway routes six operations to one Lambda function. A second Lambda function checks saved trips, and an EventBridge Scheduler rule is defined to run it each minute. DynamoDB stores trips, alerts and repeated commands, and its conditional transactions stop two checks sending one alert twice. In the video this runs locally with the AWS SAM CLI and DynamoDB Local, and we trigger the checks by hand.

**Limits.** The demo trip is simulated, with invented trains and places. Walking times are planning values, not measured ones. Live RailCore data is opt-in. We planned and followed one real connection the day before it ran, but have not tested a moving train. We show no probabilities because we have no validated data, and we don't check fares or tickets. Nothing is deployed to the cloud.

**Credits.** React, Vite, Zod, TypeScript, ESLint and esbuild, AWS SDK for JavaScript, AWS SAM CLI, DynamoDB Local. AI coding tools: Claude Code, Codex. Team: add names, and any other AI tools used.

## Recording, under 3 minutes

Start `npm run demo:aws` first. Keep the terminal and the page side by side.

|Time|Show|Say|
|---|---|---|
|0:00|The form, then "Use the simulated trip"|Meera has two trains and one change. This trip is simulated.|
|0:20|18 min to spare, the strip|Walk, reserve, spare. Drawn to scale.|
|0:35|Enter twice, 10:08|It drops to 9 minutes. One warning, with the next train.|
|0:55|Press r|The same check again. No second alert, because the trip saved in DynamoDB already covers this moment.|
|1:10|Enter, 10:24|Updates stop. We say so, and show what the trains ahead lost.|
|1:35|Enter, 10:36|Four minutes short. Take the 11:40.|
|1:50|Enter three times, 10:44|Her second train is held. Two good reports clear the warning.|
|2:15|infra/template.yaml, then the terminal|API Gateway, Lambda, DynamoDB, Scheduler, all run locally with SAM.|
|2:35|The limits above|What is simulated and what is not built.|

Before submitting: video public or unlisted and opened signed out, repository public, every member checked in and verified as a student.
