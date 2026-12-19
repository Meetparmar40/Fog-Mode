import assert from 'node:assert/strict'
import test from 'node:test'
import type { Assess, PlanInput, World } from '../../contracts/index.ts'
import { plan } from '../../src/planner/index.ts'
import { assess, at, id, incident, leg, manual, time, train } from './incident.ts'

function result(world: World, input: PlanInput = manual(), assessor: Assess = assess) {
  const out = plan(world, input, assessor)
  assert.ok(out.ok)
  return out.result
}

function station(): Extract<PlanInput, { mode: 'station' }> {
  return { ...manual(), mode: 'station', at: 'X', readyAt: at('10:40'), retained: [] }
}

function quote(number: string, paise: number | null): World['quotes'][number] {
  return {
    leg: leg(number), checkedAt: at('09:55'), expiresAt: at('11:00'), paise,
    availability: 'listed', classCode: 'SL', quota: 'GN',
  }
}

test('F7 empty recovery succeeds, original outbound never replaces itself, unusable departures are excluded', () => {
  const w = incident()
  w.runs.pop()
  const next = (n: number) => train(String(91000 + n), at('11:00'), at('12:30'))
  const candidates = Array.from({ length: 12 }, (_, i) => next(i))
  candidates[0]!.status = 'complete'
  candidates[1]!.status = 'cancelled'
  candidates[2]!.calls[0]!.departure!.actual = at('09:58')
  candidates[3]!.lastPassedSeq = 1
  candidates[4]!.calls[0]!.kind = 'skipped'
  candidates[5]!.calls[0]!.board = false
  candidates[6]!.calls[1]!.alight = false
  candidates[7]!.calls[1]!.kind = 'pass'
  candidates[8]!.calls[0]!.station = 'Z'
  candidates[9]!.calls[0]!.departure = time(at('09:59:59'))
  candidates[10]!.calls[1]!.kind = 'skipped'
  candidates[11]!.calls[0]!.kind = 'pass'
  w.runs.push(...candidates)
  const view = result(w)
  assert.equal(view.next, null)
  assert.ok(view.baseline)
  assert.equal(view.runs.length, 2)
  assert.match(view.warnings.join(' '), /No feasible replacement/)
})

test('F7 zero slack qualifies, one second short fails, with candidate-specific platform and passenger checks', () => {
  const w = incident()
  const board = w.runs[2]!.calls[0]!
  board.departure = time(at('10:36:59'))
  assert.equal(result(w).next, null)
  board.departure = time(at('10:37'))
  assert.ok(result(w).next)
  board.platform = null
  assert.equal(result(w).next, null)
  board.platform = '2'
  board.departure = time(at('10:30'))
  assert.ok(result(w).next)
  const input = manual()
  input.profile.extraMin = 1
  assert.equal(result(w, input).next, null)
  board.departure = time(at('10:31'))
  assert.ok(result(w, input).next)
  const reject: Assess = data => ({ ...assess(data), slackMin: -1 })
  assert.equal(result(w, input, reject).next, null)
})

test('F7 scheduled gap, effective gap and confirmed inbound arrival are checked independently', () => {
  const w = incident()
  const departure = w.runs[2]!.calls[0]!
  const exit = w.runs[0]!.calls[2]!
  departure.departure = time(at('10:36'))
  exit.arrival = time(at('10:20'), at('10:19'))
  assert.equal(result(w).next, null)
  exit.arrival = time(at('10:20'), at('10:30'))
  departure.departure = time(at('10:46:59'))
  assert.equal(result(w).next, null)
  exit.arrival.actual = at('10:29:59')
  w.now = at('10:35')
  assert.ok(result(w).next)
})

test('F7 relying on delay requires a fresh forecast, nonnegative slack and an explicit warning', () => {
  const w = incident()
  const run = w.runs[2]!
  run.calls[0]!.departure = time(at('10:30'), at('10:37'))
  run.reportedAt = at('09:55')
  assert.match(result(w).next!.warnings.join(' '), /depends on delay/)
  for (const report of [at('09:54:59'), at('09:44'), at('10:01:01'), null]) {
    run.reportedAt = report
    assert.equal(result(w).next, null)
  }
  run.reportedAt = w.now
  run.calls[0]!.departure = time(at('10:30'), at('10:36:59'))
  assert.equal(result(w).next, null)
  run.calls[0]!.departure = time(at('10:30'), at('10:50'))
  run.calls[0]!.departure!.actual = at('09:59')
  assert.equal(result(w).next, null)
})

test('F7 cancelled or removed inbound exit blocks automatic advice, scheduled-only times disclose uncertainty', () => {
  const w = incident()
  w.runs[0]!.status = 'cancelled'
  assert.equal(result(w).next, null)
  w.runs[0]!.status = 'diverted'
  w.runs[0]!.calls[2]!.kind = 'skipped'
  assert.equal(result(w).next, null)
  const other = incident()
  other.runs[2]!.calls[0]!.departure!.basis = 'scheduled'
  other.runs[2]!.status = 'unknown'
  const warnings = result(other).next!.warnings.join(' ')
  assert.match(warnings, /uncertain/)
  assert.match(warnings, /unknown/)
})

test('F7 replacement ranking prefers departure, then arrival and signature, independent of input order', () => {
  const w = incident()
  w.runs.push(train('91004', at('11:01'), at('12:01')), train('91003', at('11:00'), at('13:00')),
    train('91002', at('11:00'), at('13:00')), train('91001', at('11:00'), at('13:01')))
  const first = result(w)
  assert.deepEqual(first.next!.legs, [leg('91002')])
  assert.equal(first.next!.deltaMin, 20)
  assert.deepEqual(first.runs.map(r => r.id), [id('90001'), id('90002'), id('91002')])
  w.runs.reverse()
  w.stations.reverse()
  assert.deepEqual(result(w), first)
})

test('F7 station mode ranks ten distinct alternatives but retains the earliest departure outside them', () => {
  const w = incident()
  const input = station()
  w.runs[2]!.calls[0]!.departure = time(at('10:40'))
  for (let i = 0; i < 11; i++) w.runs.push(train(String(91000 + i), at('11:00'), at('12:05')))
  const view = result(w, input)
  assert.deepEqual(view.next!.legs, [leg('90003')])
  assert.equal(view.options.length, 10)
  assert.ok(view.options.every(option => option.depart === at('11:00')))
  assert.equal(view.options[0]!.deltaMin, -35)
  assert.equal(view.runs.length, 13)
  assert.deepEqual(result({ ...w, runs: [...w.runs].reverse() }, input), view)
  input.readyAt = at('10:40:01')
  assert.deepEqual(result(w, input).next!.legs, [leg('91000')])
  input.readyAt = at('09:59:59')
  assert.deepEqual(plan(w, input, assess), {
    ok: false, code: 'INFEASIBLE', field: 'readyAt', message: 'Ready time must be at or after now.',
  })
})

test('F7 exact quote matching, expiration, unavailable purchases, retained ticket and cost ordering', () => {
  const w = incident()
  const input = station()
  input.sort = 'cost'
  w.runs.push(train('91001', at('10:50'), at('12:25')), train('91002', at('10:51'), at('12:40')))
  w.quotes = [
    quote('90002', 500), quote('90003', 300), { ...quote('91001', 0), expiresAt: w.now },
    { ...quote('91001', 0), quota: 'XX' }, { ...quote('91001', 0), classCode: 'AC' },
    { ...quote('91001', 0), leg: leg('91001', 1, 3) },
    { ...quote('91002', 100), availability: 'unavailable' },
  ]
  const view = result(w, input)
  assert.equal(view.baseline!.totalPaise, null)
  assert.equal(view.baseline!.quotes.length, 1)
  assert.deepEqual(view.options.map(o => o.additionalPaise), [300, null])
  assert.equal(view.next!.totalPaise, null)
  input.retained = [leg('91002')]
  const retained = result(w, input)
  assert.deepEqual(retained.options.map(o => o.additionalPaise), [0, 300, null])
  assert.equal(retained.options[0]!.eligibility, 'unverified')
  w.quotes.reverse()
  assert.deepEqual(result(w, input), retained)
})

test('F7 checks subsequent transfers and returns onward legs only, even when the first replacement is indirect', () => {
  const w = incident()
  w.runs.push(train('91000', at('10:50'), at('11:10'), 'X', 'Z'), train('91001', at('11:20'), at('12:15'), 'Z'))
  const view = result(w)
  assert.deepEqual(view.next!.legs, [leg('91000'), leg('91001')])
  assert.equal(view.next!.changes.length, 1)
  assert.equal(view.next!.changes[0]!.station, 'Z')
  assert.equal(view.next!.elapsedMin, 85)
  w.runs.at(-1)!.calls[0]!.departure = time(at('11:19:59'))
  assert.deepEqual(result(w).next!.legs, [leg('90003')])
})

test('F7 recovery stays inside the 12-hour transfer window and flags the prefix limit', () => {
  const w = incident()
  w.runs[2] = train('90003', at('22:20'), at('00:10', 21))
  assert.ok(result(w).next)
  w.runs[2]!.calls[0]!.departure = time(at('22:20:01'))
  assert.equal(result(w).next, null)
  for (let i = 0; i < 33; i++) w.runs.push(train(String(92000 + i), at('10:50'), at('11:10'), 'X', 'Z'))
  w.runs.push(train('93000', at('11:20'), at('12:20'), 'Z'))
  const view = result(w)
  assert.equal(view.truncated, true)
  assert.match(view.warnings.join(' '), /limit/)
})

test('F7 an incomplete or wrongly dated candidate cannot displace a valid service', () => {
  const w = incident()
  const missing = train('91001', at('10:40'), at('12:10'))
  missing.calls[1]!.seq = 3
  missing.calls.splice(1, 0, { ...missing.calls[0]!, seq: 2, station: 'OTHER' })
  const wrongDay = train('91002', at('10:41'), at('12:15'))
  wrongDay.id = '91002@2026-12-19'
  w.runs.push(missing, wrongDay)
  const view = result(w)
  assert.match(view.warnings.join(' '), /Partial coverage/)
  assert.deepEqual(view.next!.legs, [leg('90003')])
})

test('F7 confirmed station recovery respects the transfer allowance and can start elsewhere', () => {
  const w = incident()
  const input = station()
  input.readyAt = at('10:25')
  w.runs.push(train('91001', at('10:30'), at('12:10')), train('91002', at('10:35'), at('12:10'), 'Z'))
  assert.deepEqual(result(w, input).next!.legs, [leg('90003')])
  input.at = 'Z'
  assert.deepEqual(result(w, input).next!.legs, [leg('91002')])
  input.at = 'OTHER'
  const missing = plan(w, input, assess)
  assert.ok(!missing.ok && missing.code === 'MISSING' && missing.field === 'at')
})

test('F7 replacement after midnight compares the next origin day and includes the full wait', () => {
  const w = incident()
  const input = manual()
  w.runs[0]!.calls[2]!.arrival = time(at('23:50'))
  w.runs[0]!.calls[2]!.departure = time(at('23:52'))
  w.runs[0]!.calls[3]!.arrival = time(at('00:20', 21))
  w.runs[1] = train('90002', at('00:01', 21), at('02:00', 21))
  w.runs[2] = train('90003', at('00:07', 21), at('02:15', 21))
  w.runs[1]!.id = input.legs[1]!.runId = '90002@2026-12-21'
  w.runs[2]!.id = '90003@2026-12-21'
  const view = result(w, input)
  assert.equal(view.baseline!.elapsedMin, 17 * 60)
  assert.equal(view.baseline!.changes[0]!.slackMin, -6)
  assert.equal(view.next!.depart, at('00:07', 21))
  assert.equal(view.next!.deltaMin, 15)
})
