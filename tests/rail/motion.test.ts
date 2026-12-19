import assert from 'node:assert/strict'
import test from 'node:test'
import { assess, createSource } from '../../src/rail/index.ts'
import { snapshot } from '../../src/rail/snapshot.ts'
import type { Motion, MotionReport } from '../../src/rail/motion.ts'

const at = (clock: string) => '2026-12-20T' + clock + '+05:30'
const now = at('10:10:00')
const world = await createSource({ source: 'synthetic', reserve: async () => false }).load({ now, frame: 2 }, [])
const first: MotionReport = {
  at: at('10:05:00'), observedAt: at('10:05:00'), fromSeq: 2, toSeq: 3, km: 20, speedKmh: 0, basis: 'measured',
}
const second: MotionReport = { ...first, at: now, observedAt: now, speedKmh: 3 }
const motion: Motion = { segmentKm: 40, reports: [first, second] }

function fixture() {
  const run = structuredClone(world.runs[0]!)
  run.reportedAt = now
  run.calls[1]!.departure!.scheduled = at('09:40:00')
  run.calls[1]!.arrival!.scheduled = at('09:38:00')
  return run
}

function project(data: Motion, run = fixture()) {
  const row = { run, delay: null, motion: data, stations: world.stations }
  const inbound = snapshot(now, 'synthetic', 'hold', [row], []).runs[0]!
  const result = assess({
    now, inbound, exitSeq: 3, outbound: world.runs[1]!, boardSeq: 1, profile: { extraMin: 0, reserveMin: 5 },
  })
  return { result, inbound }
}

test('F4/F6 possible hold projects remaining running time, dwell and extra 10/30 min without inventing recovery', () => {
  const { result, inbound } = project(motion)
  assert.equal(inbound.movement, 'possibleHold')
  assert.equal(inbound.calls[2]!.arrival!.effective, at('10:30:00'))
  assert.equal(inbound.calls[2]!.departure!.effective, at('10:32:00'))
  assert.equal(inbound.calls[3]!.arrival!.effective, at('11:00:00'))
  assert.equal(result.slackMin, 8)
  assert.equal(result.band, 'unknown')
  assert.equal(result.conservativeMin, null)
  assert.equal(result.probability, null)
  assert.deepEqual(result.scenarios, [
    { arrival: at('10:40:00'), slackMin: -2 },
    { arrival: at('11:00:00'), slackMin: -22 },
  ])
  const slower = project({ ...motion, speedLimitKmh: 30 })
  assert.equal(slower.inbound.calls[2]!.arrival!.effective, at('10:50:00'))
  // Even 10:59 (latest departure) minus 10:50 and 17 min is negative.
  assert.equal(slower.result.optimisticMin, -8)
  assert.equal(slower.result.band, 'high')
})

test('F4 neither silence, duplicates, stale observations, estimated speed nor insufficient progress evidence proves a hold', () => {
  for (const reports of [
    [], [first], [first, first], [first, { ...second, km: 20.5 }], [first, { ...second, km: NaN }],
    [first, { ...second, speedKmh: 3.01 }], [first, { ...second, speedKmh: null }],
    [{ ...first, basis: 'estimated' as const }, second], [first, { ...second, toSeq: 4 }],
    [{ ...first, at: at('10:05:01'), observedAt: at('10:05:01') }, second],
    [{ ...first, at: at('09:59:59') }, second],
  ]) {
    const { result, inbound } = project({ ...motion, reports })
    assert.notEqual(inbound.movement, 'possibleHold')
    assert.deepEqual(result.scenarios, [])
  }
  const dwelling = fixture()
  dwelling.movement = 'atHalt'
  assert.equal(project(motion, dwelling).inbound.movement, 'atHalt')
  const silent = fixture()
  silent.reportedAt = at('09:54:59')
  assert.deepEqual(project(motion, silent).result.scenarios, [])
})

test('F4 explicit hold uses a weak ETA floor only when available and ignores an intervening pass', () => {
  const run = fixture()
  const notice = { reports: [{ ...second, holdNotice: true, km: null, speedKmh: null }] }
  run.calls[2]!.seq = 4
  run.calls[3]!.seq = 5
  const pass = structuredClone(run.calls[1]!)
  pass.seq = 3
  pass.board = pass.alight = false
  pass.kind = 'pass'
  pass.arrival!.scheduled = pass.departure!.scheduled = at('10:01:00')
  pass.arrival!.actual = pass.departure!.actual = null
  run.calls.splice(2, 0, pass)
  const row = { run, delay: null, stations: world.stations, motion: { reports: [{ ...notice.reports[0]!, toSeq: 4 }] } }
  const projected = snapshot(now, 'synthetic', 'pass', [row], []).runs[0]!
  assert.equal(projected.calls[3]!.arrival!.effective, at('10:29:00'))
  assert.equal(projected.calls[3]!.arrival!.basis, 'scenario')
  const withoutEta = fixture()
  withoutEta.calls[2]!.arrival!.expected = null
  assert.deepEqual(project(notice, withoutEta).result.scenarios, [])
})

test('F4 movement clears at 1 km or an observed next arrival', () => {
  const earlier = { ...first, at: at('10:04:00'), observedAt: at('10:04:00') }
  const later = { ...second, at: at('10:09:00'), observedAt: at('10:09:00') }
  for (const km of [20.99, 21]) {
    const { inbound } = project({ ...motion, reports: [earlier, later, { ...second, km }] })
    assert.equal(inbound.movement === 'possibleHold', km < 21)
  }
  const arrived = fixture()
  arrived.calls[2]!.arrival!.actual = now
  assert.notEqual(project(motion, arrived).inbound.movement, 'possibleHold')
})
