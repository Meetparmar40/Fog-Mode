import assert from 'node:assert/strict'
import test from 'node:test'
import { Assessment, World, type CreateSource } from '../../contracts/index.ts'
import { assess, createSource } from '../../src/rail/index.ts'

const at = (time: string) => '2026-12-20T' + time + ':00+05:30'
const frames = ['10:00', '10:06', '10:08', '10:24', '10:36', '10:38', '10:40', '10:44']
const source = (value: Parameters<CreateSource>[0]['source'] = 'synthetic') =>
  createSource({ source: value, reserve: async () => assert.fail('Unexpected reservation') })

test('F4/F6 canonical assessments from public cold-start snapshots, including the stale tick', async () => {
  for (const [frame, clock] of frames.entries()) {
    const { runs, now } = await source().load({ now: at(clock), frame }, [])
    const input = {
      now, inbound: runs[0]!, outbound: runs[1]!, exitSeq: 3, boardSeq: 1,
      profile: { extraMin: 0, reserveMin: 5 },
    }
    const saved = structuredClone(input)
    const result = assess(input)
    assert.deepEqual(Assessment.parse(result), result)
    assert.deepEqual(assess(input), result)
    assert.deepEqual(input, saved)
    assert.equal(result.requiredMin, 17)
    assert.equal(result.band, ['safe', 'watch', 'watch', 'unknown', 'high', 'watch', 'safe', 'safe'][frame])
    assert.equal(result.reliability, frame === 3 ? 'low' : 'medium')
    assert.equal(result.slackMin, [18, 9, 9, 14, -4, 6, 23, 23][frame])
    assert.equal(result.conservativeMin, [10, 1, 1, null, -12, -8, 19, 19][frame])
    assert.equal(result.optimisticMin, [26, 17, 17, null, 4, 14, 27, 27][frame])
    assert.equal(result.deadline, at(frame < 5 ? '10:38' : frame === 5 ? '10:48' : '11:03'))
    assert.equal(result.probability, null)
    assert.deepEqual(result.scenarios, [])
    if (frame === 3) assert.match(result.reasons.join(' '), /stale.*Scheduled margin 18/)
    if (frame === 4) assert.equal(assess({ ...input, outbound: runs[2]! }).slackMin, 13)
  }
})

test('F1/F6 fictional frames are independent of instance history and detached from inputs', async () => {
  const warm = source()
  for (const [frame, time] of frames.entries()) {
    const tick = Object.freeze({ now: at(time), frame })
    const ids = Object.freeze(['90001@2026-12-20'])
    const world = World.parse(await warm.load(tick, ids))
    assert.deepEqual(world, await source().load(tick, []))
    assert.equal(world.source, 'synthetic')
    assert.equal(world.runs.length, 3)
    const [first, second, backup] = world.runs
    assert.deepEqual(first!.calls.map(c => c.station), ['ORG', 'W', 'X', 'Y'])
    const arrival = first!.calls[2]!.arrival!
    const departure = second!.calls[0]!.departure!
    assert.equal(first!.calls[2]!.departure!.actual, null)
    assert.equal(first!.calls[2]!.platform, '2')
    assert.equal(second!.calls[0]!.platform, '4')
    assert.equal(backup!.calls[0]!.departure!.effective, at('11:12'))
    assert.equal(departure.scheduled, at(frame < 6 ? '10:55' : '11:20'))
    assert.equal(arrival.actual, frame < 6 ? null : at('10:40'))
    for (const run of world.runs) {
      assert.equal(run.reportedAt, at(frame === 3 ? '10:08' : time))
      assert.equal(run.source, 'synthetic')
    }
    if (frame === 3) {
      assert.equal(arrival.expected, at('10:29'))
      assert.equal(arrival.latest, null)
      assert.equal(departure.earliest, null)
      assert.ok(first!.warnings.includes('Stale report'))
    } else {
      const margin = (Date.parse(departure.effective) - Date.parse(arrival.effective)) / 60000 - 17
      assert.equal(margin, [18, 9, 9, null, -4, 6, 23, 23][frame])
      assert.equal((Date.parse(departure.earliest!) - Date.parse(arrival.latest!)) / 60000 - 17,
        [10, 1, 1, null, -12, -8, 19, 19][frame])
    }
    world.stations[0]!.name = 'changed'
    assert.notEqual((await warm.load(tick, [])).stations[0]!.name, 'changed')
  }
})

test('normal synthetic clock gives timetable only and replay never substitutes for a provider', async () => {
  const tick = { now: at('09:45'), frame: null }
  const world = await source().load(tick, [])
  assert.ok(world.runs.every(r => !r.reportedAt && r.status === 'scheduled'))
  await assert.rejects(source('railcore').load(tick, []), /transport/)
  await assert.rejects(source('railradar').load(tick, []), /transport/)
  await assert.rejects(source().load({ ...tick, frame: 8 }, []))
  await assert.rejects(source().load({ ...tick, frame: 1 }, []))
})
