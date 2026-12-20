import assert from 'node:assert/strict'
import test from 'node:test'
import { trainsAhead, type Passage } from '../../src/rail/ahead.ts'
import { assess } from '../../src/rail/index.ts'
import { frames, incident } from '../runtime/scenario.ts'

const at = (time: string) => '2026-12-20T' + time + ':00+05:30'
const world = await incident.source.load(frames[3]!, [])
const silent = world.runs[0]!
const now = Date.parse(world.now)
const pass = (runId: string, tookMin: number, time: string, extra: Partial<Passage> = {}): Passage =>
  ({ runId, afterSeq: 2, bookedMin: 30, tookMin, clearedAt: at(time), ...extra })
const two = [pass('a', 50, '09:35'), pass('b', 52, '10:07')]

test('F6 the incident offers the clue only while the train is silent', async () => {
  for (const frame of frames) {
    const { runs } = await incident.source.load(frame, [])
    assert.equal(runs.length, 3)
    const told = runs.flatMap(r => r.warnings.filter(w => /trains ahead/.test(w)))
    assert.deepEqual(told, frame.frame === 3 ? ['The two trains ahead lost 20 and 22 min on this stretch.'] : [])
  }
})

test('the clue needs two recent trains that really finished the same stretch', () => {
  assert.match(trainsAhead(silent, two, now)!, /20 and 22 min/)
  assert.equal(trainsAhead(silent, two.slice(1), now), null)
  assert.equal(trainsAhead(silent, [two[0]!, pass('b', 52, '10:25')], now), null)
  assert.equal(trainsAhead(silent, [two[0]!, pass('b', 52, '08:20')], now), null)
  assert.equal(trainsAhead(silent, [two[0]!, pass('b', 52, '10:07', { afterSeq: 1 })], now), null)
  assert.equal(trainsAhead(silent, [two[0]!, pass(silent.id, 52, '10:07')], now), null)
  assert.match(trainsAhead(silent, [...two, pass('old', 99, '09:00')], now)!, /20 and 22/)
})

test('equal and small losses read naturally, and quick trains are not called late', () => {
  assert.match(trainsAhead(silent, [pass('a', 50, '09:35'), pass('b', 50, '10:07')], now)!, /lost 20 min each/)
  assert.match(trainsAhead(silent, [pass('a', 31, '09:35'), pass('b', 26, '10:07')], now)!, /close to time/)
})

test('the clue never moves a time, margin or band', () => {
  const input = {
    now: world.now, inbound: silent, outbound: world.runs[1]!, exitSeq: 3, boardSeq: 1,
    profile: { extraMin: 0, reserveMin: 5 },
  }
  const plain = { ...silent, warnings: silent.warnings.filter(w => !/trains ahead/.test(w)) }
  assert.deepEqual(assess(input), assess({ ...input, inbound: plain }))
})
