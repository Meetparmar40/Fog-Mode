# Frontend handoff for station search

Use the updated schemas from [contracts/index.ts](../contracts/index.ts). No new endpoint or authentication flow is required.

- [ ] In Plan.tsx change the initial switch count from 2 to 1 and update types and validation to accept 0, 1, 2 or 3. Zero means direct only. Send maxChanges on POST /v1/plan with mode search. The server defaults to one only when omitted.
- [ ] Render one to four legs and zero to three changes. Resolve runId, boardSeq and exitSeq against the response runs. Show each interchange, required time, wait, risk and uncertainty. Include the IST calendar date on overnight arrivals and departures.
- [ ] Show up to six options per response. Offer **Search more alternatives** whenever nextCursor is present, even for an empty page. Repeat the original body with cursor set to that token. Do not use next (recovery journey) or truncated (coverage warning) for pagination.
- [ ] Append options, deduplicate by ordered leg triples and preserve each page's run and station details. Keep old results during loading and on error. Disable repeated clicks until the request finishes. Pages are ranked within each search batch. Reset pagination on any input or sort change and ignore late replies from an old search.
- [ ] On HTTP 400 with field cursor, offer **Restart search**. Tokens can expire after two minutes or a backend restart. On 429 respect retryAfterSec. Show coverage warnings and distinguish no verified journey in this batch from no scheduled service.
- [ ] Show totalPaise divided by 100 as an estimated INR fare. Match quotes to each leg. Show unknown for null totals, never zero. Display fare class and quota (currently SL and GN). RailCore documents estimates for GN and TQ. Cheapest known applies to priced options only. Keep eligibility unverified visible.
- [ ] Ensure follow and manual forms accept four legs. Test direct only, no direct service, three changes, an overnight transfer, unknown fare, empty continuation, expired cursor and duplicate clicks.

Example initial body

```json
{"mode":"search","from":"ADI","to":"ST","day":"2026-12-27","maxChanges":1,"profile":{"extraMin":0,"reserveMin":5},"sort":"arrival","classCode":"SL","quota":"GN"}
```

Replace the example date with the selected boarding day. For subsequent requests add the cursor field to the same object.
