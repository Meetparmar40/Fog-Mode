import assert from 'node:assert/strict'
import test from 'node:test'
import { Result, type Assess, type PlanInput, type World } from '../../contracts/index.ts'
import { plan } from '../../src/planner/index.ts'
import { assess, at, id, incident, leg, manual, time, train } from './incident.ts'

test('F2 direct travel has no transfer or recovery and includes every station of its run', () => {
  const input = manual()
  input.legs.pop()
  const result = plan(incident(), input, () => assert.fail('Direct journey called assessor'))
  assert.ok(result.ok)
  const { baseline, next, runs, stations, options } = result.result
  assert.deepEqual(baseline!.changes, [])
  assert.equal(baseline!.worst, null)
  assert.equal(baseline!.elapsedMin, 80)
  assert.equal(baseline!.remainingMin, 20)
  assert.equal(baseline!.deltaMin, null)
  assert.equal(baseline!.totalPaise, null)
  assert.equal(next, null)
  assert.deepEqual(options, [])
  assert.deepEqual(runs.map(r => r.id), [id('90001')])
  assert.deepEqual(stations.map(s => s.code), ['ORG', 'W', 'X', 'Y'])
})

test('F2/F6/F7 all eight checkpoints preserve the manual baseline and assess the onward replacement separately', () => {
  for (let frame = 0; frame <= 7; frame++) {
    const world = incident(frame)
    const input = manual()
    const original = structuredClone({ world, input })
    const seen: string[] = []
    const spy: Assess = data => {
      assert.equal(data.now, world.now)
      assert.equal(data.inbound.id, id('90001'))
      assert.equal(data.exitSeq, 3)
      assert.equal(data.boardSeq, 1)
      assert.deepEqual(data.profile, input.profile)
      seen.push(data.outbound.id)
      return assess(data)
    }
    const outcome = plan(world, input, spy)
    assert.ok(outcome.ok)
    assert.deepEqual(seen, [id('90002'), id('90003')])
    const { baseline, next, options, warnings, stations } = Result.parse(outcome.result)
    assert.ok(baseline && next)
    assert.deepEqual(baseline.legs, input.legs)
    assert.equal(baseline.changes.length, 1)
    assert.equal(baseline.changes[0]!.slackMin, [18, 9, 9, 14, -4, 6, 23, 23][frame])
    assert.equal(baseline.worst, ['safe', 'watch', 'watch', 'unknown', 'high', 'watch', 'safe', 'safe'][frame])
    assert.equal(baseline.elapsedMin, frame >= 6 ? 245 : frame === 5 ? 230 : 220)
    assert.equal(baseline.additionalPaise, null)
    assert.deepEqual(next.legs, [leg('90003')])
    assert.equal(next.depart, at('11:12'))
    assert.equal(next.arrive, at('13:05'))
    assert.equal(next.deltaMin, frame >= 6 ? 0 : frame === 5 ? 15 : 25)
    assert.equal(next.eligibility, 'unverified')
    assert.equal(next.totalPaise, null)
    assert.equal(next.additionalPaise, null)
    assert.match(next.warnings.join(' '), /ticket/)
    assert.deepEqual(next.changes, [])
    assert.equal(next.worst, null)
    assert.deepEqual(options, [])
    assert.ok(warnings.includes('Fictional corridor only'))
    assert.ok(stations.every(s => s.code !== 'Z'))
    assert.deepEqual({ world, input }, original)
    assert.deepEqual(plan(world, input, assess), outcome)
  }
})

test('F2 reference failures identify the field and distinguish missing from infeasible', () => {
  function fails(code: string, field: string, edit: (w: World, i: ReturnType<typeof manual>) => void) {
    const w = incident()
    const i = manual()
    edit(w, i)
    const result = plan(w, i, () => assert.fail('Invalid manual input assessed'))
    assert.ok(!result.ok)
    assert.equal(result.code, code)
    assert.equal(result.field, field)
  }
  fails('MISSING', 'legs[0].runId', (_, i) => { i.legs[0]!.runId = id('00001') })
  fails('MISSING', 'legs[1].exitSeq', (w) => { w.stations = w.stations.filter(s => s.code !== 'END') })
  fails('MISSING', 'legs[1].boardSeq', (_, i) => { i.legs[1]!.boardSeq = 9 })
  fails('INFEASIBLE', 'legs[0].runId', (_, i) => { i.legs[0]!.runId = '90001@2026-02-30' })
  fails('INFEASIBLE', 'legs[1].runId', (_, i) => { i.legs[1] = leg('90001') })
  fails('INFEASIBLE', 'legs[0].exitSeq', (_, i) => { i.legs[0] = leg('90001', 3, 2) })
  fails('INFEASIBLE', 'legs[0].exitSeq', w => { w.runs[0]!.calls[2]!.alight = false })
  fails('INFEASIBLE', 'legs[1].boardSeq', w => { w.runs[1]!.calls[0]!.board = false })
  fails('INFEASIBLE', 'legs[0].exitSeq', w => { w.runs[0]!.calls[2]!.kind = 'pass' })
  fails('INFEASIBLE', 'legs[1].boardSeq', w => { w.runs[1]!.calls[0]!.station = 'Y' })
  fails('INFEASIBLE', 'legs[1].boardSeq', w => { w.runs[1]!.calls[0]!.departure = time(at('10:19:59')) })
  fails('INFEASIBLE', 'legs[1].exitSeq', w => { w.runs[1]!.calls[1]!.arrival = time(at('10:54')) })
  fails('INFEASIBLE', 'world', w => { w.runs.push(w.runs[0]!) })
})

test('F2 insufficient scheduled time, cancellation and removed calls are retained with warnings', () => {
  for (const disruption of ['tight', 'cancelled', 'skipped']) {
    const w = incident()
    const run = w.runs[1]!
    if (disruption === 'tight') run.calls[0]!.departure = time(at('10:21'))
    if (disruption === 'cancelled') run.status = 'cancelled'
    if (disruption === 'skipped') Object.assign(run.calls[0]!, { kind: 'skipped', board: false })
    const out = plan(w, manual(), assess)
    assert.ok(out.ok && out.result.baseline && out.result.next)
    assert.equal(out.result.baseline.worst, disruption === 'tight' ? 'high' : 'missed')
    assert.match(out.result.baseline.warnings.join(' '), /Insufficient|skipped|cancelled/)
  }
})

test('F2 overnight boarding uses the originating day and preserves leading zeros and discontinuous sequences', () => {
  const w = incident()
  const overnight = train('00901', at('23:41'), at('01:20', 21), 'ORG', 'END')
  overnight.calls[1]!.seq = 37
  w.runs = [overnight]
  w.now = at('00:40', 21)
  const out = plan(w, { ...manual(), legs: [leg('00901', 1, 37)] }, assess)
  assert.ok(out.ok && out.result.baseline)
  assert.equal(out.result.baseline.elapsedMin, 99)
  assert.equal(out.result.baseline.remainingMin, 40)
  assert.equal(out.result.baseline.legs[0]!.runId, id('00901'))
})

test('F2 every change in a three-run manual baseline is assessed in order', () => {
  const w = incident()
  w.runs[1]!.calls[1]!.station = 'Z'
  w.runs.push(train('90004', at('12:42'), at('13:21'), 'Z'))
  const input = manual()
  input.legs.push(leg('90004'))
  const out = plan(w, input, assess)
  assert.ok(out.ok && out.result.baseline)
  assert.deepEqual(out.result.baseline.changes.map(a => a.station), ['X', 'Z'])
  assert.equal(out.result.baseline.worst, 'high')
  assert.equal(out.result.baseline.elapsedMin, 261)
})

test('aboard mode reports its limit and preserves the baseline without fabricated routes', () => {
  const input: PlanInput = { ...manual(), mode: 'aboard', retained: [], currentLeg: 0, lastPassedSeq: 2 }
  const out = plan(incident(), input, assess)
  assert.ok(out.ok && out.result.baseline)
  assert.deepEqual(out.result.options, [])
  assert.equal(out.result.next, null)
  assert.match(out.result.warnings.join(' '), /not implemented/)
})
