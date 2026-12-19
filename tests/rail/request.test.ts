import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { requests } from '../../src/rail/request.ts'

const day = '2026-12-20'
const at = (clock: string) => day + 'T' + clock + ':00+05:30'

test('authentication failure disables further requests and 429 observes Retry-After', async () => {
  for (const status of [401, 403, 429]) {
    let calls = 0
    const get = requests(async () => true, async () => {
      calls++
      return new Response(null, { status, headers: { 'Retry-After': '120' } })
    })
    const run = (now: string) => get('09001', day, 'live', at(now))
    await assert.rejects(run('09:00'), new RegExp(String(status)))
    await assert.rejects(run('09:01'), /paused/)
    assert.equal(calls, 1)
    await assert.rejects(run('09:02'))
    assert.equal(calls, status === 429 ? 2 : 1)
  }
})

test('transient failure retries once with another reservation, including denial', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const allowed of [true, false]) {
    let reserved = 0
    let calls = 0
    const get = requests(async () => ++reserved === 1 || allowed, async () => {
      calls++
      return new Response(null, { status: 503 })
    }, () => 0)
    const done = assert.rejects(get('09001', day, 'live', at('09:00')))
    await setImmediate()
    t.mock.timers.tick(50)
    await done
    assert.equal(reserved, 2)
    assert.equal(calls, allowed ? 2 : 1)
  }
})

test('2s deadline aborts stalled reads, three timeouts pause for five minutes then allow one probe', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const signals: AbortSignal[] = []
  const get = requests(async () => true, async (_, init) => {
    signals.push(init.signal!)
    return new Promise<Response>(() => {})
  })
  const run = (now: string) => get('09001', day, 'live', at(now))
  for (const time of ['09:00', '09:01', '09:02', '09:07']) {
    const done = assert.rejects(run(time), /failed/)
    await setImmediate()
    if (time === '09:07') await assert.rejects(run(time), /paused/)
    t.mock.timers.tick(1999)
    assert.equal(signals.at(-1)!.aborted, false)
    t.mock.timers.tick(1)
    await done
    assert.ok(signals.at(-1)!.aborted)
    if (time === '09:02') await assert.rejects(run('09:06'), /paused/)
  }
  assert.equal(signals.length, 4)
})
