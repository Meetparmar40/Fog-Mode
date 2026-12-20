import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { api, Probability, Tick, type Operation, type RequestFor } from '../contracts/index.ts'

const id = '00000000-0000-4000-8000-000000000001'
const leg = { runId: '90001@2026-12-20', boardSeq: 1, exitSeq: 3 }
const profile = { extraMin: 0, reserveMin: 5 }
const base = { profile, classCode: 'SL', quota: 'GN' }
const cases: { [K in Operation]: RequestFor<K> } = {
  stations: { q: 'ORG' },
  run: { runId: leg.runId },
  plan: { ...base, sort: 'arrival', mode: 'manual', legs: [leg] },
  follow: {
    ...base, legs: [leg], commandId: id,
    preferences: {
      enabled: ['risk'], minimum: 'warning', email: false,
      quietStart: 0, quietEnd: 0, criticalBypass: false,
    },
  },
  watch: { id },
  edit: { id, commandId: id, revision: 1, action: 'stop' },
}

test('every route has a unique binding and rejects unexpected request fields', () => {
  const paths = new Set<string>()
  for (const key of Object.keys(api) as Operation[]) {
    const { method, path, input } = api[key]
    paths.add(method + path)
    assert.deepEqual(input.parse(cases[key]), cases[key])
    assert.equal(input.safeParse({ ...cases[key], extra: true }).success, false)
  }
  assert.equal(paths.size, Object.keys(api).length)
})

test('planning modes enforce date, policy and progress shapes', () => {
  const search = {
    ...base, sort: 'arrival', mode: 'search', from: 'ORG', to: 'END',
    day: '2026-12-20', maxChanges: 2,
  }
  const schema = api.plan.input
  schema.parse(search)
  schema.parse({ ...search, maxChanges: 3 })
  const defaults = schema.parse({ ...search, maxChanges: undefined })
  assert.ok(defaults.mode === 'search' && defaults.maxChanges === 1)
  const recovery = { ...base, sort: 'cost', legs: [leg], retained: [] }
  schema.parse({ ...recovery, mode: 'aboard', currentLeg: 0, lastPassedSeq: 2 })
  schema.parse({ ...recovery, mode: 'station', at: 'X', readyAt: '2026-12-20T10:00:00+05:30' })
  for (const bad of [
    { ...search, day: '2026-02-30' },
    { ...search, maxChanges: 4 },
    { ...search, profile: { ...profile, reserveMin: -1 } },
    { ...recovery, mode: 'aboard' },
    { ...cases.plan, legs: [] },
  ]) assert.equal(schema.safeParse(bad).success, false)
})

test('reject ambiguous ticks and unsupported probability shapes', () => {
  assert.equal(Tick.safeParse({ now: '2026-12-20T10:00:00', frame: 0 }).success, false)
  assert.equal(Probability.safeParse({
    estimate: 90, lower: 0.8, upper: 1, samples: 10, model: 'fixture', simulated: true,
  }).success, false)
})

test('module and test directories exist', () => {
  for (const area of ['web', 'rail', 'planner', 'runtime']) {
    assert.ok(existsSync('src/' + area))
    assert.ok(existsSync('tests/' + area))
  }
})
