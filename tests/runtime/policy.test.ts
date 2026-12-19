import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Watch, type Tick, type World } from '../../contracts/index.ts'
import { allowed } from '../../src/runtime/alerts.ts'
import { createBackend } from '../../src/runtime/host.ts'
import { MemoryStore } from '../../src/runtime/store.ts'
import { incident, follow, frames, snapshot } from './scenario.ts'

test('quiet time spans midnight IST, respects muted kinds and severity floor', () => {
  const p = { ...follow.preferences, quietStart: 1320, quietEnd: 360 }
  const time = (hour: string) => Date.parse('2026-12-20T' + hour + ':00:00+05:30')
  assert.equal(allowed(p, 'risk', 'warning', time('22')), false)
  assert.equal(allowed(p, 'risk', 'warning', time('01')), false)
  assert.equal(allowed(p, 'risk', 'warning', time('06')), true)
  assert.equal(allowed(p, 'reminder', 'info', time('06')), false)
  assert.equal(allowed({ ...p, criticalBypass: true }, 'risk', 'critical', time('23')), true)
  assert.equal(allowed({ ...p, criticalBypass: true, enabled: [] }, 'risk', 'critical', time('23')), false)
  assert.equal(allowed(p, 'ended', 'critical', time('11')), false)
})

async function tracking(change: (world: World, t: Tick) => void) {
  const backend = createBackend({
    ...incident, store: new MemoryStore(),
    source: {
      async load(t) {
        const world = await snapshot(t)
        change(world, t)
        return world
      },
    },
  })
  const watch = Watch.parse(await backend.runtime.request('POST', '/v1/follow', follow, frames[0]!))
  const get = async (i: number) => Watch.parse(await backend.runtime.request('GET', '/v1/watch',
    { id: watch.id }, frames[i]!))
  return { ...backend, get, watch }
}

test('duplicate reports do not confirm risk even when the fetch clock advances', async () => {
  const host = await tracking((world, t) => {
    if (t.frame === 2) for (const run of world.runs) run.reportedAt = frames[1]!.now
  })
  await host.monitor(frames[1]!)
  await host.monitor(frames[2]!)
  assert.deepEqual((await host.get(2)).inbox, [])
})

test('confirmed platform changes and cancellation bypass pending predictions', async () => {
  const host = await tracking((world, t) => {
    if (t.frame) world.runs[1]!.calls[0]!.platform = '7'
    if (t.frame === 2) world.runs[1]!.status = 'cancelled'
  })
  await host.monitor(frames[1]!)
  const first = (await host.get(1)).inbox
  assert.equal(first[0]?.kind, 'platform')
  await host.monitor(frames[2]!)
  const next = (await host.get(2)).inbox
  assert.equal(next.filter(n => n.kind === 'platform').length, 1)
  assert.ok(next.some(n => n.kind === 'cancelled' && n.severity === 'critical'))
})

test('source outage leaves inbox readable and stop usable', async () => {
  const host = await tracking((_, tick) => {
    if (tick.frame === 3) throw Error('offline')
  })
  await host.monitor(frames[1]!)
  await host.monitor(frames[2]!)
  assert.equal((await host.monitor(frames[3]!)).failed, 1)
  const previous = await host.get(3)
  assert.equal(previous.inbox.length, 1)
  assert.equal(previous.view.now, frames[2]!.now)
  assert.match(previous.view.warnings.at(-1)!, /unavailable/)
  const stopped = Watch.parse(await host.runtime.request('POST', '/v1/edit', {
    id: previous.id, commandId: randomUUID(), revision: previous.revision, action: 'stop',
  }, frames[3]!))
  assert.equal(stopped.state, 'stopped')
  assert.equal((await host.monitor(frames[4]!)).processed, 0)
})

test('HTTP adapter accepts a configured origin and follows the injected clock without a server', async () => {
  const host = createBackend({ ...incident, store: new MemoryStore() },
    { origins: ['https://demo.example'], clock: () => frames[0]! })
  const response = await host.http({
    method: 'GET', path: '/v1/run', query: 'runId=90001@2026-12-20',
    body: '', origin: 'https://demo.example',
  })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], 'https://demo.example')
  assert.equal(JSON.parse(response.body).now, frames[0]!.now)
})
