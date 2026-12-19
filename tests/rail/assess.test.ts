import assert from 'node:assert/strict'
import test from 'node:test'
import type { Assess } from '../../contracts/index.ts'
import { assess, createSource } from '../../src/rail/index.ts'

const at = (clock: string) => '2026-12-20T' + clock + '+05:30'
const now = at('10:00:00')
const world = await createSource({ source: 'synthetic', reserve: async () => false }).load({ now, frame: 0 }, [])
function pair() {
  const input: Parameters<Assess>[0] = {
    now, inbound: structuredClone(world.runs[0]!), outbound: structuredClone(world.runs[1]!),
    exitSeq: 3, boardSeq: 1, profile: { extraMin: 0, reserveMin: 5 },
  }
  const exit = input.inbound.calls[2]!
  const board = input.outbound.calls[0]!
  return { input, exit, board, arrival: exit.arrival!, departure: board.departure! }
}

test('F4 platform confidence, change stress and passenger allowances', () => {
  const { input, exit, board } = pair()
  assert.equal(assess(input).requiredMin, 17)
  board.platform = exit.platform
  assert.equal(assess(input).requiredMin, 10)
  assert.equal(assess(input).conservativeMin, 17)
  exit.platformChanged = true
  assert.equal(assess(input).conservativeMin, 12)
  board.platformBasis = 'expected'
  const provisional = assess(input)
  assert.equal(provisional.requiredMin, 23)
  assert.equal(provisional.conservativeMin, -1)
  assert.equal(provisional.reliability, 'medium')
  assert.match(provisional.probabilityNote, /Platform/)
  board.platform = null
  board.platformBasis = 'unknown'
  assert.equal(assess(input).requiredMin, 23)
  input.profile = { extraMin: 45, reserveMin: 20 }
  assert.equal(assess(input).requiredMin, 83)
  input.profile = { extraMin: 0, reserveMin: 2 }
  assert.equal(assess(input).requiredMin, 20)
  input.profile.reserveMin = 1
  assert.throws(() => assess(input))
})

test('F4 elapsed seconds are retained, margins floor toward negative infinity and deadlines retain seconds', () => {
  const { input, arrival, departure } = pair()
  departure.expected = at('10:55:10')
  let prior = Infinity
  for (const [clock, slack, band] of [
    ['10:23:10', 15, 'safe'], ['10:23:11', 14, 'watch'],
    ['10:38:10', 0, 'watch'], ['10:38:11', -1, 'high'],
  ] as const) {
    arrival.expected = at(clock)
    const result = assess(input)
    assert.equal(result.slackMin, slack)
    assert.equal(result.deadline, at('10:38:10'))
    assert.equal(result.band, band)
    assert.ok(result.slackMin <= prior)
    prior = result.slackMin
    for (let extraMin = 0; extraMin < 45; extraMin++) {
      const changed = assess({ ...input, profile: { ...input.profile, extraMin } })
      assert.equal(changed.slackMin, slack - extraMin)
    }
  }
  assert.equal(assess(input).gapMin, 1019 / 60)
})

test('F4 conservative threshold is strictly below 5, including 1 second, and delayed departure uses booked floor', () => {
  const { input, departure } = pair()
  departure.expected = at('11:00:00')
  departure.scheduled = at('10:46:00')
  assert.equal(assess(input).conservativeMin, 5)
  assert.equal(assess(input).band, 'safe')
  departure.scheduled = at('10:45:59')
  assert.equal(assess(input).conservativeMin, 4)
  assert.equal(assess(input).band, 'watch')
  assert.equal(assess(input).optimisticMin, 31)
  departure.expected = at('11:00:01')
  assert.equal(assess(input).optimisticMin, 36)
})

test('F4 source report ages at 5/15 min and future tolerance, never HTTP receipt', () => {
  const { input, departure } = pair()
  departure.expected = at('10:59:00')
  for (const [report, state, conservative] of [
    // 10:59 forecast, 10:55 booked. Earliest departure is 10:55 fresh or 10:49 aging.
    ['10:01:00', 'fresh', 14], ['10:01:01', 'invalid', null],
    ['09:55:00', 'fresh', 14], ['09:54:59', 'aging', 8],
    ['09:45:00', 'aging', 8], ['09:44:59', 'stale', null], [null, 'missing', null],
  ] as const) {
    input.outbound.reportedAt = report && at(report)
    const result = assess(input)
    assert.ok(result.reasons.some(reason => reason.includes('Outbound ' + state)))
    assert.equal(result.conservativeMin, conservative)
    if (conservative === null) {
      assert.equal(result.band, 'unknown')
      assert.equal(result.reliability, 'low')
      assert.equal(result.deadline, at('10:38:00'))
    }
    assert.equal(result.probability, null)
    assert.ok(result.probabilityNote)
  }
})

test('F4 carried signed delay loses credit on stale data, open endpoints stay open', () => {
  const { input, arrival } = pair()
  arrival.expected = null
  arrival.effective = at('10:18:00')
  arrival.basis = 'carried'
  assert.equal(assess(input).slackMin, 20)
  assert.equal(assess(input).conservativeMin, 7)
  arrival.latest = null
  const open = assess(input)
  assert.equal(open.conservativeMin, null)
  assert.equal(open.optimisticMin, 33)
  assert.equal(open.band, 'unknown')
  input.inbound.reportedAt = at('09:40:00')
  assert.equal(assess(input).slackMin, 18)
  assert.equal(assess(input).optimisticMin, null)
})

test('F4 actuals override estimates even with stale reports, actual departure does not prove boarding', () => {
  const { input, arrival, departure } = pair()
  input.now = at('11:00:00')
  arrival.actual = at('10:35:00')
  departure.actual = at('10:55:00')
  const observed = assess(input)
  assert.equal(observed.reliability, 'high')
  assert.equal(observed.slackMin, 3)
  assert.equal(observed.conservativeMin, 3)
  assert.equal(observed.optimisticMin, 3)
  assert.equal(observed.band, 'watch')
  assert.match(observed.reasons.join(' '), /Confirm whether you boarded/)
  arrival.actual = at('10:55:01')
  assert.equal(assess(input).band, 'missed')
  arrival.actual = null
  assert.equal(assess(input).band, 'unknown')
  input.inbound.calls[1]!.departure!.actual = at('10:56:00')
  assert.equal(assess(input).band, 'missed')
})

test('F4 fixed actual and strong reported evidence, late departure and ambiguous progress', () => {
  const { input, arrival, departure } = pair()
  arrival.actual = at('09:59:00')
  departure.basis = 'reported'
  assert.equal(assess(input).reliability, 'high')
  input.outbound.reportedAt = at('09:54:59')
  assert.equal(assess(input).reliability, 'medium')
  arrival.actual = null
  departure.actual = at('09:59:00')
  input.inbound.movement = 'unknown'
  assert.equal(assess(input).band, 'unknown')
  input.inbound.movement = 'moving'
  assert.equal(assess(input).band, 'missed')
})

test('F4 a later inbound never improves slack with other evidence fixed, including an overdue ETA', () => {
  const { input, arrival } = pair()
  input.inbound.source = input.outbound.source = 'railcore'
  let prior = Infinity
  for (const time of ['09:59:59', '10:00:00', '10:00:01', '10:01:00', '10:35:01', '10:38:00', '10:39:00']) {
    arrival.expected = at(time)
    const result = assess(input)
    assert.ok(result.slackMin <= prior)
    prior = result.slackMin
  }
})

test('F4 equal actual times do not prove a miss and future actuals beyond 60s are excluded', () => {
  const { input, departure, arrival } = pair()
  arrival.actual = departure.actual = at('10:01:00')
  assert.equal(assess(input).band, 'high')
  departure.actual = at('10:01:01')
  const result = assess(input)
  assert.equal(result.band, 'unknown')
  assert.match(result.reasons.join(' '), /clock tolerance/)
})

test('F4 overnight transfer uses instants with offsets, resolving noncontiguous sequences', () => {
  const { input, exit, arrival, departure } = pair()
  exit.seq = input.exitSeq = 33
  arrival.expected = at('23:50:05')
  departure.scheduled = departure.expected = '2026-12-20T18:50:15Z'
  const result = assess(input)
  assert.equal(result.slackMin, 13)
  assert.equal(result.deadline, '2026-12-21T00:03:15+05:30')
  assert.throws(() => assess({ ...input, exitSeq: 4 }), RangeError)
  assert.throws(() => assess({ ...input, boardSeq: 99 }), RangeError)
})

test('F4 disruption priority, unconfirmed departure and overdue arrival', () => {
  const { input, board, arrival, departure } = pair()
  input.inbound.status = 'diverted'
  assert.equal(assess(input).band, 'unknown')
  input.outbound.status = 'cancelled'
  assert.equal(assess(input).band, 'missed')
  input.outbound.status = 'scheduled'
  board.kind = 'skipped'
  assert.equal(assess(input).band, 'missed')
  board.kind = 'halt'
  input.inbound.status = 'running'
  arrival.expected = at('09:59:00')
  arrival.scheduled = at('09:55:00')
  departure.scheduled = departure.expected = at('09:58:00')
  const result = assess(input)
  assert.equal(result.band, 'unknown')
  assert.equal(result.gapMin, -2)
  assert.equal(result.deadline, at('09:41:00'))
  assert.equal(result.conservativeMin, null)
})
