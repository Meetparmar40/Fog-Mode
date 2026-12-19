import assert from 'node:assert/strict'
import test from 'node:test'
import { World } from '../../contracts/index.ts'
import { readBoard, readSchedule, type Permissions } from '../../src/rail/railcore.ts'
import { railCoreSource } from '../../src/rail/source.ts'

// Authored overnight example. No vendor records or real station claims.
const id = '09001@2026-12-20'
const before = (clock: string) => '2026-12-20T' + clock + '+05:30'
const after = (clock: string) => '2026-12-21T' + clock + '+05:30'
const tick = (time = '00:01:00') => ({ now: after(time), frame: null })
const permissions: Permissions = (_, seq) => ({ board: seq !== 8, alight: seq !== 1 })
const identity = {
  train_number: '09001', train_name: 'Fiction only', source_station_code: 'AAA', destination_station_code: 'CCC',
}
function schedule() {
  return { success: true, data: {
    ...identity, running_days: ['SUN'],
    stops: [
      { sequence: 1, station_code: 'AAA', station_name: 'A', stop_type: 'ORIGIN', day: 1, departure_time: '23:00' },
      { sequence: 2, station_code: 'DDD', station_name: 'D', stop_type: 'PASSING', day: 1,
        arrival_time: '23:15', departure_time: '23:15' },
      { sequence: 5, station_code: 'BBB', station_name: 'B', stop_type: 'HALT', day: 1,
        arrival_time: '23:59', departure_time: '00:03' },
      { sequence: 8, station_code: 'CCC', station_name: 'C', stop_type: 'DESTINATION', day: 2, arrival_time: '00:45' },
    ],
  } }
}

function live(report = after('00:00:00'), eta = after('00:09:15')) {
  return { success: true, data: {
    ...identity, journey_date: '2026-12-20', last_reported_at: report, status: 'RUNNING', delay_minutes: 10,
    cancellation: { status: 'NOT_CANCELLED', fully_cancelled: false },
    stations: schedule().data.stops.map((s, i) => ({
      ...s, timing_basis: i === 0 ? 'reported' : 'predicted',
      scheduled_arrival: [null, before('23:15:00'), before('23:59:00'), after('00:45:00')][i],
      scheduled_departure: [before('23:00:00'), before('23:15:00'), after('00:03:00'), null][i],
      actual_departure: i === 0 ? before('23:10:05') : null,
      eta: i === 2 ? eta : null, etd: i === 2 ? after('00:13:00') : null,
      platform_number: i === 2 ? '7' : null,
    })),
  } }
}

function setup(...answers: unknown[]) {
  const urls: string[] = []
  let reservations = 0
  const source = railCoreSource(async (_, provider) => {
    assert.equal(provider, 'railcore')
    reservations++
    return true
  }, async url => {
    urls.push(url.href)
    const answer = answers.shift()
    return answer instanceof Response ? answer : Response.json(answer)
  }, permissions)
  return { source, urls, attempts: () => reservations }
}

test('F1 schedule validates calendar, overnight dwell, sequence, origin and independent permissions', () => {
  const payload = schedule()
  const original = structuredClone(payload)
  const { run } = readSchedule(payload, id, tick().now, permissions)
  assert.deepEqual(payload, original)
  assert.equal(run.id, id)
  assert.equal(run.calls[2]!.departure!.scheduled, after('00:03:00'))
  assert.equal(run.calls[3]!.arrival!.scheduled, after('00:45:00'))
  assert.equal(run.calls[1]!.kind, 'pass')
  assert.equal(run.calls[1]!.board, false)
  assert.equal(run.calls[1]!.alight, false)
  assert.equal(run.calls[0]!.arrival, null)
  assert.equal(run.calls[3]!.departure, null)
  assert.throws(() => readSchedule(payload, id, tick().now, () => undefined), /permissions/)
  for (const bad of ['09001@2026-02-30', '09001@2026-12-21', '09002@2026-12-20'])
    assert.throws(() => readSchedule(payload, bad, tick().now, permissions))
  for (const change of [{ sequence: 2 }, { day: 0 }, { arrival_time: null }, { arrival_time: '23:01' }]) {
    const broken = schedule()
    Object.assign(broken.data.stops[2]!, change)
    assert.throws(() => readSchedule(broken, id, tick().now, permissions))
  }
})

test('coalesced refresh, stable identity, partial coverage and aging without another request', async () => {
  const { source, urls, attempts } = setup(schedule(), live())
  await assert.rejects(source.load(tick(), []), /snapshot/)
  await assert.rejects(source.load({ ...tick(), frame: 0 }, [id]), /synthetic/)
  assert.equal(attempts(), 0)
  const [a, b] = await Promise.all([source.load(tick(), [id, id]), source.load(tick(), [id])])
  assert.deepEqual(World.parse(a), b)
  assert.ok(a.warnings[0]!.includes('Partial'))
  assert.deepEqual(urls, [
    'https://ir.railcore.tech/v1/trains/09001/schedule?include_intermediate=true',
    'https://ir.railcore.tech/v1/trains/09001/live?date=2026-12-20',
  ])
  const run = a.runs[0]!
  assert.equal(run.id, id)
  assert.equal(run.calls[0]!.departure!.actual, before('23:10:05'))
  assert.equal(run.calls[0]!.departure!.latest, before('23:10:05'))
  assert.equal(run.calls[2]!.platformBasis, 'expected')
  assert.equal(run.calls[2]!.arrival!.effective, after('00:09:15'))
  assert.equal(run.calls[2]!.departure!.earliest, after('00:03:00'))
  assert.equal(run.calls[3]!.arrival!.basis, 'carried')
  run.calls.length = 0
  assert.deepEqual(await source.load(tick(), [id]), b)
  const read = async (clock: string) => (await source.load(tick(clock), [])).runs[0]!.calls[2]!
  assert.equal((await read('00:05:00')).arrival!.latest, after('00:13:15'))
  assert.equal((await read('00:05:01')).arrival!.latest, after('00:19:15'))
  const stale = await read('00:15:01')
  assert.equal(stale.arrival!.latest, null)
  assert.equal(stale.departure!.effective, after('00:03:00'))
  assert.equal(stale.departure!.expected, after('00:13:00'))
  await assert.rejects(source.load(tick('01:01:00'), []), /snapshot/)
  assert.equal(attempts(), 2)
})

test('duplicates and regressions preserve report time, conflict stays quarantined until newer evidence', async () => {
  const next = live(after('00:05:00'))
  next.data.stations[0]!.actual_departure = null
  next.data.stations[2]!.platform_number = '8'
  const { source } = setup(schedule(), live(), live(), live(before('23:58:00')),
    live(after('00:00:00'), after('00:11:00')), live(), next, new Response(null, { status: 403 }))
  const read = async (n: number) => (await source.load(tick('00:0' + n + ':00'), [id])).runs[0]!
  const first = await read(1)
  assert.deepEqual(await read(2), first)
  assert.equal((await read(3)).reportedAt, first.reportedAt)
  const conflict = await read(4)
  assert.equal(conflict.reportedAt, null)
  assert.equal(conflict.calls[2]!.arrival!.latest, null)
  assert.equal((await read(5)).reportedAt, null)
  const fresh = await read(6)
  assert.equal(fresh.reportedAt, after('00:05:00'))
  assert.ok(fresh.calls[2]!.platformChanged)
  assert.equal(fresh.calls[0]!.departure!.actual, before('23:10:05'))
  const fallback = await read(7)
  assert.equal(fallback.reportedAt, fresh.reportedAt)
  assert.ok(fallback.warnings.includes('Live refresh unavailable'))
})

test('invalid or unsupported live evidence degrades to the real source timetable only', async () => {
  const wrong = live()
  wrong.data.stations[1]!.sequence = 5
  const future = live()
  future.data.stations[0]!.actual_departure = after('00:03:00')
  for (const answer of [wrong, future, live(after('00:02:01')), { success: false }, new Response('bad JSON')]) {
    const { source } = setup(schedule(), answer)
    const world = await source.load(tick(), [id])
    const run = world.runs[0]!
    assert.equal(world.source, 'railcore')
    assert.equal(run.reportedAt, null)
    assert.equal(run.calls[2]!.platform, null)
    assert.equal(run.calls[2]!.arrival!.basis, 'scheduled')
    assert.ok(run.warnings.includes('Live refresh unavailable'))
  }
  await assert.rejects(setup({}).source.load(tick(), [id]), /snapshot/)
})

test('quota denied before schedule or before live, never falls back to fiction', async () => {
  let sent = 0
  const source = railCoreSource(async () => sent < 1, async () => {
    sent++
    return Response.json(schedule())
  }, permissions)
  const world = await source.load(tick(), [id, '09002@2026-12-20'])
  assert.equal(world.runs.length, 1)
  assert.equal(world.runs[0]!.reportedAt, null)
  assert.equal(world.warnings.length, 2)
  assert.equal(sent, 1)
})

test('full cancellation survives missing updates, partial cancellation alone is not a diversion', async () => {
  const cancelled = live()
  cancelled.data.status = 'CANCELLED'
  cancelled.data.cancellation = { status: 'CANCELLED', fully_cancelled: true }
  const missing = live()
  Reflect.deleteProperty(missing.data, 'last_reported_at')
  const partial = live(after('00:02:00'))
  partial.data.cancellation.status = 'PARTIALLY_CANCELLED'
  const diverted = live(after('00:03:00'))
  diverted.data.status = 'DIVERTED'
  const { source } = setup(schedule(), cancelled, missing, partial, diverted)
  for (const [index, status] of ['cancelled', 'cancelled', 'unknown', 'diverted'].entries()) {
    const world = await source.load(tick('00:0' + (index + 1) + ':00'), [id])
    assert.equal(world.runs[0]!.status, status)
    assert.equal(world.runs[0]!.calls[2]!.departure!.earliest, null)
  }
})

test('board candidates preserve the origin day and never elevate usual platforms or scheduled predictions', () => {
  const train = {
    train_number: '09001', start_date: '2026-12-20', scheduled_departure: after('00:03:00'),
    estimated_departure: after('00:03:00'), timing_basis: 'scheduled', platform_number: '3',
    platform_basis: 'announced', status: 'ON_ROUTE', cancellation: { status: 'NOT_CANCELLED' },
  }
  const body = { success: true, data: {
    station_code: 'BBB', window_hours: 4, window: { from: before('22:00:00'), to: after('04:00:00') },
    trains: [train, { ...train, train_number: '09002', platform_basis: 'usual' },
      { ...train, status: 'DEPARTED' }, { ...train, train_number: '09ABC' }],
  } }
  const { departures } = readBoard(body, 'BBB')
  assert.equal(departures.length, 2)
  assert.equal(departures[0]!.id, id)
  assert.equal(departures[0]!.expected, null)
  assert.equal(departures[0]!.platformBasis, 'announced')
  assert.equal(departures[1]!.platform, null)
  assert.equal(departures[1]!.platformBasis, 'unknown')
  assert.throws(() => readBoard(body, 'AAA'))
})
