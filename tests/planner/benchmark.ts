// Run manually with node tests/planner/benchmark.ts. Timing is excluded from the unit suite.
import assert from 'node:assert/strict'
import { arch, cpus, platform, release } from 'node:os'
import { performance } from 'node:perf_hooks'
import type { PlanInput, World } from '../../contracts/index.ts'
import { plan } from '../../src/planner/index.ts'
import { assess } from '../../src/rail/index.ts'
import { at, call, time, train } from './incident.ts'

const input: PlanInput = {
  mode: 'search', from: 'ORG', to: 'END', day: '2026-12-20', maxChanges: 1,
  profile: { extraMin: 0, reserveMin: 5 }, sort: 'arrival', classCode: 'SL', quota: 'GN',
}
const now = at('10:00')
const instant = (minutes: number) => new Date(Date.parse(now) + (330 + minutes) * 60_000)
  .toISOString().replace('.000Z', '+05:30')
function predicted(minutes: number) {
  const radius = minutes > 60 ? 9 : 4
  return { ...time(instant(minutes)), earliest: instant(minutes - radius), latest: instant(minutes + radius) }
}
const codes = new Set<string>()
// Four direct services plus two feeders and two onward services at each of 24 interchanges.
const runs = Array.from({ length: 100 }, (_, i) => {
  const hub = 'H' + Math.floor(i % 48 / 2)
  const start = 1 + i % 48 * 2 + (i >= 48 && i < 96 ? 60 : 0)
  const from = i >= 48 && i < 96 ? hub : 'ORG'
  const to = i < 48 ? hub : 'END'
  const run = train(String(95000 + i), instant(start), instant(start + 38), from, to)
  run.calls = Array.from({ length: 20 }, (_, j) => {
    const code = j === 0 ? from : j === 19 ? to : 'S' + i + 'X' + j
    codes.add(code)
    const t = start + 2 * j
    const c = call(j + 1, code, j ? predicted(t) : null, j < 19 ? predicted(t + (j ? 1 : 0)) : null)
    if (j === 19) c.platform = '2'
    return c
  })
  return run
})
const world: World = {
  now, source: 'synthetic', version: 'benchmark-1', runs, quotes: [], warnings: ['Fictional benchmark'],
  stations: [...codes].map(code => ({ code, name: 'Fiction ' + code, aliases: [] })),
}

function measure() {
  const start = performance.now()
  const result = plan(world, input, assess)
  const elapsed = performance.now() - start
  assert.ok(result.ok && result.result.options.length === 10)
  assert.ok(result.result.options.some(o => o.legs.length === 1))
  assert.ok(result.result.options.some(o => o.legs.length === 2))
  return elapsed
}
measure()
const samples = Array.from({ length: 30 }, measure).sort((a, b) => a - b)
const p95 = samples[Math.ceil(samples.length * 0.95) - 1]!
console.log({
  platform: [platform(), release(), arch()], cpu: cpus()[0]?.model, node: process.version,
  runs: runs.length, calls: runs.reduce((n, r) => n + r.calls.length, 0), samples: samples.length,
  medianMs: (samples[14]! + samples[15]!) / 2, p95Ms: p95, maxMs: samples.at(-1), underTwoSeconds: p95 < 2000,
})
