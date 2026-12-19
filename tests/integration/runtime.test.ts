import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { api, Watch, type Tick } from '../../contracts/index.ts'
import { createRuntime, MemoryStore, type Dependencies } from '../../src/runtime/index.ts'
import { localServer, respond } from '../../src/runtime/http.ts'
import { incident, follow, frames, snapshot } from '../runtime/scenario.ts'

function setup(extra: Partial<Dependencies> = {}) {
  const store = new MemoryStore()
  const runtime = createRuntime({ store, ...incident, ...extra })
  const start = async (email = false) => Watch.parse(await runtime.request('POST', '/v1/follow',
    { ...follow, preferences: { ...follow.preferences, email } }, frames[0]!))
  const read = async (id: string, i: number) =>
    Watch.parse(await runtime.request('GET', '/v1/watch', { id }, frames[i]!))
  const tick = (i: number) => runtime.tick(frames[i]!)
  return { runtime, start, read, tick, store }
}

test('F6 F7 replay preserves warning, stale evidence, critical and delayed recovery', async () => {
  const { start, read, tick } = setup()
  const { id } = await start()
  await tick(1)
  assert.deepEqual((await read(id, 1)).inbox, [])
  const results = await Promise.all([tick(2), tick(2)])
  assert.equal(results[0].processed + results[1].processed, 1)
  const warning = (await read(id, 2)).inbox[0]!
  assert.equal(warning.kind, 'risk')
  assert.equal(warning.severity, 'warning')
  assert.equal(warning.next?.legs[0]?.runId, '90003@2026-12-20')
  assert.equal((await tick(1)).processed, 0)
  await tick(3)
  // The scheduled outbound is still 31 minutes away, outside the stale alert window.
  assert.deepEqual((await read(id, 3)).inbox.filter(n => n.kind === 'stale').map(n => n.subject),
    [follow.legs[0]!.runId])
  await tick(4)
  assert.ok((await read(id, 4)).inbox.some(n => n.kind === 'risk' && n.severity === 'critical'))
  await tick(5)
  await tick(6)
  assert.ok(!(await read(id, 6)).inbox.some(n => n.kind === 'recovered'))
  await tick(7)
  const inbox = (await read(id, 7)).inbox
  assert.ok(inbox.some(n => n.kind === 'recovered' && n.subject === warning.subject))
  assert.equal(new Set(inbox.map(e => e.id)).size, inbox.length)
})

test('F6 duplicate commands converge, stale edits conflict and stop is terminal', async () => {
  const { start, runtime, read, tick } = setup()
  const [a, b] = await Promise.all([start(), start()])
  assert.equal(a.id, b.id)
  await assert.rejects(start(true), { code: 'CONFLICT' })
  const update = {
    id: a.id, action: 'update', commandId: randomUUID(), revision: 1,
    preferences: a.preferences, profile: { extraMin: 4, reserveMin: 5 },
  }
  const edit = (data: unknown) => runtime.request('POST', '/v1/edit', data, frames[0]!)
  const updated = Watch.parse(await edit(update))
  assert.equal(updated.revision, 2)
  assert.deepEqual(await edit(update), updated)
  await assert.rejects(edit({ ...update, commandId: randomUUID() }), { code: 'CONFLICT' })
  await edit({ id: a.id, revision: 2, action: 'stop', commandId: randomUUID() })
  assert.equal((await tick(4)).processed, 0)
  assert.equal((await read(a.id, 4)).state, 'stopped')
})

test('F9 failed delivery survives in inbox and retries minimal content only', async () => {
  const calls: string[] = []
  const { start, tick, read, runtime } = setup({
    publish: async text => {
      calls.push(text)
      return calls.length === 1 ? 'retry' : 'accepted'
    },
  })
  const { id } = await start(true)
  await tick(1)
  await tick(2)
  assert.equal((await read(id, 2)).inbox[0]?.delivery, 'pending')
  await runtime.tick({ now: '2026-12-20T10:10:00+05:30', frame: 2 })
  assert.equal((await read(id, 2)).inbox[0]?.delivery, 'accepted')
  assert.equal(calls.length, 2)
  assert.ok(calls.every(s => !s.includes('9000') && !s.includes(id)))
})

test('F6 stop wins over an in-progress evaluation', async () => {
  function gate() {
    let resolve!: () => void
    const promise = new Promise<void>(done => { resolve = done })
    return { promise, resolve }
  }
  const signal = gate()
  const release = gate()
  const { runtime, start, tick, read } = setup({
    source: {
      async load(t: Tick) {
        if (t.frame === 4) {
          signal.resolve()
          await release.promise
        }
        return snapshot(t)
      },
    },
  })
  const { id } = await start()
  const evaluation = tick(4)
  await signal.promise
  await runtime.request('POST', '/v1/edit', { commandId: randomUUID(), action: 'stop', revision: 1, id }, frames[0]!)
  release.resolve()
  assert.equal((await evaluation).processed, 0)
  assert.deepEqual((await read(id, 0)).inbox, [])
})

test('HTTP loopback validates station, run, manual plan and malformed requests', async t => {
  const { runtime } = setup()
  const server = localServer(runtime, () => frames[0]!)
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/v1/'
  const stations = await fetch(url + 'stations?q=x')
  assert.equal(api.stations.output.parse(await stations.json()).stations[0]?.code, 'X')
  const run = await fetch(url + 'run?runId=90001@2026-12-20')
  api.run.output.parse(await run.json())
  const { profile, legs, quota, classCode } = follow
  const plan = await fetch(url + 'plan', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'manual', sort: 'arrival', profile, legs, quota, classCode }),
  })
  assert.ok(api.plan.output.parse(await plan.json()).baseline)
  for (const path of ['stations?q=x&q=y', 'stations?q=%20', 'run?runId=90001@2026-02-30'])
    assert.equal((await fetch(url + path)).status, 400)
  assert.equal((await fetch(url + 'run?runId=99999@2026-12-20')).status, 404)
  assert.equal((await fetch(url + 'edit', { method: 'POST', body: '{}' })).status, 400)
})

test('HTTP sanitises source errors, cross-origin and oversized requests', async () => {
  const { runtime } = setup({ source: { async load() { throw Error('private upstream details') } } })
  const req = { method: 'GET', path: '/v1/stations', query: 'q=ORG', body: '' }
  const outage = await respond(runtime, frames[0]!, req)
  assert.equal(outage.statusCode, 503)
  assert.doesNotMatch(outage.body, /private/)
  assert.equal((await respond(runtime, frames[0]!, { ...req, origin: 'https://example.org' })).statusCode, 401)
  assert.equal((await respond(runtime, frames[0]!, {
    ...req, method: 'POST', query: '',
    contentType: 'application/json', body: ' '.repeat(16385),
  })).statusCode, 400)
})
