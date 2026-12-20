import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient, explain, Failure } from '../../src/web/api.ts'
import { follow } from '../runtime/scenario.ts'

const id = '00000000-0000-4000-8000-000000000001'
const stations = { source: 'synthetic', stations: [] }
const problem = (code: string, extra = {}) =>
  ({ code, message: 'Nope', requestId: 'r', field: null, retryAfterSec: null, ...extra })
function client(...replies: (Response | Error)[]) {
  const sent: { url: string, init: RequestInit }[] = []
  const call = createClient(async (url, init) => {
    sent.push({ url, init })
    const next = replies.shift()
    if (!next || next instanceof Error) throw next ?? Error('No more replies')
    return next
  }, async () => {})
  return { call, sent }
}
const json = (body: unknown, status = 200) => Response.json(body, { status })

test('reads use the query string, writes use JSON, and replies are validated', async () => {
  const { call, sent } = client(json(stations), json({ ...stations, extra: 1 }))
  assert.deepEqual(await call('stations', { q: 'a&b' }), stations)
  assert.equal(sent[0]!.url, '/v1/stations?q=a%26b')
  assert.equal(sent[0]!.init.body, undefined)
  await assert.rejects(call('stations', { q: 'a' }), { code: 'INTERNAL' })
  const write = client(json(problem('CONFLICT'), 409))
  await assert.rejects(write.call('follow', follow), { code: 'CONFLICT' })
  assert.deepEqual(JSON.parse(String(write.sent[0]!.init.body)), follow)
  assert.equal(new Headers(write.sent[0]!.init.headers).get('content-type'), 'application/json')
})

test('a dropped read retries once, a dropped write never does', async () => {
  const read = client(Error('drop'), json(stations))
  assert.deepEqual(await read.call('stations', { q: 'x' }), stations)
  const dead = client(Error('drop'), Error('drop'), json(stations))
  await assert.rejects(dead.call('stations', { q: 'x' }), { code: 'OFFLINE' })
  assert.equal(dead.sent.length, 2)
  const write = client(Error('drop'), json({}))
  await assert.rejects(write.call('edit', { id, commandId: id, revision: 1, action: 'stop' }), { code: 'OFFLINE' })
  assert.equal(write.sent.length, 1)
})

test('quota and provider failures surface without another paid attempt', async () => {
  const limit = client(json(problem('LIMIT', { retryAfterSec: 150 }), 429), json(stations))
  await assert.rejects(limit.call('stations', { q: 'x' }), { code: 'LIMIT', retryAfterSec: 150 })
  assert.equal(limit.sent.length, 1)
  const down = client(json(problem('UNAVAILABLE'), 503), json(stations))
  await assert.rejects(down.call('stations', { q: 'x' }), { code: 'UNAVAILABLE' })
  assert.equal(down.sent.length, 1)
})

test('proxy errors, HTML pages and unknown error bodies count as unreachable', async () => {
  for (const reply of [new Response('', { status: 500 }), new Response('<html>', { status: 200 }), json({ oops: 1 }, 502)])
    await assert.rejects(client(reply).call('stations', { q: 'x' }), { code: 'OFFLINE' })
})

test('cancelling a request rejects as a cancellation, not as an outage', async () => {
  const control = new AbortController()
  const call = createClient(async () => { control.abort(); throw control.signal.reason }, async () => {})
  await assert.rejects(call('stations', { q: 'x' }, control.signal), { name: 'AbortError' })
})

test('every failure explains itself without server jargon', () => {
  const codes = ['OFFLINE', 'LIMIT', 'UNAVAILABLE', 'CONFLICT', 'MISSING', 'INVALID', 'INFEASIBLE', 'INTERNAL', 'UNAUTHORIZED'] as const
  for (const code of codes) assert.match(explain(new Failure(code)), /^[A-Z].+\.$/)
  assert.match(explain(new Failure('LIMIT', '', null, 150)), /in 3 minutes/)
  assert.match(explain(new Failure('LIMIT', '', null, 30)), /in a minute/)
  assert.match(explain(new Failure('LIMIT', '', null, 7200)), /in 2 hours/)
  assert.match(explain(new Failure('LIMIT', '', null, 2670166)), /in 31 days/)
  assert.match(explain(new Failure('INVALID', 'Cursor expired', 'cursor')), /expired.*Restart/)
  assert.match(explain(TypeError('x is undefined')), /^Something went wrong/)
})
