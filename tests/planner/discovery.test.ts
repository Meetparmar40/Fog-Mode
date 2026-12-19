import assert from 'node:assert/strict'
import test from 'node:test'
import { Result, type Assess, type PlanInput, type Run, type World } from '../../contracts/index.ts'
import { plan } from '../../src/planner/index.ts'
import { assess, at, call, id, incident, leg, time, train } from './incident.ts'

type Search = Extract<PlanInput, { mode: 'search' }>
const request: Search = {
  mode: 'search', from: 'ORG', to: 'END', day: '2026-12-20', maxChanges: 1,
  profile: { extraMin: 0, reserveMin: 5 }, sort: 'arrival', classCode: 'SL', quota: 'GN',
}
const world = (...runs: Run[]): World => ({ ...incident(), runs })
const direct = () => train('91001', at('10:15'), at('12:20'), 'ORG')
function feeder() {
  const run = train('91002', at('10:05'), at('10:40'), 'ORG', 'X')
  run.calls[1]!.platform = '2'
  return run
}
const onward = () => train('91003', at('11:00'), at('12:10'))
function search(w: World, overrides: Partial<Search> = {}, port: Assess = assess) {
  const result = plan(w, { ...request, ...overrides }, port)
  assert.ok(result.ok)
  return result.result
}

function quote(number: string, paise: number | null): World['quotes'][number] {
  return {
    leg: leg(number), checkedAt: at('09:50'), expiresAt: at('10:30'),
    classCode: 'SL', quota: 'GN', paise, availability: 'listed',
  }
}

test('F2 direct and connecting results are detached, include only referenced services and respect maxChanges', () => {
  const w = world(direct(), feeder(), onward(), train('91004', at('10:00'), at('10:30'), 'Z'))
  const saved = structuredClone({ w, request })
  const directOnly = search(w, { maxChanges: 0 }, () => assert.fail('Assessed direct journey'))
  assert.deepEqual(directOnly.options.map(j => j.legs), [[leg('91001')]])
  assert.equal(directOnly.options[0]!.worst, null)
  assert.deepEqual(directOnly.runs.map(r => r.id), [id('91001')])
  assert.deepEqual(directOnly.stations.map(s => s.code), ['END', 'ORG'])
  const view = search(w)
  assert.deepEqual(Result.parse(view), view)
  assert.equal(view.baseline, null)
  assert.equal(view.next, null)
  assert.equal(view.truncated, false)
  assert.deepEqual(view.options.map(j => j.legs), [[leg('91002'), leg('91003')], [leg('91001')]])
  const first = view.options[0]!
  assert.equal(first.elapsedMin, 125)
  assert.equal(first.remainingMin, 130)
  assert.equal(first.changes[0]!.slackMin, 3)
  assert.equal(first.changes[0]!.station, 'X')
  assert.equal(first.deltaMin, null)
  assert.equal(first.additionalPaise, null)
  assert.equal(first.totalPaise, null)
  assert.equal(first.eligibility, 'unverified')
  assert.match(first.warnings.join(' '), /Availability unconfirmed/)
  view.runs.length = 0
  view.options[0]!.legs[0]!.boardSeq = 99
  assert.deepEqual({ w, request }, saved)
})

test('F2 tiny graph oracle covers two interchanges, overtaking, exact station codes and shuffled order', () => {
  const run = feeder()
  run.calls.push(call(7, 'Y', time(at('10:52')), null))
  run.calls[1]!.departure = time(at('10:42'))
  const w = world(run, onward(), train('91004', at('11:15'), at('12:00'), 'Y'),
    train('91005', at('11:05'), at('12:00')), train('91006', at('11:01'), at('11:55'), 'Z'))
  // Enumerate every ordered pair on the fixture independently of the departure index.
  const expected: string[] = []
  for (const exit of run.calls.slice(1)) {
    for (const next of w.runs.slice(1)) {
      if (next.calls[0]!.station === exit.station)
        expected.push([exit.seq, next.id].join('/'))
    }
  }
  const view = search(w)
  assert.deepEqual(view.options.map(j => [j.legs[0]!.exitSeq, j.legs[1]!.runId].join('/')).sort(), expected.sort())
  assert.deepEqual(view.options.map(j => j.legs[1]!.runId), [id('91005'), id('91004'), id('91003')])
  w.runs.reverse()
  w.stations.reverse()
  assert.deepEqual(search(w), view)
})

test('F2 scheduled IST boarding date is independent of originating date, including day three and offset instants', () => {
  const run = train('00901', at('23:55', 18), at('02:00'), 'Z')
  run.id = '00901@2026-12-18'
  run.calls[1]!.seq = 19
  run.calls.splice(1, 0, call(8, 'ORG', time(at('23:58', 19)), time('2026-12-19T18:30:00Z')))
  const w = world(run)
  w.now = at('23:59', 19)
  const view = search(w)
  assert.equal(view.options[0]!.depart, at('00:00'))
  assert.deepEqual(view.options[0]!.legs, [{ runId: run.id, boardSeq: 8, exitSeq: 19 }])
  assert.equal(search(w, { day: '2026-12-19' }).options.length, 0)
  w.now = at('00:00:01')
  assert.equal(search(w).options.length, 0)
})

test('F2 overnight connection allows a second run originating tomorrow and the exact 48-hour horizon', () => {
  const first = train('91002', at('23:00'), at('23:54'), 'ORG', 'X')
  const second = train('91003', at('00:04', 21), at('23:00', 22))
  second.id = '91003@2026-12-21'
  const w = world(first, second)
  assert.equal(search(w).options[0]!.elapsedMin, 48 * 60)
  second.calls[1]!.arrival = time(at('23:00:01', 22))
  assert.equal(search(w).options.length, 0)
  second.calls[1]!.arrival = time(at('14:00', 21))
  second.calls[0]!.departure = time(at('11:54', 21))
  assert.equal(search(w).options.length, 1)
  second.calls[0]!.departure = time(at('11:54:01', 21))
  assert.equal(search(w).options.length, 0)
})

test('F2 scheduled and effective gates are independent with second precision, even when the train is delayed', () => {
  const a = feeder()
  const b = onward()
  const w = world(a, b)
  const board = b.calls[0]!
  board.departure = time(at('10:57'))
  assert.equal(search(w).options[0]!.changes[0]!.slackMin, 0)
  assert.equal(search(w, { profile: { extraMin: 1, reserveMin: 5 } }).options.length, 0)
  assert.equal(search(w, { profile: { extraMin: 0, reserveMin: 6 } }).options.length, 0)
  board.platform = null
  assert.equal(search(w).options.length, 0)
  board.platform = '4'
  board.departure = time(at('10:56:59'), at('11:00'))
  assert.equal(search(w).options.length, 0)
  board.departure = time(at('10:57'), at('10:56:59'))
  assert.equal(search(w).options.length, 0)
  a.calls[1]!.arrival = time(at('10:40'), at('10:43'))
  board.departure = time(at('10:57'), at('11:00'))
  b.reportedAt = at('09:55')
  assert.match(search(w).options[0]!.warnings.join(' '), /depends on delay/)
  for (const report of [at('09:54:59'), at('09:40'), null]) {
    b.reportedAt = report
    assert.equal(search(w).options.length, 0)
  }
})

test('F2 no selection of departed, skipped, cancelled, unpermitted or reversed runs', () => {
  const mutations: ((r: Run) => void)[] = [
    r => { r.status = 'cancelled' }, r => { r.status = 'complete' },
    r => { r.calls[0]!.departure!.actual = at('09:58') },
    r => { r.calls[0]!.departure = time(at('09:59:59')) },
    r => { r.lastPassedSeq = 1 },
    r => { r.calls[0]!.kind = 'pass' }, r => { r.calls[0]!.board = false },
    r => { r.calls[1]!.kind = 'skipped' }, r => { r.calls[1]!.alight = false },
    r => { r.calls[1]!.arrival = time(at('10:14:59')) },
    r => { r.calls[1]!.arrival!.effective = at('10:14:59') },
    r => { r.calls[1]!.seq = 1 }, r => { r.id = '91001@2026-12-19' },
  ]
  for (const mutate of mutations) {
    const run = direct()
    mutate(run)
    assert.equal(search(world(run)).options.length, 0, String(mutate))
  }
  const r = direct()
  r.calls[1]!.seq = 7
  r.calls.splice(1, 0, call(4, 'X', time(at('10:40')), time(at('11:10'))))
  const view = search(world(r), {}, () => assert.fail('Changed to the same train'))
  assert.deepEqual(view.options.map(o => o.legs), [[leg('91001', 1, 7)]])
})

test('F3 complete comparable fares rank first, unknown totals remain null and unavailable legs disappear', () => {
  const w = world(feeder(), onward(), direct(), train('91004', at('10:15'), at('12:00'), 'ORG'))
  w.quotes = [quote('91001', 200), quote('91002', 100), quote('91003', 150),
    { ...quote('91004', 1), expiresAt: w.now }, { ...quote('91004', 1), quota: 'XX' }]
  const sorted = search(w, { sort: 'cost' })
  assert.deepEqual(sorted.options.map(o => o.totalPaise), [200, 250, null])
  w.quotes[1]!.paise = null
  assert.deepEqual(search(w, { sort: 'cost' }).options.map(o => o.totalPaise), [200, null, null])
  w.quotes[2]!.availability = 'unavailable'
  assert.equal(search(w).options.length, 2)
  w.quotes.reverse()
  assert.deepEqual(search(w).options.map(o => o.legs[0]!.runId), [id('91004'), id('91001')])
})

test('F3 reliability uses band, conservative margin and direct exposure before arrival ties', () => {
  const w = world(direct(), feeder(), onward(), train('91004', at('11:15'), at('12:08')),
    train('91005', at('11:20'), at('12:25')))
  const view = search(w, { sort: 'reliability' })
  assert.deepEqual(view.options.map(o => o.legs.at(-1)!.runId), [id('91001'), id('91005'), id('91004'), id('91003')])
  assert.deepEqual(view.options.map(o => o.worst), [null, 'safe', 'safe', 'watch'])
})

test('F2/F3 station errors, missing calendar and requested two changes are distinguishable', () => {
  const w = world(direct())
  for (const field of ['from', 'to'] as const) {
    const out = plan(w, { ...request, [field]: 'NOPE' }, assess)
    assert.ok(!out.ok && out.code === 'MISSING' && out.field === field)
  }
  const same = plan(w, { ...request, to: request.from }, assess)
  assert.ok(!same.ok && same.code === 'INFEASIBLE' && same.field === 'to')
  const empty = search(world())
  assert.deepEqual(empty.options, [])
  assert.match(empty.warnings.join(' '), /snapshot.*12 hours.*48 hours/)
  const incomplete = search(w, { maxChanges: 2 })
  assert.ok(incomplete.truncated && incomplete.options.length === 1)
  assert.match(incomplete.warnings.join(' '), /one-change/)
})

test('F2 repeated station calls use sequence identity and only allow a still boardable visit', () => {
  const run = direct()
  run.calls[0]!.departure = time(at('09:00'), at('09:00'), true)
  run.calls[1]!.seq = 20
  run.calls.splice(1, 0,
    call(5, 'W', time(at('09:35')), time(at('09:37'))),
    call(9, 'ORG', time(at('09:59'), at('09:59'), true), time(at('10:00'))))
  run.lastPassedSeq = 5
  const view = search(world(run))
  assert.deepEqual(view.options.map(j => j.legs), [[leg('91001', 9, 20)]])
  assert.equal(view.options[0]!.depart, at('10:00'))
})

test('F2 partial coverage skips an invalid run while preserving valid options and the source warning', () => {
  const broken = direct()
  broken.calls[1]!.station = 'BAD'
  const w = world(broken, feeder(), onward())
  const view = search(w)
  assert.deepEqual(view.options.map(j => j.legs), [[leg('91002'), leg('91003')]])
  assert.ok(view.warnings.includes(w.warnings[0]!))
  assert.match(view.warnings.join(' '), /Partial coverage/)
})

test('F3 output cap is separate from the 32-label limit, which retains the cheapest incoming runs', () => {
  const runs = Array.from({ length: 33 }, (_, i) => train(String(92000 + i), at('10:00'), at('10:40'), 'ORG', 'X'))
  const w = world(...runs.slice(0, 32), onward())
  w.quotes = [...runs.map((r, i) => quote(r.id.split('@')[0]!, 100 - i)), quote('91003', 10)]
  const full = search(w, { sort: 'cost' })
  assert.equal(full.options.length, 10)
  assert.equal(full.truncated, false)
  assert.match(full.warnings.join(' '), /top 10/)
  w.runs.push(runs[32]!)
  const clipped = search(w, { sort: 'cost' })
  assert.equal(clipped.truncated, true)
  assert.match(clipped.warnings.join(' '), /32 paths/)
  assert.equal(clipped.options[0]!.totalPaise, 78)
  assert.deepEqual(clipped.options[0]!.legs, [leg('92032'), leg('91003')])
  w.runs.reverse()
  w.quotes.reverse()
  assert.deepEqual(search(w, { sort: 'cost' }), clipped)
})

test('F3 hard stop counts both rounds, including unsuccessful assessments', () => {
  const incoming = Array.from({ length: 32 }, (_, i) => train(String(92000 + i), at('10:00'), at('10:40'), 'ORG', 'X'))
  const outgoing = Array.from({ length: 1563 }, (_, i) => train(String(93000 + i), at('10:41'), at('12:00')))
  let count = 0
  const view = search(world(...incoming, ...outgoing), {}, data => {
    count++
    return assess(data)
  })
  assert.equal(count, 50_000 - incoming.length)
  assert.equal(view.truncated, true)
  assert.deepEqual(view.options, [])
  assert.match(view.warnings.join(' '), /50,000/)
})

test('F2 station recovery ranks a new connection and keeps the earliest departure independently', () => {
  const w = incident()
  w.runs.push(train('91011', at('11:13'), at('11:30'), 'X', 'Z'), train('91012', at('11:40'), at('12:10'), 'Z'))
  const recovery: PlanInput = {
    mode: 'station', at: 'X', readyAt: at('10:50'), retained: [],
    legs: [leg('90001', 1, 3), leg('90002')], profile: request.profile, sort: 'arrival',
    classCode: 'SL', quota: 'GN',
  }
  const outcome = plan(w, recovery, assess)
  assert.ok(outcome.ok && outcome.result.baseline)
  assert.deepEqual(outcome.result.options.map(j => j.legs), [[leg('91011'), leg('91012')], [leg('90003')]])
  assert.deepEqual(outcome.result.next!.legs, [leg('90003')])
})
